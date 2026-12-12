/**
 * The helpers that decide on a promise do not depend on the slots they guard.
 *
 * Layer: server. Covers two shapes a host can write: a `Promise.prototype.constructor` that throws, which
 * must not leave a rejection of a promise the library started unhandled (a Node 24 crash), and a hooked
 * `setTimeout` that swaps the constructor, plants an answering `then` and restores both, which must not
 * change the verdict of `closeClient`.
 */
import type { ChainableCommander } from 'ioredis'

import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { closeClient } from './close-client'
import { execTransaction } from './exec-transaction'
import { guardClient } from './guard-client'
import {
  absorbCall,
  awaitAll,
  IntrinsicPromise,
  nextStep,
  onRejection,
  pinConstructor,
  settleWithin
} from './settle'
import {
  deferred,
  forgedThen,
  INNER_WAIT_OF,
  onPromiseCreated,
  OUTCOME_OF_SETTLE_WITHIN,
  outcomeOf,
  plantForgingThen,
  RealPromise,
  realConstructor,
  realThen,
  removeForgingThen,
  restoreBuiltins,
  turn,
  underForgery
} from '../../test-helpers/forge-promise'

/** A rejection nobody handled yet, as a client returns for a command or a `QUIT`. */
const bareRejection = (): Promise<never> => RealPromise.reject(new Error('ECONNRESET'))

/** Makes reading `Promise.prototype.constructor` throw, as a hostile host can. */
function hostileConstructor(): void {
  Object.defineProperty(Promise.prototype, 'constructor', {
    get() {
      throw new Error('hostile')
    },
    configurable: true
  })
}

function repairConstructor(): void {
  Object.defineProperty(Promise.prototype, 'constructor', {
    value: realConstructor,
    writable: true,
    configurable: true
  })
}

/** Plants a `then` on `Array.prototype`, which a refusing check reads before an array resolves. */
function plantArrayThen(): void {
  Object.defineProperty(Array.prototype, 'then', { value: () => undefined, configurable: true })
}

/**
 * Runs `run` under a forgery (a constructor that throws unless `install` says otherwise) and calls `done`
 * once the built-ins are repaired. A rejection left unhandled surfaces before `done`, where Jest fails the
 * test. It takes a callback and returns no promise: the runner reads `constructor` off any promise a test
 * returns, which would throw while the getter is live.
 */
function unhandledDuring(
  run: () => unknown,
  done: () => void,
  install: () => void = hostileConstructor
): void {
  install()
  try {
    run()
  } catch {
    // the call refusing is part of the outcome; only a rejection left unhandled fails the test
  }
  setTimeout(() => {
    repairConstructor()
    restoreBuiltins()
    setImmediate(done)
  }, 30)
}

afterEach(() => {
  repairConstructor()
  restoreBuiltins()
})

describe('promise helpers under a hostile promise built-in', () => {
  // The promise guard refuses before any QUIT is sent, so no rejection exists to leave unhandled: the
  // close reads as forced and the client is disconnected.
  it('refuses before the quit and forces the client when the constructor throws', (finish) => {
    const client = { status: 'ready', quit: jest.fn(bareRejection), disconnect: jest.fn() }
    const onForced = jest.fn()

    unhandledDuring(
      () => closeClient(client, 50, onForced),
      () => {
        try {
          expect(client.quit).not.toHaveBeenCalled()
          expect(onForced).toHaveBeenCalledTimes(1)
          expect(client.disconnect).toHaveBeenCalledTimes(1)
          finish()
        } catch (error) {
          finish(error)
        }
      }
    )
  })

  // The rejection of a command the guarded client forwards is handled the same way.
  it('leaves no rejection unhandled when the constructor throws and a command rejects', (finish) => {
    const guarded = guardClient({ ping: bareRejection })

    unhandledDuring(
      () => {
        // The caller's own promise is handled here, so a rejection Jest reports is the library's.
        const returned = guarded.ping()
        Object.defineProperty(returned, 'constructor', { value: RealPromise })
        realThen.call(returned, undefined, () => undefined)
      },
      () => finish()
    )
  })

  // execTransaction handles the rejected EXEC before its own check can throw.
  it('leaves no rejection unhandled when the constructor throws and the exec rejects', (finish) => {
    const transaction = { exec: bareRejection } as unknown as ChainableCommander

    unhandledDuring(
      () => {
        // The caller's own promise is handled here, so a rejection Jest reports is the library's.
        const returned = execTransaction(transaction)
        Object.defineProperty(returned, 'constructor', { value: RealPromise })
        realThen.call(returned, undefined, () => undefined)
      },
      () => finish()
    )
  })

  // A rejection handler that throws must not turn into a rejection of the promise `then` derives.
  it('leaves no rejection unhandled when the handler given to onRejection throws', (finish) => {
    onRejection(bareRejection(), () => {
      throw new Error('handler boom')
    })
    setTimeout(() => {
      // A rejection left unhandled surfaces before this callback, where Jest fails the test.
      setImmediate(() => finish())
    }, 30)
  })

  // A hooked setTimeout runs while closeClient arms its deadline; what it forges must not reach the verdict.
  it('keeps the close forced when setTimeout swaps the constructor, plants a then and restores both', async () => {
    const client = { status: 'ready', quit: jest.fn(bareRejection), disconnect: jest.fn() }
    const forced = jest.fn()
    const realSetTimeout = globalThis.setTimeout
    // Captured before the hook runs: `RealPromise` is the global itself, so reading `then` through it
    // after the plant would restore the forged method.
    const originalThen = realThen
    const originalConstructor = realConstructor
    let hookRuns = 0
    let restored = true

    const outcome = await underForgery(
      () => {
        globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
          hookRuns += 1
          Promise.prototype.constructor = class Imposter {} as unknown as PromiseConstructor
          Promise.prototype.then = forgedThen as typeof Promise.prototype.then
          const timer = realSetTimeout(...args)
          Promise.prototype.then = originalThen
          Promise.prototype.constructor = originalConstructor
          // Read inside the hook: the harness restores the built-ins again before the row's own assertions.
          restored &&=
            Promise.prototype.then === originalThen &&
            Promise.prototype.constructor === originalConstructor
          return timer
        }) as typeof setTimeout
      },
      () => closeClient(client, 50, forced)
    )
    globalThis.setTimeout = realSetTimeout

    expect(hookRuns).toBeGreaterThan(0)
    expect(restored).toBe(true)
    expect(outcome.settled).toBe('resolved')
    expect(forced).toHaveBeenCalledTimes(1)
    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })
})

describe('the deadline of settleWithin', () => {
  // Scenario: a hooked setTimeout plants Array.prototype.then while it arms the deadline, so the guard that
  // runs right after the timer exists refuses. Rule: the refusal is the outcome, and the deadline it armed is
  // cleared, so an abandoned timer cannot keep the process alive.
  it('is cleared when the guard refuses right after the timer was armed', async () => {
    const realSetTimeout = globalThis.setTimeout
    const realClearTimeout = globalThis.clearTimeout
    const armed: unknown[] = []
    const cleared: unknown[] = []
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      Object.defineProperty(Array.prototype, 'then', {
        value: () => undefined,
        configurable: true,
        writable: true
      })
      const timer = realSetTimeout(...args)
      armed.push(timer)
      return timer
    }) as typeof setTimeout
    globalThis.clearTimeout = ((timer: Parameters<typeof clearTimeout>[0]) => {
      cleared.push(timer)
      realClearTimeout(timer)
    }) as typeof clearTimeout
    let pending: Promise<unknown>
    try {
      pending = settleWithin(new RealPromise(() => undefined), 60_000)
    } finally {
      // The refusal is thrown before the first wait, so nothing needs the plant after the call returned.
      Reflect.deleteProperty(Array.prototype, 'then')
      globalThis.setTimeout = realSetTimeout
      globalThis.clearTimeout = realClearTimeout
    }

    await expect(pending).rejects.toMatchObject({ code: CACHE_ERROR_CODES.INVALID_OPTIONS })
    expect(armed).toHaveLength(1)
    expect(cleared).toHaveLength(1)
    expect(cleared[0] === armed[0]).toBe(true)
  })
})

describe('inputs that are already running', () => {
  /** Runs `call` under `install`, handling the promise it returns; Jest fails a rejection left unhandled. */
  function expectNoUnhandled(
    call: () => Promise<unknown>,
    install: () => void,
    finish: (error?: unknown) => void
  ): void {
    unhandledDuring(
      () => {
        realThen.call(call(), undefined, () => undefined)
      },
      () => finish(),
      install
    )
  }

  // The check refuses before awaiting, and the rejection of an input must already have a handler.
  it('awaitAll handles a rejecting input before a planted then makes it refuse', (finish) => {
    expectNoUnhandled(() => awaitAll([bareRejection()]), plantArrayThen, finish)
  })

  // The same holds for the work a deadline waits on.
  it('settleWithin handles a rejecting work before a planted then makes it refuse', (finish) => {
    expectNoUnhandled(() => settleWithin(bareRejection(), 1000), plantArrayThen, finish)
  })

  // One input that cannot take a pin must not leave the inputs after it without a handler.
  it('awaitAll still watches every input when one of them is frozen', (finish) => {
    const frozen = Object.freeze(
      new IntrinsicPromise<never>((_resolve, reject) => setTimeout(reject, 5, 'x'))
    )
    expectNoUnhandled(
      () => awaitAll([frozen, bareRejection()]),
      () => undefined,
      finish
    )
  })

  // Two unpinnable inputs: the call refuses once, with the guard's code, and both are watched.
  it('awaitAll refuses when two inputs are frozen', async () => {
    const frozen = (): Promise<never> =>
      Object.freeze(new IntrinsicPromise<never>((_resolve, reject) => setTimeout(reject, 5, 'x')))

    await expect(awaitAll([frozen(), frozen()])).rejects.toMatchObject({
      code: 'cache.invalid_options'
    })
  })

  // A host promise that cannot take a pin is still watched: its later rejection is absorbed, not unhandled.
  it('absorbCall watches a frozen host promise before pinned refuses it', (finish) => {
    const frozen = Object.freeze(
      new IntrinsicPromise<never>((_resolve, reject) => setTimeout(reject, 5, 'x'))
    )
    expectNoUnhandled(
      async () => {
        absorbCall(
          () => frozen,
          () => undefined
        )
      },
      () => undefined,
      finish
    )
  })
})

describe('pinConstructor', () => {
  // A frozen promise cannot hold the property: the pin refuses, never reports success.
  it('refuses a frozen promise and watches it all the same', (finish) => {
    const frozen = Object.freeze(
      new IntrinsicPromise((_resolve, reject) => setTimeout(reject, 5, 'x'))
    )
    let handled = 0
    expect(() => onRejection(frozen, () => (handled += 1))).toThrow()
    setTimeout(() => {
      try {
        expect(handled).toBe(1)
        finish()
      } catch (error) {
        finish(error)
      }
    }, 30)
  })

  // The pin cannot be removed or rewritten once it is in place.
  it('cannot be changed after the promise was pinned', () => {
    const pinned = new IntrinsicPromise<void>((resolve) => resolve())
    pinConstructor(pinned)

    expect(() => Object.defineProperty(pinned, 'constructor', { value: Object })).toThrow()
    expect(Reflect.deleteProperty(pinned, 'constructor')).toBe(false)
    expect(() => pinConstructor(pinned)).not.toThrow()
  })
})

/** What a row expects of a call the promise guard refused. */
const REFUSED = { settled: 'rejected', value: { code: CACHE_ERROR_CODES.INVALID_OPTIONS } }

/** Starts `call` with a `then` planted, and takes it off as soon as the synchronous part has run. */
function startedUnderPlant<T>(call: () => Promise<T>): ReturnType<typeof outcomeOf> {
  plantForgingThen()
  const pending = call()
  removeForgingThen()
  return outcomeOf(pending)
}

/** Plants a `then` while the work of an already started call settles, and takes it off afterwards. */
async function settledUnderPlant(
  outcome: ReturnType<typeof outcomeOf>,
  settle: () => void
): ReturnType<typeof outcomeOf> {
  plantForgingThen()
  settle()
  await turn()
  removeForgingThen()
  return outcome
}

describe('nextStep, with a then planted around its await', () => {
  // Rule: a defect present before the step is awaited refuses it, even when it is gone by the time the step arrives.
  it('refuses a step when the defect is there before the await only', async () => {
    const step = deferred<IteratorResult<string>>()

    const outcome = startedUnderPlant(() => nextStep({ next: () => step.promise }))
    step.resolve({ done: false, value: 'a' })

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: a defect that appears while the step is awaited refuses the step that arrives under it.
  it('refuses a step that arrives under a defect planted during the await', async () => {
    const step = deferred<IteratorResult<string>>()
    const outcome = outcomeOf(nextStep({ next: () => step.promise }))

    const ended = await settledUnderPlant(outcome, () => step.resolve({ done: false, value: 'a' }))

    expect(ended).toMatchObject(REFUSED)
  })
})

describe('settleWithin, at each of its checks', () => {
  // Rule: a defect present at the call rejects the call itself, before a deadline is armed. A hooked setTimeout
  // that removes the defect would otherwise turn the refusal into an ordinary settlement.
  it('rejects before it arms the deadline when the machinery is already replaced', async () => {
    const realSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      removeForgingThen()
      return realSetTimeout(...args)
    }) as typeof setTimeout
    let outcome: ReturnType<typeof outcomeOf>
    try {
      plantForgingThen()
      outcome = outcomeOf(settleWithin(RealPromise.resolve('reply'), 1000))
    } finally {
      globalThis.setTimeout = realSetTimeout
      removeForgingThen()
    }

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: the inner wait checks again before its own await, so a defect planted after the first check (here by a
  // promise observer) is the settlement, and the work is not read through it.
  it('reports a defect planted between the first check and the inner await', async () => {
    const realSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      removeForgingThen()
      return realSetTimeout(...args)
    }) as typeof setTimeout
    const stop = onPromiseCreated(OUTCOME_OF_SETTLE_WITHIN, plantForgingThen)
    let outcome: ReturnType<typeof outcomeOf>
    try {
      outcome = outcomeOf(settleWithin(RealPromise.resolve('reply'), 1000))
    } finally {
      stop()
      globalThis.setTimeout = realSetTimeout
      removeForgingThen()
    }

    expect(await outcome).toMatchObject({
      settled: 'resolved',
      value: { kind: 'error', error: { code: CACHE_ERROR_CODES.INVALID_OPTIONS } }
    })
  })

  // Rule: a settlement is not handed over under a defect that appeared while the work was awaited.
  it('refuses a settlement that arrives under a defect planted during the wait', async () => {
    const work = deferred<string>()
    const outcome = outcomeOf(settleWithin(work.promise, 1000))

    const ended = await settledUnderPlant(outcome, () => work.resolve('reply'))

    expect(ended).toMatchObject(REFUSED)
  })

  // Rule: a promise of the library that cannot be pinned is refused, never used; this holds for the inner wait,
  // which a promise observer can freeze at its creation. The refusal comes from the `ignoreRejection` of that
  // wait, which pins what it watches: without the call the frozen wait is accepted and the reply comes back.
  it('fails closed when the promise of its inner wait cannot be pinned', async () => {
    const stop = onPromiseCreated(INNER_WAIT_OF.settleWithin, Object.freeze)
    let outcome: ReturnType<typeof outcomeOf>
    try {
      outcome = outcomeOf(settleWithin(RealPromise.resolve('reply'), 1000))
    } finally {
      stop()
    }

    expect(await outcome).toMatchObject(REFUSED)
  })
})

describe('awaitAll, at each of its checks', () => {
  // Rule: a defect present once every input is watched rejects the call there, before the inner wait starts. An
  // observer that removes it when the inner wait is created would otherwise let the values through.
  it('refuses a defect planted while the inputs were watched, before the inner wait', async () => {
    let stop: () => void = () => undefined
    const planting = {
      get then(): (resolve: (value: string) => void) => void {
        plantForgingThen()
        stop = onPromiseCreated(INNER_WAIT_OF.awaitAll, removeForgingThen)
        return (resolve) => resolve('a')
      }
    } as unknown as Promise<string>
    let outcome: ReturnType<typeof outcomeOf>
    try {
      outcome = outcomeOf(awaitAll([planting]))
    } finally {
      stop()
      removeForgingThen()
    }

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: each member is checked before its own await, so a defect that is there between two members refuses the
  // aggregate even when it is gone before the later member settles.
  it('refuses a defect that is there between two members only', async () => {
    const first = deferred<number>()
    const second = deferred<number>()
    const outcome = outcomeOf(awaitAll([first.promise, second.promise]))

    plantForgingThen()
    first.resolve(1)
    await turn()
    removeForgingThen()
    second.resolve(2)

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: a promise of the library that cannot be pinned is refused; this holds for the inner wait. The refusal
  // comes from the `ignoreRejection` of that wait: without the call the frozen wait is accepted and the values come back.
  it('fails closed when the promise of its inner wait cannot be pinned', async () => {
    const stop = onPromiseCreated(INNER_WAIT_OF.awaitAll, Object.freeze)
    let outcome: ReturnType<typeof outcomeOf>
    try {
      outcome = outcomeOf(awaitAll([RealPromise.resolve(1)]))
    } finally {
      stop()
    }

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: the aggregate is checked again before it is awaited, so a defect planted when the inner wait started
  // refuses it even with no member to check.
  it('refuses a defect planted after the inner wait started, before the aggregate is awaited', async () => {
    const stop = onPromiseCreated(INNER_WAIT_OF.awaitAll, plantForgingThen)
    let outcome: ReturnType<typeof outcomeOf>
    try {
      outcome = outcomeOf(awaitAll([]))
    } finally {
      stop()
      removeForgingThen()
    }

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: the array of values is not returned under a `then` planted during the wait, which would answer for it.
  it('does not let a then planted during the wait answer for the values', async () => {
    const member = deferred<number>()
    const outcome = outcomeOf(awaitAll([member.promise]))

    const ended = await settledUnderPlant(outcome, () => member.resolve(1))

    expect(ended).toMatchObject(REFUSED)
  })
})

describe('a command of a guarded client, at each of its checks', () => {
  /** A guarded client whose `ping` answers when the row says so. */
  function pinging(): { ping: () => Promise<string>; answer: (reply: string) => void } {
    const reply = deferred<string>()
    const guarded = guardClient({ ping: () => reply.promise })
    return { ping: () => guarded.ping(), answer: reply.resolve }
  }

  // Rule: a defect present when the command is awaited fails the command, even when it is gone before the reply.
  it('fails a command when the defect is there before the await only', async () => {
    const client = pinging()

    const outcome = startedUnderPlant(client.ping)
    client.answer('PONG')

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: a reply that arrives under a defect planted while the command was awaited is not handed to the caller.
  it('fails a command whose reply arrives under a defect', async () => {
    const client = pinging()
    const outcome = outcomeOf(client.ping())

    const ended = await settledUnderPlant(outcome, () => client.answer('PONG'))

    expect(ended).toMatchObject(REFUSED)
  })
})

describe('closeClient, between the quit and its wait', () => {
  // Rule: the rejection of a QUIT already sent has a handler before the guard can refuse, so a refusal does not
  // leave it unhandled (Jest fails the test that does); the close reads as forced.
  it('handles a rejecting quit that planted a then, and forces the client', async () => {
    const client = {
      status: 'ready',
      quit: (): Promise<never> => {
        plantForgingThen()
        return bareRejection()
      },
      disconnect: jest.fn()
    }
    const forced = jest.fn()

    const closing = closeClient(client, 1000, forced)
    removeForgingThen()
    await closing
    await turn()

    expect(forced).toHaveBeenCalledTimes(1)
    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })

  // Rule: a defect that is there once the quit was sent forces the close, even when the quit's own `then` removes
  // it before the deadline wait starts: the close is never reported clean.
  it('forces the close when a defect appears after the quit and leaves before the wait', async () => {
    let planted = false
    const quit = {
      get then(): (resolve: (value: string) => void) => void {
        if (planted) removeForgingThen()
        return (resolve) => resolve('OK')
      }
    } as unknown as Promise<unknown>
    const client = {
      status: 'ready',
      quit: (): Promise<unknown> => quit,
      disconnect: jest.fn(),
      get nodes(): undefined {
        if (!planted) {
          plantForgingThen()
          planted = true
        }
        return undefined
      }
    }
    const forced = jest.fn()

    const closing = closeClient(client, 1000, forced)
    removeForgingThen()
    await closing

    expect(forced).toHaveBeenCalledTimes(1)
    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })
})

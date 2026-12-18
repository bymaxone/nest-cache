/**
 * A rejection the promise helpers were handed is never left unhandled, and the verdict helpers answer
 * from the value alone.
 *
 * Layer: server. A mutant that drops a handler leaves a rejection unhandled; under Node 24 that ends the
 * process (a runner crash, not a failing test), so the mutation run could not tell it from an environment
 * fault. Each case here installs its own `unhandledRejection` listener, which keeps the process alive and
 * turns a dropped handler into an assertion that fails the one test.
 */
import {
  absorbCall,
  ignoreRejection,
  isNativePromise,
  onRejection,
  pinConstructor,
  settleWithin
} from './settle'

/** Runs `run`, waits for the event loop to drain, and returns what Node reported as unhandled. */
async function unhandledDuring(run: () => unknown): Promise<unknown[]> {
  const seen: unknown[] = []
  const listener = (reason: unknown): void => {
    seen.push(reason)
  }
  process.on('unhandledRejection', listener)
  try {
    try {
      await run()
    } catch {
      // a refusal is part of the outcome; only an unhandled rejection is under test
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
  } finally {
    process.off('unhandledRejection', listener)
  }
  return seen
}

/** A rejection nobody handled yet, as a client returns for a command. */
const bare = (): Promise<never> => Promise.reject(new Error('ECONNRESET'))

/** A promise that rejects and cannot take a `constructor` property. */
function frozenRejection(): Promise<never> {
  const promise = bare()
  Object.freeze(promise)
  return promise
}

describe('a rejection handed to the promise helpers is handled', () => {
  it('ignoreRejection leaves no rejection unhandled', async () => {
    expect(await unhandledDuring(() => ignoreRejection(bare()))).toEqual([])
  })

  it('onRejection reports the rejection to its handler and leaves none unhandled', async () => {
    const handler = jest.fn()
    expect(await unhandledDuring(() => onRejection(bare(), handler))).toEqual([])
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('onRejection watches a promise it cannot pin, then refuses it', async () => {
    const handler = jest.fn()
    const frozen = frozenRejection()
    let refused: unknown
    const seen = await unhandledDuring(() => {
      try {
        onRejection(frozen, handler)
      } catch (error) {
        refused = error
      }
    })
    expect(seen).toEqual([])
    expect(handler).toHaveBeenCalledTimes(1)
    expect(refused).toBeInstanceOf(Error)
  })

  it('onRejection does not refuse a promise it can pin', () => {
    expect(() => onRejection(bare(), jest.fn())).not.toThrow()
  })

  it('pinConstructor watches a promise it cannot pin and refuses it', async () => {
    const frozen = frozenRejection()
    let refused: unknown
    const seen = await unhandledDuring(() => {
      try {
        pinConstructor(frozen)
      } catch (error) {
        refused = error
      }
    })
    expect(seen).toEqual([])
    expect(refused).toBeInstanceOf(Error)
  })

  it('onRejection pins the constructor of the promise it watches', async () => {
    const promise = bare()
    await unhandledDuring(() => onRejection(promise, jest.fn()))
    expect(Object.getOwnPropertyDescriptor(promise, 'constructor')).toEqual({
      value: Promise,
      writable: false,
      enumerable: false,
      configurable: false
    })
  })

  it('settleWithin handles the work before the promise check refuses', async () => {
    // The check runs before settleWithin's first await, so the planted `then` is needed only for that call and
    // is gone before anything is returned: an array resolved with it in place would never settle.
    const refusals: unknown[] = []
    const seen = await unhandledDuring(async () => {
      Object.defineProperty(Array.prototype, 'then', { value: () => undefined, configurable: true })
      let call: Promise<unknown>
      try {
        call = settleWithin(bare(), 50)
      } finally {
        Reflect.deleteProperty(Array.prototype, 'then')
      }
      await call.catch((error: unknown) => refusals.push(error))
    })
    expect(seen).toEqual([])
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toMatchObject({ code: 'cache.invalid_options' })
  })

  it('settleWithin handles a rejection of the work', async () => {
    expect(await unhandledDuring(() => settleWithin(bare(), 50))).toEqual([])
  })

  it('settleWithin handles the rejection of work it refuses to pin', async () => {
    const frozen = frozenRejection()
    const refusals: unknown[] = []
    const seen = await unhandledDuring(async () => {
      await settleWithin(frozen, 50).catch((error: unknown) => refusals.push(error))
    })
    expect(seen).toEqual([])
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toMatchObject({ code: 'cache.invalid_options' })
  })

  it('absorbCall handles a rejection of the call', async () => {
    const onFailure = jest.fn()
    expect(await unhandledDuring(() => absorbCall(bare, onFailure))).toEqual([])
    expect(onFailure).toHaveBeenCalledTimes(1)
  })
})

describe('isNativePromise answers from the prototype chain', () => {
  it('is true for a promise and for a subclass of it', () => {
    class Sub extends Promise<number> {}
    expect(isNativePromise(Promise.resolve(1))).toBe(true)
    expect(isNativePromise(Sub.resolve(1))).toBe(true)
  })

  it.each([
    ['a plain object', {}],
    ['an object with a then', { then: (): void => undefined }],
    ['an object with no prototype', Object.create(null)],
    ['a function', (): void => undefined],
    ['null', null],
    ['a number', 1]
  ])('is false for %s', (_name, value) => {
    expect(isNativePromise(value)).toBe(false)
  })
})

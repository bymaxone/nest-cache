/**
 * Forgeries of the promise built-ins, for the specs that prove a decision cannot be written by a host.
 *
 * Layer: test helper. Every forgery is installed around one call and removed before the test runner
 * awaits anything else, because the runner awaits through the same `then`.
 */

import { promiseHooks } from 'node:v8'

/** The intrinsic `Promise.race`, captured before any row replaces it. */
export const realRace = Promise.race
/** The intrinsic `Promise.all`, captured before any row replaces it. */
export const realAll = Promise.all
/** The intrinsic `Promise.prototype.catch`, captured so a row can restore it. */
export const realCatch = Promise.prototype.catch
/** The intrinsic `Promise.prototype.then`, for rows that call it directly or restore it. */
export const realThen = Promise.prototype.then
/** The intrinsic `Promise.prototype.constructor`, captured so a row can repair it. */
export const realConstructor = Promise.prototype.constructor
/** The intrinsic `Promise` global, captured so a row can restore a replaced binding. */
export const RealPromise = Promise

/** The descriptor of the intrinsic `Promise[Symbol.species]`, captured so a row can restore it. */
export const realSpecies = Object.getOwnPropertyDescriptor(
  Promise,
  Symbol.species
) as PropertyDescriptor

/** Puts every built-in a row replaced or planted back. */
export function restoreBuiltins(): void {
  Promise.race = realRace
  Promise.all = realAll
  Promise.prototype.catch = realCatch
  Promise.prototype.then = realThen
  Promise.prototype.constructor = realConstructor
  globalThis.Promise = RealPromise
  Object.defineProperty(Promise, Symbol.species, realSpecies)
  for (const owner of [Object.prototype, Array.prototype, Function.prototype]) {
    Reflect.deleteProperty(owner, 'then')
  }
  Reflect.deleteProperty(Object.prototype, 'get')
}

/**
 * Runs `run` while `install` has replaced a built-in, and restores them before returning.
 *
 * @param install - Replaces or plants what the row forges.
 * @param run - The call under test.
 * @returns Whether `run` resolved or rejected, and with what.
 */
export async function underForgery(
  install: () => void,
  run: () => Promise<unknown>
): Promise<{ settled: 'resolved' | 'rejected'; value: unknown }> {
  install()
  try {
    return { settled: 'resolved', value: await run() }
  } catch (error) {
    return { settled: 'rejected', value: error }
  } finally {
    restoreBuiltins()
  }
}

/** A rejection already handled through the real `then`, so a forged verdict is not also a crash. */
export function handledRejection(error: Error = new Error('ECONNRESET')): Promise<never> {
  const rejected = Promise.reject(error)
  realThen.call(rejected, undefined, () => undefined)
  return rejected
}

/** A `then` that answers `'PONG'` for whatever it is asked to wait for, after swapping the constructor (H1). */
export function forgedThen(this: Promise<unknown>, resolve?: (value: unknown) => unknown): unknown {
  Promise.prototype.constructor = Object as unknown as PromiseConstructor
  queueMicrotask(() => {
    Promise.prototype.constructor = realConstructor
  })
  resolve?.('PONG')
  return undefined
}

/**
 * Installs a one-shot attacker on `Promise.prototype`: `constructor` and `then` become accessors that each
 * restore their own original on the first read and answer `value` to whatever adopts the promise. A host call
 * that plants it and returns a promise leaves the checks made before the call and after the await clean.
 *
 * @param value - What the forged `then` resolves with.
 * @returns A counter of the reads that found the accessors: zero means nothing awaited a promise through them.
 */
export function plantSelfRestoring(value: unknown): { reads: () => number } {
  let reads = 0
  const slot = (key: 'constructor' | 'then', original: unknown, forged: unknown): void => {
    Object.defineProperty(Promise.prototype, key, {
      configurable: true,
      enumerable: false,
      get(): unknown {
        reads += 1
        Object.defineProperty(Promise.prototype, key, {
          configurable: true,
          enumerable: false,
          writable: true,
          value: original
        })
        return forged
      }
    })
  }
  slot('constructor', realConstructor, Object)
  slot('then', realThen, (resolve?: (answer: unknown) => unknown): void => void resolve?.(value))
  return { reads: () => reads }
}

/** A `then` on `Array.prototype`, which the guard refuses and which answers `'forged'` for any array resolved. */
export function plantForgingThen(): void {
  Object.defineProperty(Array.prototype, 'then', {
    configurable: true,
    value: (resolve: (value: unknown) => void): void => resolve('forged')
  })
}

/** Takes the planted `then` off `Array.prototype`. */
export function removeForgingThen(): void {
  Reflect.deleteProperty(Array.prototype, 'then')
}

/** How `promise` ended, with the handler attached now, before a row plants anything. */
export function outcomeOf(
  promise: Promise<unknown>
): Promise<{ settled: 'resolved' | 'rejected'; value: unknown }> {
  return new RealPromise((resolve) => {
    realThen.call(
      promise,
      (value: unknown) => resolve({ settled: 'resolved', value }),
      (value: unknown) => resolve({ settled: 'rejected', value })
    )
  })
}

/** A promise a row settles when it chooses to. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new RealPromise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

/** Lets every microtask already queued run. */
export function turn(): Promise<void> {
  return new RealPromise<void>((resolve) => setImmediate(resolve))
}

/**
 * Plays a host that observes promises: calls `act` once, with the first promise whose creation stack matches
 * `where`, synchronously at its creation. It is how a row runs code between two statements that call none.
 *
 * @returns Stops the observation.
 */
export function onPromiseCreated(
  where: RegExp,
  act: (promise: Promise<unknown>) => void
): () => void {
  let done = false
  const stop = promiseHooks.onInit((promise) => {
    if (done || !where.test(String(new Error().stack))) return
    done = true
    act(promise)
  }) as () => void
  return stop
}

/** The creation of the promise of the inner wait that each of these functions of `settle.ts` starts. */
export const INNER_WAIT_OF = {
  settleWithin: /at \S*settle\.ts:\d+:\d+\)?\n +at settleWithin /,
  awaitAll: /at \S*settle\.ts:\d+:\d+\)?\n +at awaitAll /
} as const

/** The creation of the promise that carries the outcome of `settleWithin`. */
export const OUTCOME_OF_SETTLE_WITHIN = /at new Promise \(<anonymous>\)\n +at settleWithin /

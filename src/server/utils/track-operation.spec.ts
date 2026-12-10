/**
 * Unit tests for {@link trackOperation} and {@link reportOperation}.
 *
 * Layer: server. The outcome reaches `events.onOperation` exactly once per command, a failing
 * command still fails the caller, and a faulty observer never changes what the command returned.
 */
import { completed, found, reportOperation, trackOperation } from './track-operation'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import {
  deferred,
  outcomeOf,
  plantForgingThen,
  removeForgingThen,
  turn
} from '../../test-helpers/forge-promise'

describe('trackOperation', () => {
  // Scenario: a command that resolves, with no classifier.
  // Rule: it is reported as `ok` once, and its value reaches the caller.
  it('reports ok for a command that completes and returns its value', async () => {
    const onOperation = jest.fn()

    const result = await trackOperation({ onOperation }, 'set', async () => 7)

    expect(result).toBe(7)
    expect(onOperation.mock.calls).toEqual([['set', 'ok']])
  })

  it('reports what the classifier names', async () => {
    const onOperation = jest.fn()

    await trackOperation(
      { onOperation },
      'get',
      async () => null,
      (value) => found(value !== null)
    )

    expect(onOperation.mock.calls).toEqual([['get', 'miss']])
  })

  // Scenario: the command rejects.
  // Rule: `error` is reported once and the caller sees the same error object.
  it('reports error once and rethrows the same error', async () => {
    const onOperation = jest.fn()
    const failure = new Error('boom')

    await expect(
      trackOperation({ onOperation }, 'del', async () => Promise.reject(failure))
    ).rejects.toBe(failure)

    expect(onOperation.mock.calls).toEqual([['del', 'error']])
  })

  // Scenario: no observer is set.
  // Rule: the command runs and nothing is classified.
  it.each([undefined, {}])('runs the command untouched when the hooks are %p', async (events) => {
    const classify = jest.fn(() => 'hit' as const)

    const result = await trackOperation(events, 'get', async () => 'v', classify)

    expect(result).toBe('v')
    expect(classify).not.toHaveBeenCalled()
  })

  // Scenario: the observer throws, synchronously or by rejecting.
  // Rule: the command's value is unchanged and nothing escapes.
  it.each([
    [
      'throws',
      (): never => {
        throw new Error('sink')
      }
    ],
    ['rejects', async (): Promise<never> => Promise.reject(new Error('sink'))]
  ])('returns the value when the observer %s', async (_how, onOperation) => {
    await expect(trackOperation({ onOperation }, 'get', async () => 3)).resolves.toBe(3)
  })

  // Scenario: the host's `events` object throws when the hook is read (a getter, a Proxy trap).
  // Rule: the command still runs and returns, and nothing is reported.
  it('runs the command when reading the hook throws', async () => {
    const events = {
      get onOperation(): never {
        throw new Error('trap')
      }
    }

    const classify = jest.fn(() => 'hit' as const)

    await expect(trackOperation(events, 'get', async () => 7, classify)).resolves.toBe(7)
    expect(classify).not.toHaveBeenCalled()
    await expect(
      trackOperation(events, 'get', async () => Promise.reject(new Error('boom')))
    ).rejects.toThrow('boom')
  })

  it('names the two outcomes of a command with nothing to report', () => {
    expect([completed(), found(true), found(false)]).toEqual(['ok', 'hit', 'miss'])
  })
})

describe('reportOperation', () => {
  it('does nothing when there are no events', () => {
    expect(() => reportOperation(undefined, 'get', 'hit')).not.toThrow()
  })
})

describe('trackOperation under a then planted around its await', () => {
  const REFUSED = { settled: 'rejected', value: { code: CACHE_ERROR_CODES.INVALID_OPTIONS } }

  // Rule: with or without an observer, a defect present before the command is awaited fails the operation, even
  // when it is gone before the command answers.
  it.each([
    ['unobserved', undefined],
    ['observed', { onOperation: (): void => undefined }]
  ])('refuses an %s command when the defect is there before the await only', async (_n, events) => {
    const reply = deferred<string>()

    plantForgingThen()
    const pending = trackOperation(events, 'get', () => reply.promise)
    removeForgingThen()
    const outcome = outcomeOf(pending)
    reply.resolve('v')

    expect(await outcome).toMatchObject(REFUSED)
  })

  // Rule: an unobserved command whose reply arrives under a defect planted during the wait is not handed over.
  it('refuses an unobserved reply that arrives under a defect', async () => {
    const reply = deferred<string>()
    const outcome = outcomeOf(trackOperation(undefined, 'get', () => reply.promise))

    plantForgingThen()
    reply.resolve('v')
    await turn()
    removeForgingThen()

    expect(await outcome).toMatchObject(REFUSED)
  })
})

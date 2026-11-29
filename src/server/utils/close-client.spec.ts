/**
 * Unit tests for {@link closeClient}: a quit that is bounded by a deadline, a forced disconnect that
 * is signalled first, and a client that has ended being left alone.
 *
 * Layer: server.
 */
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { closeClient, type ClosableClient } from './close-client'

/** A client stub with the given status whose `quit` is `quit`. */
const client = (
  quit: () => Promise<unknown>,
  status = 'ready'
): ClosableClient & {
  disconnect: jest.Mock
} => ({ status, quit: jest.fn(quit), disconnect: jest.fn() })

describe('closeClient', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  // A quit that completes in time is the graceful path: nothing is forced, nothing is signalled and
  // the deadline timer does not outlive the call.
  it('leaves a client that quit in time alone and clears the deadline timer', async () => {
    jest.useFakeTimers()
    const stub = client(() => Promise.resolve('OK'))
    const onForced = jest.fn()

    await closeClient(stub, 1_000, onForced)

    expect(stub.disconnect).not.toHaveBeenCalled()
    expect(onForced).not.toHaveBeenCalled()
    expect(jest.getTimerCount()).toBe(0)
  })

  // The deadline is the bound: a quit that never settles is forced closed exactly at it, and the
  // teardown is signalled before the disconnect.
  it('forces a quit that never settles at the deadline, signalling first', async () => {
    jest.useFakeTimers()
    const stub = client(() => new Promise<never>(() => undefined))
    const order: string[] = []
    stub.disconnect.mockImplementation(() => order.push('disconnect'))

    const closing = closeClient(stub, 500, () => order.push('signal'))
    await jest.advanceTimersByTimeAsync(499)
    expect(order).toEqual([])
    await jest.advanceTimersByTimeAsync(1)
    await closing

    expect(order).toEqual(['signal', 'disconnect'])
    expect(jest.getTimerCount()).toBe(0)
  })

  // A quit that is refused is forced closed at once and the call resolves: the rejection is handled,
  // not left unhandled, even when the quit settles again after the deadline.
  it('forces a client whose quit rejects, without an unhandled rejection', async () => {
    const unhandled = jest.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const stub = client(() => Promise.reject(new Error('quit refused')))
      const onForced = jest.fn()

      await expect(closeClient(stub, 500, onForced)).resolves.toBeUndefined()
      await new Promise<void>((resolve) => setImmediate(resolve))

      expect(onForced).toHaveBeenCalledTimes(1)
      expect(stub.disconnect).toHaveBeenCalledTimes(1)
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  // A quit that rejects only after the deadline lost the race: it must not be reported twice or
  // surface as an unhandled rejection.
  it('handles a quit that rejects after the deadline already forced the client', async () => {
    jest.useFakeTimers()
    const unhandled = jest.fn()
    process.on('unhandledRejection', unhandled)
    try {
      let rejectQuit: (error: Error) => void = () => undefined
      const stub = client(
        () =>
          new Promise<never>((_resolve, reject) => {
            rejectQuit = reject
          })
      )
      const onForced = jest.fn()

      const closing = closeClient(stub, 100, onForced)
      await jest.advanceTimersByTimeAsync(100)
      await closing
      rejectQuit(new Error('late'))
      await jest.advanceTimersByTimeAsync(10)

      expect(onForced).toHaveBeenCalledTimes(1)
      expect(stub.disconnect).toHaveBeenCalledTimes(1)
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  // A client that has ended has no stream to quit or close: nothing is sent and nothing is signalled.
  it('does nothing for a client that has ended', async () => {
    const stub = client(() => Promise.resolve('OK'), 'end')
    const onForced = jest.fn()

    await closeClient(stub, 500, onForced)

    expect(stub.quit).not.toHaveBeenCalled()
    expect(stub.disconnect).not.toHaveBeenCalled()
    expect(onForced).not.toHaveBeenCalled()
  })

  // A client with no live socket has nothing to quit: the server is down and ioredis is between attempts
  // ('reconnecting', 'close'), or a lazy client never connected ('wait'), where a QUIT would first open a
  // connection just to say goodbye. It is disconnected to stop the retries, without a quit and without
  // reporting a forced teardown: nothing was forced.
  it.each(['reconnecting', 'close', 'wait'])(
    'disconnects a client in status %s without quitting or reporting a forced teardown',
    async (status) => {
      const stub = client(() => Promise.resolve('OK'), status)
      const onForced = jest.fn()

      await closeClient(stub, 500, onForced)

      expect(stub.quit).not.toHaveBeenCalled()
      expect(onForced).not.toHaveBeenCalled()
      expect(stub.disconnect).toHaveBeenCalledTimes(1)
    }
  )

  // The control: a live connection that refuses the quit is the case `forced_disconnect` is for.
  it('still reports a forced teardown for a ready client whose quit is refused', async () => {
    const stub = client(() => Promise.reject(new Error('quit refused')), 'ready')
    const onForced = jest.fn()

    await closeClient(stub, 500, onForced)

    expect(onForced).toHaveBeenCalledTimes(1)
    expect(stub.disconnect).toHaveBeenCalledTimes(1)
  })

  // A connect still in flight can take a QUIT (the offline queue may hold it): the client is quit, bounded
  // by the deadline, and forced when the quit is refused.
  it.each(['connecting', 'connect'])(
    'quits a client in status %s and forces it when the quit is refused',
    async (status) => {
      const stub = client(() => Promise.reject(new Error('quit refused')), status)
      const onForced = jest.fn()

      await closeClient(stub, 500, onForced)

      expect(stub.quit).toHaveBeenCalledTimes(1)
      expect(onForced).toHaveBeenCalledTimes(1)
    }
  )

  // A status this code does not know, such as a value a later ioredis adds, must not silently become
  // "down": it is quit, with the quit raced against the deadline, and forced when that fails.
  it('quits a client in a status it does not know', async () => {
    const stub = client(() => Promise.reject(new Error('quit refused')), 'a-future-status')
    const onForced = jest.fn()

    await closeClient(stub, 500, onForced)

    expect(stub.quit).toHaveBeenCalledTimes(1)
    expect(onForced).toHaveBeenCalledTimes(1)
  })

  // A client with no live socket keeps what was queued on it. The flush comes before the disconnect:
  // a driver release whose disconnect flushes the queue itself would otherwise reject each command
  // with its own plain error first. Once, with the library's own refusal carrying fixed text.
  it.each(['reconnecting', 'close', 'wait'])(
    'rejects what is queued on a client in status %s before disconnecting it',
    async (status) => {
      const order: string[] = []
      const stub = Object.assign(
        client(() => Promise.resolve('OK'), status),
        { flushQueue: jest.fn((error: Error) => order.push(`flush:${error.message}`)) }
      )
      stub.disconnect.mockImplementation(() => order.push('disconnect'))

      await closeClient(stub, 1_000, jest.fn())

      expect(order).toEqual([
        `flush:${new CacheException(CACHE_ERROR_CODES.CONNECTION_LOST).message}`,
        'disconnect'
      ])
      const error = stub.flushQueue.mock.calls[0]?.[0]
      expect(error).toBeInstanceOf(CacheException)
      expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.CONNECTION_LOST)
      expect((error as CacheException).details).toEqual({ reason: 'shutdown' })
    }
  )

  // A forced close ends the same way for what is still queued: the teardown is signalled, then each
  // command gets the library's own refusal, then the client is disconnected.
  it.each([
    ['rejects', (): Promise<unknown> => Promise.reject(new Error('refused'))],
    ['never settles', (): Promise<unknown> => new Promise(() => undefined)]
  ])('rejects what is queued before forcing a client whose quit %s', async (_, quit) => {
    jest.useFakeTimers()
    const order: string[] = []
    const stub = Object.assign(client(quit, 'connecting'), {
      flushQueue: jest.fn(() => order.push('flush'))
    })
    stub.disconnect.mockImplementation(() => order.push('disconnect'))

    const closing = closeClient(stub, 1_000, () => order.push('signal'))
    await jest.advanceTimersByTimeAsync(1_000)
    await closing

    expect(order).toEqual(['signal', 'flush', 'disconnect'])
  })

  // The flush is not part of ioredis's public surface. A client without it is closed as before: the
  // call completes and the queued commands are left to their own timeouts.
  it('closes a down client that has no flushQueue and leaves its queue to the command timeouts', async () => {
    const stub = client(() => Promise.resolve('OK'), 'reconnecting')

    await expect(closeClient(stub, 1_000, jest.fn())).resolves.toBeUndefined()

    expect(stub.disconnect).toHaveBeenCalledTimes(1)
  })

  // A quit can succeed and leave a command behind (a cluster with no node yet answers it without
  // sending anything), so what is still queued is rejected once the quit has settled, with no forced
  // teardown and no disconnect.
  it.each(['ready', 'connecting', 'connect'])(
    'rejects what a clean quit left queued on a client in status %s',
    async (status) => {
      const order: string[] = []
      const stub = Object.assign(
        client(async () => order.push('quit'), status),
        { flushQueue: jest.fn(() => order.push('flush')) }
      )

      await closeClient(stub, 1_000, () => order.push('signal'))

      expect(order).toEqual(['quit', 'flush'])
      expect(stub.disconnect).not.toHaveBeenCalled()
    }
  )

  // A cluster that is quitting can never send what waits in its own queue, so that is rejected as soon
  // as the quit is called, before the driver can reject it itself. A standalone client delivers its
  // queue ahead of the QUIT, so nothing of it is touched until the quit has settled.
  it.each([
    ['a cluster', { nodes: (): unknown => [] }, 1],
    ['a standalone client', {}, 0]
  ])('flushes %s that many times while its quit is in flight', async (_, extra, flushes) => {
    jest.useFakeTimers()
    const stub = Object.assign(
      client(() => new Promise(() => undefined), 'connecting'),
      { flushQueue: jest.fn() },
      extra
    )

    const closing = closeClient(stub, 1_000, jest.fn())

    expect(stub.flushQueue).toHaveBeenCalledTimes(flushes)
    await jest.advanceTimersByTimeAsync(1_000)
    await closing
  })

  // An ended client has nothing queued that anything could still answer: it is left alone.
  it('does not flush a client that has ended', async () => {
    const stub = Object.assign(
      client(() => Promise.resolve('OK'), 'end'),
      { flushQueue: jest.fn() }
    )

    await closeClient(stub, 1_000, jest.fn())

    expect(stub.flushQueue).not.toHaveBeenCalled()
  })

  // A cluster keeps in-flight and waiting commands on its node clients, which its own flush does not
  // reach: each node is flushed too, and one that throws does not stop the others.
  it('flushes every node of a cluster, past one that throws', async () => {
    const own = jest.fn()
    const failing = {
      flushQueue: jest.fn(() => {
        throw new Error('flushQueue changed')
      })
    }
    const node = { flushQueue: jest.fn() }
    const stub = Object.assign(
      client(() => Promise.resolve('OK'), 'reconnecting'),
      { flushQueue: own, nodes: () => [failing, node] }
    )

    await closeClient(stub, 1_000, jest.fn())

    expect([own.mock.calls.length, failing.flushQueue.mock.calls.length]).toEqual([1, 1])
    expect(node.flushQueue.mock.calls[0]?.[0]).toBe(own.mock.calls[0]?.[0])
    expect(stub.disconnect).toHaveBeenCalledTimes(1)
  })

  // The node list is as private as the flush: a `nodes` that throws or answers something else leaves
  // the client's own flush in place and does not fail the close.
  it.each([
    [
      'throws',
      (): unknown => {
        throw new Error('nodes changed')
      }
    ],
    ['answers no list', (): unknown => undefined]
  ])('flushes the client itself when its nodes call %s', async (_, nodes) => {
    const stub = Object.assign(
      client(() => Promise.resolve('OK'), 'reconnecting'),
      { flushQueue: jest.fn(), nodes }
    )

    await expect(closeClient(stub, 1_000, jest.fn())).resolves.toBeUndefined()

    expect(stub.flushQueue).toHaveBeenCalledTimes(1)
    expect(stub.disconnect).toHaveBeenCalledTimes(1)
  })

  // flushQueue is a private API of ioredis. One that throws, or that a later release changes, must not
  // fail the application's shutdown: the client is still disconnected and the queued commands are
  // left to the driver and to their own timeouts, as when the method is missing.
  it('completes when flushQueue throws, with the client disconnected once', async () => {
    const stub = Object.assign(
      client(() => Promise.resolve('OK'), 'reconnecting'),
      {
        flushQueue: jest.fn(() => {
          throw new Error('flushQueue changed')
        })
      }
    )

    await expect(closeClient(stub, 1_000, jest.fn())).resolves.toBeUndefined()

    expect([stub.disconnect.mock.calls.length, stub.flushQueue.mock.calls.length]).toEqual([1, 1])
  })
})

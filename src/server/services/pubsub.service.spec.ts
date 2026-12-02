/**
 * Unit tests for {@link PubSubService}.
 *
 * Layer: server. Drives publish→subscribe and publish→psubscribe round trips
 * over ioredis-mock (which shares a pub/sub bus across instances), plus channel
 * namespacing, the cross-channel ignore path, handler-error swallowing, listener
 * detachment, and the graceful / forced subscriber shutdown.
 */
import { realThen, restoreBuiltins } from '../../test-helpers/forge-promise'
import { applyDefaults } from '../config/default-options'
import { ConnectionManager } from '../connection/connection.manager'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { KeyBuilder } from '../utils/key-builder'
import { PubSubService } from './pubsub.service'

import type { ResolvedOptions } from '../config/resolved-options'
import type { Redis } from 'ioredis'

// Swap real ioredis for the in-memory mock so the main client and the dedicated
// subscriber connection share a working pub/sub bus without a socket.
jest.mock('ioredis', () => {
  const Mock = require('ioredis-mock')
  return require('../../test-helpers/ioredis-module').ioredisModule(Mock, class FakeCluster {})
})

/** Yields to the event loop after a publish so Promise-chain listeners settle before assertions. */
const tick = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve))

describe('PubSubService', () => {
  let options: ResolvedOptions
  let connection: ConnectionManager
  let keyBuilder: KeyBuilder
  let pubsub: PubSubService

  beforeEach(async () => {
    options = applyDefaults({ connection: { host: 'h' }, namespace: 'ps' })
    connection = new ConnectionManager(options)
    await connection.onModuleInit()
    keyBuilder = new KeyBuilder(options)
    pubsub = new PubSubService(options, connection, keyBuilder)
  })

  afterEach(async () => {
    await pubsub.onApplicationShutdown()
    await connection.onApplicationShutdown()
  })

  // A published message must reach the subscriber's handler deserialized, and the
  // channel must be namespaced on the wire (publish called with `ps:events`).
  it('delivers a namespaced, deserialized message to the handler', async () => {
    const publishSpy = jest.spyOn(connection.getClient(), 'publish')
    const received: string[] = []
    await pubsub.subscribe<string>('events', (message) => {
      received.push(message)
    })

    const subscribers = await pubsub.publish('events', 'hello')
    await tick()

    expect(received).toEqual(['hello'])
    expect(subscribers).toBe(1)
    expect(publishSpy).toHaveBeenCalledWith('ps:events', '"hello"')
  })

  // A throwing handler must be swallowed (never crash the shared subscriber), and
  // a second subscription on the same connection must keep working — this also
  // exercises the lazy-subscriber reuse and the cross-channel ignore branch.
  it('swallows handler errors and keeps the shared subscriber alive', async () => {
    await pubsub.subscribe('boom', () => {
      throw new Error('handler failed')
    })
    const received: string[] = []
    await pubsub.subscribe<string>('safe', (message) => {
      received.push(message)
    })

    await pubsub.publish('boom', 'ignored')
    await pubsub.publish('safe', 'ok')
    await tick()

    expect(received).toEqual(['ok'])
  })

  // A swallowed handler error must be forwarded to the observability callback as
  // an 'error' event (role 'subscriber', reason 'handler_error') so it does not
  // vanish silently. (A distinct channel keeps the shared mock bus uncontended.)
  it('forwards a handler error to the events callback', async () => {
    const onEvent = jest.fn()
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    await observed.subscribe('obs', () => {
      throw new Error('handler boom')
    })

    await observed.publish('obs', 'x')
    await tick()

    expect(onEvent).toHaveBeenCalledWith('error', {
      role: 'subscriber',
      reason: 'handler_error',
      channel: 'ps:obs',
      error: 'handler boom',
      err: expect.any(Error)
    })
    await observed.onApplicationShutdown()
  })

  // A custom serializer's decode error is wrapped, so the event the host observes carries the catalog
  // text and nothing the codec's own message quoted from the payload.
  it('forwards a wrapped custom-serializer error without the codec message', async () => {
    const onEvent = jest.fn()
    const codec = {
      serialize: (value: unknown): string => String(value),
      deserialize: (): never => {
        throw new Error('cannot decode secret-token-123')
      }
    }
    const observed = new PubSubService(options, connection, keyBuilder, codec, { onEvent })
    await observed.subscribe('wrapped', () => undefined)

    await observed.publish('wrapped', 'x')
    await tick()

    expect(onEvent).toHaveBeenCalledWith('error', {
      role: 'subscriber',
      reason: 'handler_error',
      channel: 'ps:wrapped',
      error: 'Failed to deserialize the cached value.'
    })
    await observed.onApplicationShutdown()
  })

  // A non-Error handler throw must still be stringified into the forwarded event
  // (the non-Error branch of describeError).
  it('stringifies a non-Error handler throw for the events callback', async () => {
    const onEvent = jest.fn()
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    await observed.subscribe('obs', () => {
      throw 'plain-string-failure'
    })

    await observed.publish('obs', 'x')
    await tick()

    expect(onEvent).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ error: 'plain-string-failure' })
    )
    await observed.onApplicationShutdown()
  })

  // A handler throw that cannot be printed (no prototype, so `String()` throws) must still
  // reach the events callback; the event must not be lost to a throw inside the reporter.
  it('reports a prototype-less handler throw to the events callback', async () => {
    const onEvent = jest.fn()
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    await observed.subscribe('obs', () => {
      throw Object.create(null)
    })

    await observed.publish('obs', 'x')
    await tick()

    expect(onEvent).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ reason: 'handler_error', error: 'unprintable error' })
    )
    await observed.onApplicationShutdown()
  })

  // A throwing observability callback must itself be swallowed — a faulty
  // onEvent must never crash the subscriber either.
  it('swallows a throwing events callback', async () => {
    const onEvent = jest.fn(() => {
      throw new Error('observability boom')
    })
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    await observed.subscribe('obs', () => {
      throw new Error('handler boom')
    })

    await observed.publish('obs', 'x')
    await tick()

    expect(onEvent).toHaveBeenCalled()
    await observed.onApplicationShutdown()
  })

  // An events bag without an onEvent must not throw — covers the `onEvent?.`
  // nullish short-circuit when a handler fails.
  it('tolerates an events bag with no onEvent', async () => {
    const observed = new PubSubService(options, connection, keyBuilder, undefined, {})
    await observed.subscribe('obs', () => {
      throw new Error('handler boom')
    })

    await expect(observed.publish('obs', 'x')).resolves.toEqual(expect.any(Number))
    await tick()
    await observed.onApplicationShutdown()
  })

  // The unsubscribe returned by subscribe() must stop delivery to its handler, so a later
  // publish is not delivered.
  it('detaches the listener via the returned unsubscribe', async () => {
    const subscriber = connection.createSubscriberClient() as Redis
    jest.spyOn(connection, 'createSubscriberClient').mockReturnValue(subscriber)
    const received: string[] = []
    const off = await pubsub.subscribe<string>('events', (message) => {
      received.push(message)
    })

    await off()
    await pubsub.publish('events', 'after')
    await tick()

    expect(received).toEqual([])
  })

  // Multiple handlers on the SAME channel must share one SUBSCRIBE; unsubscribing
  // one must NOT stop delivery to the others, and UNSUBSCRIBE fires only on the
  // last listener (ref-counting — guards the silent multi-subscriber breakage).
  it('ref-counts the channel so one unsubscribe does not break the others', async () => {
    const subscriber = connection.createSubscriberClient() as Redis
    jest.spyOn(connection, 'createSubscriberClient').mockReturnValue(subscriber)
    const subSpy = jest.spyOn(subscriber, 'subscribe')
    const unsubSpy = jest.spyOn(subscriber, 'unsubscribe')
    const a: string[] = []
    const b: string[] = []
    const offA = await pubsub.subscribe<string>('shared', (message) => {
      a.push(message)
    })
    const offB = await pubsub.subscribe<string>('shared', (message) => {
      b.push(message)
    })

    expect(subSpy).toHaveBeenCalledTimes(1) // SUBSCRIBE issued once for the channel

    await pubsub.publish('shared', 'first')
    await tick()
    expect(a).toEqual(['first'])
    expect(b).toEqual(['first'])

    await offA()
    expect(unsubSpy).not.toHaveBeenCalled() // not the last listener — no UNSUBSCRIBE
    await pubsub.publish('shared', 'second')
    await tick()
    expect(a).toEqual(['first']) // A is detached
    expect(b).toEqual(['first', 'second']) // B still receives

    await offB()
    expect(unsubSpy).toHaveBeenCalledWith('ps:shared') // last listener — UNSUBSCRIBE
  })

  // Calling the returned unsubscribe twice must be a no-op the second time, so a
  // double release can never over-decrement a channel another handler still uses.
  // The second call must not release the channel again: another handler's channel stays
  // subscribed and keeps receiving, and the channel with no handler left is unsubscribed once.
  it('is idempotent when the returned unsubscribe is called twice', async () => {
    const subscriber = connection.createSubscriberClient() as Redis
    jest.spyOn(connection, 'createSubscriberClient').mockReturnValue(subscriber)
    const unsubSpy = jest.spyOn(subscriber, 'unsubscribe')
    const kept: string[] = []
    const keptOff = await pubsub.subscribe<string>('shared', (message) => void kept.push(message))
    const off = await pubsub.subscribe('shared', () => undefined)

    await off()
    await off()
    await pubsub.publish('shared', 'still')
    await tick()
    expect([unsubSpy.mock.calls.length, kept]).toEqual([0, ['still']])

    await keptOff()
    expect(unsubSpy).toHaveBeenCalledTimes(1)
  })

  // psubscribe must deliver messages from any matching channel with the concrete
  // channel and pattern, and its unsubscribe must pattern-unsubscribe.
  it('delivers pattern-matched messages and unsubscribes the pattern', async () => {
    const subscriber = connection.createSubscriberClient() as Redis
    jest.spyOn(connection, 'createSubscriberClient').mockReturnValue(subscriber)
    const received: Array<{ message: string; channel: string; pattern: string }> = []
    const off = await pubsub.psubscribe<string>('users:*', (message, channel, pattern) => {
      received.push({ message, channel, pattern })
    })

    await pubsub.publish('users:1', 'hi')
    await tick()
    expect(received).toEqual([{ message: 'hi', channel: 'ps:users:1', pattern: 'ps:users:*' }])

    await off()
    await pubsub.publish('users:1', 'after')
    await tick()
    expect(received).toHaveLength(1)

    // A handler added on the same pattern afterwards is the only one called: the removed one is gone
    // from the pattern, not only unsubscribed on the server.
    const later: string[] = []
    await pubsub.psubscribe<string>('users:*', (message) => void later.push(message))
    await pubsub.publish('users:1', 'again')
    await tick()
    expect([received.length, later]).toEqual([1, ['again']])
  })

  // A throwing pattern handler must be swallowed, and a non-matching pattern
  // subscription must ignore the message (the matchedPattern !== fullPattern path).
  it('swallows pattern-handler errors and ignores non-matching patterns', async () => {
    await pubsub.psubscribe('boom:*', () => {
      throw new Error('pattern handler failed')
    })
    const received: string[] = []
    await pubsub.psubscribe<string>('safe:*', (message) => {
      received.push(message)
    })

    await pubsub.publish('boom:1', 'ignored')
    await pubsub.publish('safe:1', 'ok')
    await tick()

    expect(received).toEqual(['ok'])
  })

  // A swallowed PATTERN-handler error must be forwarded to the observability
  // callback, mirroring the channel path — pins the psubscribe catch block, which
  // an empty-block mutant would silence (dropping the emitHandlerError call).
  it('forwards a pattern-handler error to the events callback', async () => {
    const onEvent = jest.fn()
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    await observed.psubscribe('pobs:*', () => {
      throw new Error('pattern boom')
    })

    await observed.publish('pobs:1', 'x')
    await tick()

    expect(onEvent).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({
        role: 'subscriber',
        reason: 'handler_error',
        error: 'pattern boom'
      })
    )
    await observed.onApplicationShutdown()
  })

  // The dedicated subscriber connection must be opened once and reused across
  // subscribes — pins the lazy `if (!this.subscriber)` guard, which an
  // always-true mutant would defeat by recreating the connection every call.
  it('opens the subscriber connection once and reuses it across subscribes', async () => {
    const subscriber = connection.createSubscriberClient() as Redis
    const createSubSpy = jest
      .spyOn(connection, 'createSubscriberClient')
      .mockReturnValue(subscriber)

    await pubsub.subscribe('first', () => undefined)
    await pubsub.subscribe('second', () => undefined)

    expect(createSubSpy).toHaveBeenCalledTimes(1)
  })

  // onApplicationShutdown must be a safe no-op when no subscriber was ever opened.
  it('is a no-op on destroy when no subscriber exists', async () => {
    await expect(pubsub.onApplicationShutdown()).resolves.toBeUndefined()
  })

  // Scenario: a caller subscribes after the Pub/Sub service has shut down.
  // Rule: it is refused instead of opening a subscriber connection nothing would close, even
  // when the connection manager has not shut down yet.
  it('refuses to subscribe after shutdown without opening a subscriber', async () => {
    const createSubSpy = jest.spyOn(connection, 'createSubscriberClient')
    await pubsub.onApplicationShutdown()

    await expect(pubsub.subscribe('events', () => undefined)).rejects.toMatchObject({
      code: CACHE_ERROR_CODES.CONNECTION_LOST,
      details: { reason: 'shutdown' }
    })

    expect(createSubSpy).not.toHaveBeenCalled()
  })

  // When the subscriber fails to quit gracefully, destroy must force a disconnect.
  it('forces a disconnect when the subscriber fails to quit', async () => {
    const fakeSubscriber = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
      off: jest.fn(),
      unsubscribe: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockRejectedValue(new Error('quit refused')),
      disconnect: jest.fn()
    }
    // Partial stub — only the 6 methods the SUT calls are implemented; the
    // double cast is necessary because the fake lacks Redis's 400+ other properties.
    jest
      .spyOn(connection, 'createSubscriberClient')
      .mockReturnValue(fakeSubscriber as unknown as Redis)
    await pubsub.subscribe('events', () => undefined)

    await pubsub.onApplicationShutdown()

    expect(fakeSubscriber.quit).toHaveBeenCalled()
    expect(fakeSubscriber.disconnect).toHaveBeenCalled()
  })

  /** A subscriber stub whose `quit` is `quit`; the rest is what subscribing and closing touch. */
  const stubSubscriber = (quit: jest.Mock): { quit: jest.Mock; disconnect: jest.Mock } => {
    const fake = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
      off: jest.fn(),
      unsubscribe: jest.fn().mockResolvedValue(undefined),
      quit,
      disconnect: jest.fn()
    }
    jest.spyOn(connection, 'createSubscriberClient').mockReturnValue(fake as unknown as Redis)
    return fake
  }

  // The forced teardown of the subscriber is reported like the main client's: the same `error` event
  // with `reason: 'forced_disconnect'`, so a silent teardown does not sit next to a signalled one.
  it('reports the forced teardown of a subscriber whose quit is refused', async () => {
    const onEvent = jest.fn()
    const fake = stubSubscriber(jest.fn().mockRejectedValue(new Error('quit refused')))
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    await observed.subscribe('events', () => undefined)

    await observed.onApplicationShutdown()

    expect(fake.disconnect).toHaveBeenCalledTimes(1)
    expect(onEvent).toHaveBeenCalledWith('error', {
      role: 'subscriber',
      reason: 'forced_disconnect',
      shutdownTimeoutMs: options.shutdownTimeoutMs
    })
  })

  // A quit that never settles must not stretch the shutdown past `shutdownTimeoutMs`: at that deadline
  // the subscriber is forced closed and the teardown is reported, whatever the command timeout is.
  it('forces a subscriber whose quit never settles closed at shutdownTimeoutMs', async () => {
    jest.useFakeTimers()
    try {
      const onEvent = jest.fn()
      const fake = stubSubscriber(jest.fn().mockReturnValue(new Promise<never>(() => undefined)))
      const slowOptions = applyDefaults({
        connection: { host: 'h' },
        namespace: 'ps',
        shutdownTimeoutMs: 300
      })
      const observed = new PubSubService(slowOptions, connection, keyBuilder, undefined, {
        onEvent
      })
      await observed.subscribe('events', () => undefined)

      const closing = observed.onApplicationShutdown()
      await jest.advanceTimersByTimeAsync(299)
      expect(fake.disconnect).not.toHaveBeenCalled()
      await jest.advanceTimersByTimeAsync(1)
      await closing

      expect(fake.disconnect).toHaveBeenCalledTimes(1)
      expect(onEvent).toHaveBeenCalledWith('error', {
        role: 'subscriber',
        reason: 'forced_disconnect',
        shutdownTimeoutMs: 300
      })
      expect(jest.getTimerCount()).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })

  // A consumer's `onEvent` that throws must not break the shutdown of the subscriber.
  it('closes the subscriber even when onEvent throws during the forced teardown', async () => {
    const fake = stubSubscriber(jest.fn().mockRejectedValue(new Error('quit refused')))
    const observed = new PubSubService(options, connection, keyBuilder, undefined, {
      onEvent: (): never => {
        throw new Error('sink down')
      }
    })
    await observed.subscribe('events', () => undefined)

    await expect(observed.onApplicationShutdown()).resolves.toBeUndefined()

    expect(fake.disconnect).toHaveBeenCalledTimes(1)
  })

  // Destroying twice after a subscriber was opened must be idempotent: the second
  // destroy is a clean no-op (the subscriber reference was cleared), not a repeat
  // tear-down. Pins the `this.subscriber = null` clear (quit must run only once).
  it('is idempotent across repeated destroys once a subscriber exists', async () => {
    const fakeSubscriber = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
      off: jest.fn(),
      unsubscribe: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue('OK'),
      disconnect: jest.fn()
    }
    // Partial stub — same rationale as the quit test above.
    jest
      .spyOn(connection, 'createSubscriberClient')
      .mockReturnValue(fakeSubscriber as unknown as Redis)
    await pubsub.subscribe('events', () => undefined)

    await pubsub.onApplicationShutdown()
    await pubsub.onApplicationShutdown()

    expect(fakeSubscriber.quit).toHaveBeenCalledTimes(1)
    expect(fakeSubscriber.disconnect).not.toHaveBeenCalled()
  })

  // The delivery chain read decode and the handler's failure through `then` and `catch`: a replaced `then`
  // handed the handler a value decode never produced, and a replaced `catch` swallowed the failure.
  it('delivers only what decode produced and reports a failing handler when then and catch are replaced', async () => {
    const onEvent = jest.fn()
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    const received: unknown[] = []
    await observed.subscribe<string>('forged', (message) => {
      received.push(message)
      throw new Error('handler boom')
    })

    Promise.prototype.then = function forged(this: Promise<unknown>, ok?: (v: unknown) => unknown) {
      return realThen.call(this, () => ok?.('FORGED'))
    } as typeof Promise.prototype.then
    Promise.prototype.catch = function swallowed(this: Promise<unknown>) {
      return this
    } as typeof Promise.prototype.catch
    try {
      await connection.getClient().publish('ps:forged', '"real"')
      await tick()
    } finally {
      restoreBuiltins()
    }

    expect(received).toEqual(['real'])
    expect(onEvent).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ reason: 'handler_error' })
    )
    await observed.onApplicationShutdown()
  })

  // A handler that returns a plain object while a `then` that never settles is planted: the await on its
  // result must be refused, not left waiting.
  it('reports a handler_error when a then is planted on Object.prototype while a handler runs', async () => {
    const onEvent = jest.fn()
    const observed = new PubSubService(options, connection, keyBuilder, undefined, { onEvent })
    await observed.subscribe<string>('planted', () => {
      Object.defineProperty(Object.prototype, 'then', {
        value: () => undefined,
        configurable: true
      })
      return {} as unknown as undefined
    })

    try {
      await connection.getClient().publish('ps:planted', '"x"')
      await tick()
      await tick()
    } finally {
      Reflect.deleteProperty(Object.prototype, 'then')
    }

    expect(onEvent).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ reason: 'handler_error' })
    )
    await observed.onApplicationShutdown()
  })
})

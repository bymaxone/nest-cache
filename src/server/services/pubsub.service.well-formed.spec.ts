/**
 * Unit tests for the well-formed UTF-16 rule on the channels of {@link PubSubService}.
 *
 * Layer: server. `publish`, `subscribe` and `psubscribe` namespace their channel or pattern
 * through the key builder, which refuses an unpaired surrogate with `INVALID_KEY` in both escaping
 * modes, so `events\uD800` and `events�` cannot name one channel on the wire.
 */
import { applyDefaults } from '../config/default-options'
import { ConnectionManager } from '../connection/connection.manager'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { KeyBuilder } from '../utils/key-builder'
import { PubSubService } from './pubsub.service'

// Swap the real ioredis for the in-memory mock so no socket is opened.
jest.mock('ioredis', () => {
  const Mock = require('ioredis-mock')
  return require('../../test-helpers/ioredis-module').ioredisModule(Mock, class FakeCluster {})
})

/** The details a rejected call carried, failing the test when it resolved. */
const detailsOf = async (call: () => Promise<unknown>): Promise<unknown> => {
  try {
    await call()
  } catch (error) {
    expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.INVALID_KEY)
    return (error as CacheException).details
  }
  throw new Error('expected the call to reject')
}

describe.each(['legacy', 'strict'] as const)(
  'PubSubService well-formed channels under %s',
  (mode) => {
    let connection: ConnectionManager
    let pubsub: PubSubService

    beforeEach(async () => {
      const options = applyDefaults({
        connection: { host: 'h' },
        namespace: 'ps',
        keyEscaping: mode
      })
      connection = new ConnectionManager(options)
      await connection.onModuleInit()
      pubsub = new PubSubService(options, connection, new KeyBuilder(options))
    })

    afterEach(async () => {
      await pubsub.onApplicationShutdown()
      await connection.onApplicationShutdown()
    })

    // Rule: a channel with a lone high or low surrogate is refused by publish and subscribe.
    it.each(['events\uD800', 'events\uDC00'])(
      'publish and subscribe refuse the channel %j',
      async (channel) => {
        const publishSpy = jest.spyOn(connection.getClient(), 'publish')

        await expect(detailsOf(() => pubsub.publish(channel, 'm'))).resolves.toEqual({
          reason: 'ill_formed_key'
        })
        await expect(detailsOf(() => pubsub.subscribe(channel, () => undefined))).resolves.toEqual({
          reason: 'ill_formed_key'
        })
        expect(publishSpy).not.toHaveBeenCalled()
      }
    )

    // Rule: the same refusal covers a channel pattern.
    it('psubscribe refuses an ill-formed pattern', async () => {
      await expect(
        detailsOf(() => pubsub.psubscribe('ev\uD800*', () => undefined))
      ).resolves.toEqual({
        reason: 'ill_formed_key'
      })
    })

    // Rule: a well-formed U+FFFD channel keeps working.
    it('delivers on a channel holding a well-formed U+FFFD', async () => {
      const received: string[] = []
      await pubsub.subscribe<string>('events�', (message) => {
        received.push(message)
      })

      await pubsub.publish('events�', 'hello')
      for (let i = 0; i < 4; i += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve))
      }

      expect(received).toEqual(['hello'])
    })
  }
)

/**
 * Regression tests for a serializer result that is not a string.
 *
 * Layer: server. `JSON.stringify` of an object whose `toJSON` returns `undefined` is `undefined`, not a
 * string, and a custom serializer written in JavaScript can return anything. The driver turns an
 * `undefined` or `null` argument into an empty value and writes a `Buffer` as bytes, so before the
 * guard such a write succeeded and left a value no `deserialize` could read back. Every write path
 * that serializes must now reject with `SERIALIZATION_FAILED` before a command is sent.
 */
import { applyDefaults } from '../config/default-options'
import { ConnectionManager } from '../connection/connection.manager'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { KeyBuilder } from '../utils/key-builder'
import { CacheService } from './cache.service'
import { PubSubService } from './pubsub.service'

import type { ISerializer } from '../interfaces/serializer.interface'

jest.mock('ioredis', () => {
  const Mock = require('ioredis-mock')
  return require('../../test-helpers/ioredis-module').ioredisModule(Mock, class FakeCluster {})
})

/** What a value must make the write reject with. */
const NOT_A_STRING = { error: 'the serializer could not encode the value' }

/** A serializer whose `serialize` returns `result` as it is, cast past the declared `string`. */
const returning = (result: unknown): ISerializer => ({
  serialize: (): string => result as string,
  deserialize: <T>(raw: string): T => JSON.parse(raw) as T
})

/** Runs `call` and returns the rejection, failing the test when it resolved. */
const rejectionOf = async (call: () => Promise<unknown>): Promise<CacheException> => {
  try {
    await call()
  } catch (error) {
    return error as CacheException
  }
  throw new Error('expected the call to reject')
}

/** A value whose JSON form is the JS value `undefined`, as `JSON.stringify` returns it. */
const toJsonUndefined = { toJSON: (): undefined => undefined }

describe('a serializer result that is not a string', () => {
  const build = async (
    serializer?: ISerializer
  ): Promise<{ connection: ConnectionManager; cache: CacheService; pubsub: PubSubService }> => {
    const options = applyDefaults({
      connection: { host: 'h' },
      namespace: 'test',
      ...(serializer ? { serializer } : {})
    })
    const connection = new ConnectionManager(options)
    await connection.onModuleInit()
    await connection.getClient().flushall()
    const keyBuilder = new KeyBuilder(options)
    return {
      connection,
      cache: new CacheService(options, connection, keyBuilder),
      pubsub: new PubSubService(options, connection, keyBuilder)
    }
  }

  describe.each([
    ['the default serializer and a toJSON that returns undefined', undefined, toJsonUndefined],
    ['a custom serializer that returns undefined', returning(undefined), { a: 1 }],
    ['a custom serializer that returns null', returning(null), { a: 1 }],
    ['a custom serializer that returns a Buffer', returning(Buffer.from('{"a":1}')), { a: 1 }],
    ['a custom serializer that returns a number', returning(42), { a: 1 }]
  ] as const)('%s', (_label, serializer, value) => {
    let connection: ConnectionManager
    let cache: CacheService
    let pubsub: PubSubService

    beforeEach(async () => {
      ;({ connection, cache, pubsub } = await build(serializer))
    })

    afterEach(async () => {
      await pubsub.onApplicationShutdown()
      await connection.onApplicationShutdown()
    })

    /** Nothing was written under any key, whichever write ran. */
    const expectNothingWritten = async (): Promise<void> => {
      expect(await connection.getClient().dbsize()).toBe(0)
    }

    // The invariant: a write whose value cannot be encoded as a string rejects with the coded error
    // and no key appears. The same rejection holds on every path that serializes.
    it('set rejects with SERIALIZATION_FAILED and writes nothing', async () => {
      const caught = await rejectionOf(() => cache.set('users', 'u1', value, 60))

      expect(caught).toBeInstanceOf(CacheException)
      expect(caught.code).toBe(CACHE_ERROR_CODES.SERIALIZATION_FAILED)
      expect(caught.details).toEqual(NOT_A_STRING)
      await expectNothingWritten()
    })

    it('setNx rejects with SERIALIZATION_FAILED and writes nothing', async () => {
      const caught = await rejectionOf(() => cache.setNx('users', 'u1', value, 60))

      expect(caught.code).toBe(CACHE_ERROR_CODES.SERIALIZATION_FAILED)
      await expectNothingWritten()
    })

    it('mset rejects with SERIALIZATION_FAILED and writes none of the pairs', async () => {
      const caught = await rejectionOf(() => cache.mset('users', [['u1', value]]))

      expect(caught.code).toBe(CACHE_ERROR_CODES.SERIALIZATION_FAILED)
      await expectNothingWritten()
    })

    it('hset rejects with SERIALIZATION_FAILED and writes nothing', async () => {
      const caught = await rejectionOf(() => cache.hset('users', 'u1', 'f', value))

      expect(caught.code).toBe(CACHE_ERROR_CODES.SERIALIZATION_FAILED)
      await expectNothingWritten()
    })

    it('publish rejects with SERIALIZATION_FAILED and sends no message', async () => {
      const publishSpy = jest.spyOn(connection.getClient(), 'publish')

      const caught = await rejectionOf(() => pubsub.publish('events', value))

      expect(caught.code).toBe(CACHE_ERROR_CODES.SERIALIZATION_FAILED)
      expect(publishSpy).not.toHaveBeenCalled()
    })
  })
})

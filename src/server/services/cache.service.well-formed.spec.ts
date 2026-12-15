/**
 * Unit tests for the well-formed UTF-16 rule across the callers of {@link CacheService}.
 *
 * Layer: server. Every operation that composes a key from a caller's id refuses an unpaired
 * surrogate with `INVALID_KEY` before it sends a command, so the three ids that would reach one
 * Redis key (`u\uD800`, `u�`, `u\uDC00`) cannot read or overwrite each other's entry. The
 * families are the single-key operations, the multi-key operations, the collection operations,
 * `scan`/`keys` prefixes and the keys of `eval`, each in both escaping modes.
 */
import { applyDefaults } from '../config/default-options'
import { ConnectionManager } from '../connection/connection.manager'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { KeyBuilder } from '../utils/key-builder'
import { CacheService } from './cache.service'

import type { ScriptManagerService } from './script-manager.service'

// Swap the real ioredis for the in-memory mock so no socket is opened.
jest.mock('ioredis', () => {
  const Mock = require('ioredis-mock')
  return require('../../test-helpers/ioredis-module').ioredisModule(Mock, class FakeCluster {})
})

const LONE_HIGH = 'u\uD800'
const LONE_LOW = 'u\uDC00'

/** The reason a rejected call carried, failing the test when it resolved. */
const reasonOf = async (call: () => Promise<unknown>): Promise<unknown> => {
  try {
    await call()
  } catch (error) {
    expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.INVALID_KEY)
    return (error as CacheException).details
  }
  throw new Error('expected the call to reject')
}

describe.each(['legacy', 'strict'] as const)('CacheService well-formed ids under %s', (mode) => {
  let connection: ConnectionManager
  let cache: CacheService
  const scriptEval = jest.fn().mockResolvedValue(1)

  beforeEach(async () => {
    const options = applyDefaults({
      connection: { host: 'h' },
      namespace: 'test',
      keyEscaping: mode
    })
    connection = new ConnectionManager(options)
    await connection.onModuleInit()
    await connection.getClient().flushall()
    scriptEval.mockClear()
    cache = new CacheService(options, connection, new KeyBuilder(options), undefined, {
      eval: scriptEval
    } as Pick<ScriptManagerService, 'eval'> as ScriptManagerService)
  })

  afterEach(async () => {
    await connection.onApplicationShutdown()
  })

  describe('single-key operations', () => {
    const calls: ReadonlyArray<[string, (id: string) => Promise<unknown>]> = [
      ['get', (id): Promise<unknown> => cache.get('users', id)],
      ['getRaw', (id): Promise<unknown> => cache.getRaw('users', id)],
      ['set', (id): Promise<unknown> => cache.set('users', id, 'v')],
      ['setRaw', (id): Promise<unknown> => cache.setRaw('users', id, 'v')],
      ['setNx', (id): Promise<unknown> => cache.setNx('users', id, 'v')],
      ['del', (id): Promise<unknown> => cache.del('users', id)],
      ['exists', (id): Promise<unknown> => cache.exists('users', id)],
      ['incr', (id): Promise<unknown> => cache.incr('users', id)],
      ['decr', (id): Promise<unknown> => cache.decr('users', id)],
      ['expire', (id): Promise<unknown> => cache.expire('users', id, 10)],
      ['ttl', (id): Promise<unknown> => cache.ttl('users', id)],
      ['persist', (id): Promise<unknown> => cache.persist('users', id)]
    ]

    // Rule: a lone high and a lone low surrogate are refused by every operation.
    it.each(calls)('%s refuses a lone high and a lone low surrogate', async (_name, call) => {
      await expect(reasonOf(() => call(LONE_HIGH))).resolves.toEqual({ reason: 'ill_formed_id' })
      await expect(reasonOf(() => call(LONE_LOW))).resolves.toEqual({ reason: 'ill_formed_id' })
    })

    // Rule: a well-formed U+FFFD is accepted and keeps its own entry, apart from a refused id.
    it('keeps a well-formed U+FFFD id usable', async () => {
      await cache.set('users', 'u�', 'real')
      await expect(reasonOf(() => cache.set('users', LONE_HIGH, 'forged'))).resolves.toBeDefined()

      await expect(cache.get('users', 'u�')).resolves.toBe('real')
    })
  })

  describe('multi-key operations', () => {
    // Rule: one ill-formed id refuses the whole call, and nothing is written.
    it('mget, mset and delMany refuse a batch holding one ill-formed id', async () => {
      await expect(reasonOf(() => cache.mget('users', ['a', LONE_HIGH]))).resolves.toEqual({
        reason: 'ill_formed_id'
      })
      await expect(
        reasonOf(() =>
          cache.mset('users', [
            ['a', '1'],
            [LONE_LOW, '2']
          ])
        )
      ).resolves.toEqual({ reason: 'ill_formed_id' })
      await expect(reasonOf(() => cache.delMany('users', ['a', LONE_HIGH]))).resolves.toEqual({
        reason: 'ill_formed_id'
      })
      await expect(cache.get('users', 'a')).resolves.toBeNull()
    })
  })

  describe('hash and set operations', () => {
    const calls: ReadonlyArray<[string, (id: string) => Promise<unknown>]> = [
      ['hget', (id): Promise<unknown> => cache.hget('users', id, 'f')],
      ['hset', (id): Promise<unknown> => cache.hset('users', id, 'f', 'v')],
      ['hgetall', (id): Promise<unknown> => cache.hgetall('users', id)],
      ['hdel', (id): Promise<unknown> => cache.hdel('users', id, 'f')],
      ['sadd', (id): Promise<unknown> => cache.sadd('users', id, 'm')],
      ['srem', (id): Promise<unknown> => cache.srem('users', id, 'm')],
      ['smembers', (id): Promise<unknown> => cache.smembers('users', id)],
      ['sismember', (id): Promise<unknown> => cache.sismember('users', id, 'm')],
      ['scard', (id): Promise<unknown> => cache.scard('users', id)]
    ]

    it.each(calls)('%s refuses an ill-formed id', async (_name, call) => {
      await expect(reasonOf(() => call(LONE_HIGH))).resolves.toEqual({ reason: 'ill_formed_id' })
    })
  })

  describe('prefix operations', () => {
    // Rule: the prefix of a key or a pattern is refused the same way.
    it('refuses an ill-formed prefix on a key and on keys()', async () => {
      await expect(reasonOf(() => cache.get(LONE_HIGH, 'id'))).resolves.toEqual({
        reason: 'ill_formed_prefix'
      })
      await expect(reasonOf(() => cache.keys(LONE_LOW, '*'))).resolves.toEqual({
        reason: 'ill_formed_prefix'
      })
    })

    // Rule: a pattern is refused too, and the stored keys that U+FFFD names are left untouched.
    it('refuses an ill-formed pattern on keys() and scan() and touches nothing', async () => {
      await cache.set('users', 'u\uFFFD1', 'v')

      await expect(reasonOf(() => cache.keys('users', `u${LONE_HIGH}*`))).resolves.toEqual({
        reason: 'ill_formed_pattern'
      })
      await expect(
        reasonOf(() =>
          (async (): Promise<void> => {
            for await (const key of cache.scan('users', `u${LONE_LOW}*`)) {
              void key
            }
          })()
        )
      ).resolves.toEqual({
        reason: 'ill_formed_pattern'
      })
      await expect(cache.keys('users', 'u\uFFFD*')).resolves.toHaveLength(1)
    })
  })

  describe('eval', () => {
    // Rule: the keys handed to a script are namespaced through the same refusal, and a refused key
    // never reaches the script registry.
    it('refuses an ill-formed script key and runs no script', async () => {
      await expect(reasonOf(() => cache.eval('s', ['ok', LONE_HIGH], []))).resolves.toEqual({
        reason: 'ill_formed_key'
      })
      expect(scriptEval).not.toHaveBeenCalled()
    })

    // Rule: a well-formed key, a U+FFFD included, reaches the script namespaced as before.
    it('passes a well-formed key through, namespaced', async () => {
      await cache.eval('s', ['k\uFFFD'], [])

      expect(scriptEval).toHaveBeenCalledWith('s', ['test:k\uFFFD'], [])
    })
  })
})

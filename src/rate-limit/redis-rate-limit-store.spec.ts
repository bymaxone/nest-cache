/**
 * Unit tests for the Redis rate-limit store against a recording script manager: which script runs
 * with which keys and arguments, how each reply maps to the port's result, and which refusals leave
 * before anything is sent. The scripts themselves run only against a real Redis (e2e).
 *
 * Layer: rate-limit.
 */
import { Redis } from 'ioredis'

import { applyDefaults } from '../server/config/default-options'
import { ConnectionManager } from '../server/connection/connection.manager'
import { CACHE_ERROR_CODES } from '../server/errors/cache-error-codes'
import { CacheException } from '../server/errors/cache.exception'
import { CacheService } from '../server/services/cache.service'
import { ScriptManagerService } from '../server/services/script-manager.service'
import { KeyBuilder } from '../server/utils/key-builder'
import { RATE_LIMIT_KEY_PREFIX, RATE_LIMIT_SCOPE_ID, rateLimitScope } from './rate-limit-scope'
import {
  RATE_LIMIT_CLEAR_LUA,
  RATE_LIMIT_CLEAR_SCRIPT,
  RATE_LIMIT_HIT_LUA,
  RATE_LIMIT_HIT_SCRIPT
} from './rate-limit-scripts'
import { RedisRateLimitStore } from './redis-rate-limit-store'

import type { BymaxCacheModuleOptions } from '../server/interfaces/cache-module-options.interface'

const DIGEST = 'a'.repeat(64)
const MARK = 'QZVKXMARK'

/** A script manager that records its calls and answers what the test queued. */
function fakeScripts(...replies: unknown[]): {
  cache: Pick<CacheService, 'eval'>
  scripts: Pick<ScriptManagerService, 'register'>
  register: jest.Mock
  evaluate: jest.Mock
} {
  const register = jest.fn()
  const evaluate = jest.fn()
  for (const reply of replies) evaluate.mockResolvedValueOnce(reply)
  return {
    cache: { eval: evaluate },
    scripts: { register },
    register,
    evaluate
  }
}

/** A store over the given module options (default namespace `app`, separator `:`). */
function build(
  options: Partial<BymaxCacheModuleOptions>,
  ...replies: unknown[]
): ReturnType<typeof fakeScripts> & { store: RedisRateLimitStore; keys: KeyBuilder } {
  const fake = fakeScripts(...replies)
  const keys = new KeyBuilder(applyDefaults({ connection: { host: 'h' }, ...options }))
  return { ...fake, keys, store: new RedisRateLimitStore(fake.cache, fake.scripts, keys) }
}

/** The store over the real services and a mocked client, as `BymaxCacheModule` wires them. */
function realStack(options: Partial<BymaxCacheModuleOptions>): {
  store: RedisRateLimitStore
  evalsha: jest.SpyInstance
  onOperation: jest.Mock
} {
  const onOperation = jest.fn()
  const resolved = applyDefaults({
    connection: { host: 'h' },
    ...options,
    events: { onOperation }
  })
  const connection = new ConnectionManager(resolved, resolved.events)
  // A real client that never connects: only the two commands the scripts use are replaced.
  const client = new Redis({ lazyConnect: true })
  jest.spyOn(client, 'script').mockResolvedValue('sha')
  const evalsha = jest.spyOn(client, 'evalsha').mockResolvedValue([1, 1_000, 0, 0])
  jest.spyOn(connection, 'getClient').mockReturnValue(client)
  const keys = new KeyBuilder(resolved)
  const manager = new ScriptManagerService(resolved, connection)
  const cache = new CacheService(resolved, connection, keys, undefined, manager)
  return { store: new RedisRateLimitStore(cache, manager, keys), evalsha, onOperation }
}

/** The error a promise rejects with. */
async function rejection(run: Promise<unknown>): Promise<CacheException> {
  try {
    await run
  } catch (error) {
    expect(error).toBeInstanceOf(CacheException)
    return error as CacheException
  }
  throw new Error('expected a rejection')
}

describe('RedisRateLimitStore', () => {
  it('is an external store and registers its two scripts once, as constants', () => {
    const { store, register } = build({})

    expect(store.kind).toBe('external')
    expect(register.mock.calls).toEqual([
      [RATE_LIMIT_HIT_SCRIPT, RATE_LIMIT_HIT_LUA],
      [RATE_LIMIT_CLEAR_SCRIPT, RATE_LIMIT_CLEAR_LUA]
    ])
    expect(RATE_LIMIT_HIT_SCRIPT).toBe('bymax-rate-limit-hit')
    expect(RATE_LIMIT_CLEAR_SCRIPT).toBe('bymax-rate-limit-clear')
  })

  describe('keys', () => {
    // Redis Cluster hashes the text between the first braces, so both keys must carry the digest in one pair.
    it('sends both keys with the digest in one hash tag, under the namespace', async () => {
      const { store, evaluate } = build({}, [1, 60_000, 0, 0])

      await store.hit(DIGEST, 60_000, 5, 1_000)

      expect(evaluate).toHaveBeenCalledWith(
        RATE_LIMIT_HIT_SCRIPT,
        [`rl:{${DIGEST}}:h`, `rl:{${DIGEST}}:b`],
        [60_000, 1_000, 5],
        'rateLimitHit'
      )
    })

    it.each<[string, Partial<BymaxCacheModuleOptions>, string]>([
      ['the default namespace', {}, 'app:'],
      ['a custom namespace', { namespace: 'tenant-x' }, 'tenant-x:'],
      ['a custom separator', { keySeparator: '|' }, 'app|'],
      ['strict escaping', { keyEscaping: 'strict' }, 'app:']
    ])('puts the digest in one hash tag under the namespace with %s', async (_n, options, head) => {
      const { store, evalsha } = realStack(options)

      await store.hit(DIGEST, 1, 1, 0)

      const sent = (evalsha.mock.calls[0] as unknown[]).slice(2, 4) as string[]
      expect(sent).toHaveLength(2)
      expect(sent[0]).toMatch(/:h$/)
      expect(sent[1]).toMatch(/:b$/)
      for (const key of sent) {
        expect(key.startsWith(head)).toBe(true)
        expect(key.match(/[{}]/g)).toHaveLength(2)
        expect(key).toContain(`{${DIGEST}}`)
      }
    })

    it.each(['{', '}', 'a{b', 'a}b'])('refuses a namespace of %p', (namespace) => {
      const fake = fakeScripts()
      const keys = new KeyBuilder(applyDefaults({ connection: { host: 'h' }, namespace }))

      const refusal = (): RedisRateLimitStore =>
        new RedisRateLimitStore(fake.cache, fake.scripts, keys)

      expect(refusal).toThrow(CacheException)
      try {
        refusal()
      } catch (error) {
        expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
        expect((error as CacheException).details).toEqual({
          option: 'namespace',
          reason: expect.stringMatching(/\S/)
        })
      }
      expect(fake.register).not.toHaveBeenCalled()
    })
  })

  describe('hit', () => {
    it.each([
      [
        'a block',
        [3, 1_200, 1, 4_000],
        { hits: 3, resetMs: 1_200, isBlocked: true, blockResetMs: 4_000 }
      ],
      [
        'no block',
        [1, 60_000, 0, 0],
        { hits: 1, resetMs: 60_000, isBlocked: false, blockResetMs: 0 }
      ]
    ])('maps the reply of %s', async (_name, reply, expected) => {
      const { store } = build({}, reply)

      await expect(store.hit(DIGEST, 60_000, 5, 1_000)).resolves.toEqual(expected)
    })

    it.each([
      ['not an array', 'ok'],
      ['too short', [1, 2, 0]],
      ['too long', [1, 2, 0, 0, 0]],
      ['a string member', [1, '2', 0, 0]],
      ['a negative member', [1, -1, 0, 0]],
      ['a fractional member', [1.5, 1, 0, 0]],
      ['a member that is not finite', [1, Infinity, 0, 0]],
      ['a blocked flag that is not 0 or 1', [1, 1, 2, 0]],
      ['null', null]
    ])('rejects a reply that is %s', async (_name, reply) => {
      const { store } = build({}, reply)

      const error = await rejection(store.hit(DIGEST, 60_000, 5, 1_000))

      expect(error.code).toBe(CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED)
      expect(error.details).toEqual({ reason: 'reply_invalid' })
    })

    it.each([
      ['key', ['A'.repeat(64), 60_000, 5, 0]],
      ['key', [`x${'a'.repeat(64)}`, 60_000, 5, 0]],
      ['key', ['a'.repeat(63), 60_000, 5, 0]],
      ['key', [`${'a'.repeat(63)}}`, 60_000, 5, 0]],
      ['key', [`${'a'.repeat(63)}{`, 60_000, 5, 0]],
      ['key', [`${'a'.repeat(63)}*`, 60_000, 5, 0]],
      ['key', [`${'a'.repeat(63)}:`, 60_000, 5, 0]],
      ['key', [`${'a'.repeat(64)}\n`, 60_000, 5, 0]],
      ['key', [undefined, 60_000, 5, 0]],
      ['windowMs', [DIGEST, 0, 5, 0]],
      ['windowMs', [DIGEST, 2_147_483_648, 5, 0]],
      ['windowMs', [DIGEST, 1.5, 5, 0]],
      ['windowMs', [DIGEST, Number.NaN, 5, 0]],
      ['limit', [DIGEST, 1_000, 0, 0]],
      ['limit', [DIGEST, 1_000, 2_147_483_648, 0]],
      ['limit', [DIGEST, 1_000, 1.5, 0]],
      ['blockMs', [DIGEST, 1_000, 5, -1]],
      ['blockMs', [DIGEST, 1_000, 5, 2_147_483_648]],
      ['blockMs', [DIGEST, 1_000, 5, 0.5]]
    ])('refuses %s before any command: %j', async (option, args) => {
      const { store, evaluate } = build({})

      const error = await rejection(
        (store.hit as (...a: unknown[]) => Promise<unknown>)(...(args as unknown[]))
      )

      expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
      expect(error.details).toEqual({ option, reason: expect.stringMatching(/\S/) })
      expect(evaluate).not.toHaveBeenCalled()
    })

    it('accepts the bounds of every range', async () => {
      const { store, evaluate } = build({}, [1, 1, 0, 0], [1, 1, 0, 0])

      await store.hit(DIGEST, 1, 1, 0)
      await store.hit(DIGEST, 2_147_483_647, 2_147_483_647, 2_147_483_647)

      expect(evaluate).toHaveBeenCalledTimes(2)
    })
  })

  describe('clear', () => {
    it.each([
      [1, true],
      [2, true],
      [0, false]
    ])('maps %p removed keys to %p', async (reply, expected) => {
      const { store, evaluate } = build({}, reply)

      await expect(store.clear(DIGEST)).resolves.toBe(expected)
      expect(evaluate).toHaveBeenCalledWith(
        RATE_LIMIT_CLEAR_SCRIPT,
        [`rl:{${DIGEST}}:h`, `rl:{${DIGEST}}:b`],
        [],
        'rateLimitClear'
      )
    })

    it.each([['1'], [-1], [null], [[1]]])('rejects the reply %j', async (reply) => {
      const { store } = build({}, reply)

      const error = await rejection(store.clear(DIGEST))

      expect(error.code).toBe(CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED)
      expect(error.details).toEqual({ reason: 'reply_invalid' })
    })

    it('refuses a key that is not a digest before any command', async () => {
      const { store, evaluate } = build({})

      const error = await rejection(store.clear('not-a-digest'))

      expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
      expect(evaluate).not.toHaveBeenCalled()
    })
  })

  describe('failures', () => {
    it.each([
      CACHE_ERROR_CODES.CONNECTION_LOST,
      CACHE_ERROR_CODES.COMMAND_TIMEOUT,
      CACHE_ERROR_CODES.SCRIPT_REGISTRY_MISSING
    ])('lets %s through with no synthetic answer', async (code) => {
      const fake = fakeScripts()
      fake.evaluate.mockRejectedValueOnce(new CacheException(code))
      const store = new RedisRateLimitStore(
        fake.cache,
        fake.scripts,
        new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
      )

      const error = await rejection(store.hit(DIGEST, 1_000, 1, 0))

      expect(error.code).toBe(code)
      expect(fake.evaluate).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['keeps the details of', { reason: 'x' }],
      ['has no details on', undefined]
    ])('replaces the cause and %s a library error that carries one', async (_n, details) => {
      const fake = fakeScripts()
      fake.evaluate.mockRejectedValueOnce(
        new CacheException(
          CACHE_ERROR_CODES.COMMAND_TIMEOUT,
          details,
          undefined,
          new Error(`OOM ${MARK}`)
        )
      )
      const store = new RedisRateLimitStore(
        fake.cache,
        fake.scripts,
        new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
      )

      const error = await rejection(store.hit(DIGEST, 1_000, 1, 0))

      expect(error.code).toBe(CACHE_ERROR_CODES.COMMAND_TIMEOUT)
      expect(error.details).toEqual(details ?? null)
      expect((error.cause as Error).message).toBe('OOM')
    })

    it('reduces a cause that is not an error to driver error', async () => {
      const fake = fakeScripts()
      fake.evaluate.mockRejectedValueOnce(
        new CacheException(CACHE_ERROR_CODES.COMMAND_TIMEOUT, undefined, undefined, `OOM ${MARK}`)
      )
      const store = new RedisRateLimitStore(
        fake.cache,
        fake.scripts,
        new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
      )

      const error = await rejection(store.hit(DIGEST, 1_000, 1, 0))

      expect((error.cause as Error).message).toBe('driver error')
    })

    it('reduces a server error to its reply code, never its text', async () => {
      const fake = fakeScripts()
      fake.evaluate.mockRejectedValueOnce(new Error(`ERR user_script ${MARK} failed`))
      const store = new RedisRateLimitStore(
        fake.cache,
        fake.scripts,
        new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
      )

      const error = await rejection(store.clear(DIGEST))

      expect(error.code).toBe(CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED)
      expect((error.cause as Error).message).toBe('ERR')
      expect(JSON.stringify(error.details ?? {})).not.toContain(MARK)
    })

    it('names a driver error without a reply code as such', async () => {
      const fake = fakeScripts()
      fake.evaluate.mockRejectedValueOnce(new Error('socket hang up'))
      const store = new RedisRateLimitStore(
        fake.cache,
        fake.scripts,
        new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
      )

      const error = await rejection(store.hit(DIGEST, 1_000, 1, 0))

      expect((error.cause as Error).message).toBe('driver error')
    })

    it('reads a reply code only at the start of the message', async () => {
      const fake = fakeScripts()
      fake.evaluate.mockRejectedValueOnce(new Error('socket ABORT happened'))
      const store = new RedisRateLimitStore(
        fake.cache,
        fake.scripts,
        new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
      )

      const error = await rejection(store.hit(DIGEST, 1_000, 1, 0))

      expect((error.cause as Error).message).toBe('driver error')
    })

    it('rewrites the cause of a library error that carries one', async () => {
      const fake = fakeScripts()
      fake.evaluate.mockRejectedValueOnce(
        new CacheException(
          CACHE_ERROR_CODES.COMMAND_TIMEOUT,
          undefined,
          undefined,
          new Error(`LOADING ${MARK}`)
        )
      )
      const store = new RedisRateLimitStore(
        fake.cache,
        fake.scripts,
        new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
      )

      const error = await rejection(store.hit(DIGEST, 1_000, 1, 0))

      expect(error.code).toBe(CACHE_ERROR_CODES.COMMAND_TIMEOUT)
      expect((error.cause as Error).message).toBe('LOADING')
    })
  })

  // Each call reports its own name, never 'eval', so a host can tell a hit from a clear and from any other script.
  it('reports a hit as rateLimitHit and a clear as rateLimitClear', async () => {
    const { store, evalsha, onOperation } = realStack({})
    evalsha.mockResolvedValueOnce([1, 1_000, 0, 0]).mockResolvedValueOnce(1)

    await store.hit(DIGEST, 1_000, 5, 0)
    await store.clear(DIGEST)

    expect(onOperation).toHaveBeenCalledTimes(2)
    expect(onOperation).toHaveBeenNthCalledWith(1, 'rateLimitHit', 'ok')
    expect(onOperation).toHaveBeenNthCalledWith(2, 'rateLimitClear', 'ok')
  })
})

describe('rateLimitScope', () => {
  it('matches the key layout under the namespace, and is readable', () => {
    const keys = new KeyBuilder(applyDefaults({ connection: { host: 'h' }, namespace: 'tenant-x' }))

    expect(rateLimitScope(keys)).toEqual({
      id: 'rate-limit',
      label: 'Rate limit counters',
      pattern: `tenant-x:${RATE_LIMIT_KEY_PREFIX}:*`,
      isReadable: true,
      origin:
        'Request counters and block markers written by the rate limiter. Keys are digests; values are counts.'
    })
    expect(RATE_LIMIT_SCOPE_ID).toBe('rate-limit')
    expect(RATE_LIMIT_KEY_PREFIX).toBe('rl')
  })

  it('has a pattern that matches both keys a store writes', async () => {
    const keys = new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
    const { store, evalsha } = realStack({})
    await store.hit(DIGEST, 1, 1, 0)
    const sent = (evalsha.mock.calls[0] as unknown[]).slice(2, 4) as string[]
    const pattern = rateLimitScope(keys).pattern

    expect(pattern.endsWith('*')).toBe(true)
    for (const key of sent) expect(key.startsWith(pattern.slice(0, -1))).toBe(true)
  })
})

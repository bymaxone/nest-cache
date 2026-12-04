/**
 * Unit tests for the Redis idempotency store against a recording script manager: which script runs
 * with which key and arguments, how each reply maps to the port's result, and which refusals leave
 * before anything is sent. The scripts themselves run only against a real Redis (e2e).
 *
 * Layer: idempotency.
 */
import { inspect } from 'node:util'

import { applyDefaults } from '../server/config/default-options'
import { CACHE_ERROR_CODES } from '../server/errors/cache-error-codes'
import { CacheException } from '../server/errors/cache.exception'
import { KeyBuilder } from '../server/utils/key-builder'
import { BEGIN_SCRIPT, COMPLETE_SCRIPT, RELEASE_SCRIPT } from './idempotency-scripts'
import { RedisIdempotencyStore } from './redis-idempotency-store'

import type { ScriptManagerService } from '../server/services/script-manager.service'

/**
 * The marker a rendering must not carry. A rendering holds the error's stack, and the stack holds the
 * checkout path, so the marker is a string no path is likely to hold: a common word such as 'SECRET' fails
 * the check whenever the checkout path contains it.
 * It is in capitals: a case below feeds a message that opens with an argument built from it, and only a
 * capitalised run followed by '-' reaches the reply-code lookahead that case guards.
 */
const MARK = 'QZVKXMARK'

/** A script manager that records its calls and answers what the test queued. */
function fakeScripts(...replies: unknown[]): {
  scripts: ScriptManagerService
  register: jest.Mock
  evaluate: jest.Mock
} {
  const register = jest.fn()
  const evaluate = jest.fn()
  for (const reply of replies) evaluate.mockResolvedValueOnce(reply)
  return {
    scripts: { register, eval: evaluate } as unknown as ScriptManagerService,
    register,
    evaluate
  }
}

/** The details of the refusal a promise rejects with. */
async function detailsOf(run: Promise<unknown>): Promise<unknown> {
  try {
    await run
  } catch (error) {
    return (error as CacheException).details
  }
  throw new Error('expected a rejection')
}

/** A store on the default namespace (`app`). */
function build(...replies: unknown[]): ReturnType<typeof fakeScripts> & {
  store: RedisIdempotencyStore
} {
  const fake = fakeScripts(...replies)
  const keys = new KeyBuilder(applyDefaults({ connection: { host: 'h' } }))
  return { ...fake, store: new RedisIdempotencyStore(fake.scripts, keys) }
}

/** The code of the refusal a promise rejects with. */
async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (error) {
    expect(error).toBeInstanceOf(CacheException)
    return (error as CacheException).code
  }
  throw new Error('expected a rejection')
}

// The texts are literals so that a changed name or body is seen here. What each body does runs
// only against a real Redis (test/e2e/idempotency.e2e-spec.ts).
const REGISTERED_SCRIPTS = [
  [
    'bymax-idempotency-begin',
    `
local kind = redis.call('TYPE', KEYS[1])['ok']
if kind == 'none' then
  redis.call('HSET', KEYS[1], 's', 'p', 'f', ARGV[1], 't', ARGV[2])
  redis.call('EXPIRE', KEYS[1], ARGV[3])
  return {'c'}
end
if kind ~= 'hash' then return {'x'} end
local f = redis.call('HMGET', KEYS[1], 's', 'f', 't', 'st', 'h', 'b')
local known = 0
for i = 1, 6 do
  if f[i] then known = known + 1 end
end
if redis.call('HLEN', KEYS[1]) ~= known then return {'x'} end
return {'h', redis.call('PTTL', KEYS[1]), f[1] or false, f[2] or false, f[3] or false, f[4] or false, f[5] or false, f[6] or false}
`
  ],
  [
    'bymax-idempotency-complete',
    `
local kind = redis.call('TYPE', KEYS[1])['ok']
if kind == 'none' then return 0 end
if kind ~= 'hash' then return -1 end
local held = redis.call('HMGET', KEYS[1], 's', 't')
if held[1] ~= 'p' or held[2] ~= ARGV[1] then return 0 end
redis.call('EXPIRE', KEYS[1], ARGV[4])
redis.call('HSET', KEYS[1], 's', 'c', 'st', ARGV[2], 'h', ARGV[3])
if #ARGV > 4 then redis.call('HSET', KEYS[1], 'b', ARGV[5]) end
redis.call('HDEL', KEYS[1], 't')
return 1
`
  ],
  [
    'bymax-idempotency-release',
    `
local kind = redis.call('TYPE', KEYS[1])['ok']
if kind == 'none' then return 0 end
if kind ~= 'hash' then return -1 end
local held = redis.call('HMGET', KEYS[1], 's', 't')
if held[1] ~= 'p' or held[2] ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1])
return 1
`
  ]
]

describe('RedisIdempotencyStore', () => {
  it('registers its three scripts, each name and body as written', () => {
    // Arrange / Act
    const { register } = build()

    // Assert
    expect(register.mock.calls).toEqual(REGISTERED_SCRIPTS)
  })

  describe('begin', () => {
    it('claims a free key with a fresh token, under the idem prefix, key not hashed again', async () => {
      // Arrange
      const { store, evaluate } = build(['c'])

      // Act
      const result = await store.begin('abc123', 'fp', 30)

      // Assert
      expect(result).toEqual({ claimed: true, token: expect.stringMatching(/^[0-9a-f-]{36}$/) })
      const [name, keys, args] = evaluate.mock.calls[0] as [string, string[], unknown[]]
      expect(name).toBe(BEGIN_SCRIPT)
      expect(keys).toEqual(['app:idem:abc123'])
      expect(args).toEqual(['fp', (result as { token: string }).token, 30])
    })

    it('draws a different token for every claim', async () => {
      // Arrange
      const { store } = build(['c'], ['c'])

      // Act
      const first = await store.begin('k', 'fp', 30)
      const second = await store.begin('k', 'fp', 30)

      // Assert
      expect(first).not.toEqual(second)
    })

    it('reports the held record and never the claim it holds', async () => {
      // Arrange
      const { store } = build(['h', 5000, 'p', 'other', 'secret-token', null, null, null])

      // Act
      const result = await store.begin('k', 'fp', 30)

      // Assert
      expect(result).toEqual({
        claimed: false,
        record: { state: 'in_progress', fingerprint: 'other' }
      })
      expect(JSON.stringify(result)).not.toContain('secret-token')
    })

    it('reports a completed record with its response', async () => {
      // Arrange
      const { store } = build(['h', 5000, 'c', 'fp', null, '200', '{"a":"b"}', '{"ok":true}'])

      // Act / Assert
      expect(await store.begin('k', 'fp', 30)).toEqual({
        claimed: false,
        record: {
          state: 'completed',
          fingerprint: 'fp',
          response: { status: 200, headers: { a: 'b' }, body: '{"ok":true}' }
        }
      })
    })

    it('rejects a key that is not a record as DESERIALIZATION_FAILED, never as a claim', async () => {
      // Arrange
      const { store } = build(['x'])

      // Act / Assert
      expect(await codeOf(store.begin('k', 'fp', 30))).toBe(
        CACHE_ERROR_CODES.DESERIALIZATION_FAILED
      )
    })

    it('rejects a held record with no lifetime', async () => {
      // Arrange
      const { store } = build(['h', -1, 'p', 'fp', 'tok', null, null, null])

      // Act / Assert
      expect(await codeOf(store.begin('k', 'fp', 30))).toBe(
        CACHE_ERROR_CODES.DESERIALIZATION_FAILED
      )
    })

    it.each([[null], [undefined], ['c'], [7], [[]], [['z']]])(
      'rejects the unknown reply %p',
      async (reply) => {
        // Arrange
        const { store } = build(reply)

        // Act / Assert
        expect(await codeOf(store.begin('k', 'fp', 30))).toBe(
          CACHE_ERROR_CODES.DESERIALIZATION_FAILED
        )
      }
    )

    it('refuses a bad lease before anything is sent', async () => {
      // Arrange
      const { store, evaluate } = build()

      // Act / Assert
      expect(await codeOf(store.begin('k', 'fp', 0))).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
      expect(await codeOf(store.begin('k', 'fp', 2 ** 31))).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
      expect(evaluate).not.toHaveBeenCalled()
    })

    it('refuses an empty fingerprint before anything is sent', async () => {
      // Arrange
      const { store, evaluate } = build(['c'])

      // Act / Assert
      expect(await codeOf(store.begin('k', '', 30))).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
      expect(evaluate).not.toHaveBeenCalled()
    })

    it('names the refused option and the reason of a bad reply in the details', async () => {
      // Arrange
      const { store } = build(['x'], null)

      // Act / Assert
      expect(await detailsOf(store.begin('k', 'fp', 0))).toMatchObject({ option: 'leaseSeconds' })
      expect(
        await detailsOf(store.complete('k', 't', { status: 200, headers: {} }, 0))
      ).toMatchObject({ option: 'ttlSeconds' })
      expect(await detailsOf(store.begin('k', 'fp', 30))).toEqual({ reason: 'not_a_record' })
      expect(await detailsOf(store.begin('k', 'fp', 30))).toEqual({ reason: 'reply_invalid' })
    })

    it('refuses an empty key', async () => {
      // Arrange
      const { store, evaluate } = build()

      // Act / Assert
      expect(await codeOf(store.begin('', 'fp', 30))).toBe(CACHE_ERROR_CODES.INVALID_KEY)
      expect(evaluate).not.toHaveBeenCalled()
    })

    it('lets a failure of the script run through unchanged', async () => {
      // Arrange
      const failure = new CacheException(CACHE_ERROR_CODES.CONNECTION_LOST)
      const { store, evaluate } = build()
      evaluate.mockRejectedValueOnce(failure)

      // Act / Assert
      await expect(store.begin('k', 'fp', 30)).rejects.toBe(failure)
    })
  })

  // Error cause hygiene: the cause of a rejection names the reply's code and nothing else.
  describe('a failed script run', () => {
    /** What the driver rejects with, arguments attached. */
    function replyError(message: string): Error {
      return Object.assign(new Error(message), {
        command: {
          name: 'evalsha',
          args: ['sha', '1', 'app:idem:k', `${MARK}-TOKEN`, `${MARK}-BODY`]
        }
      })
    }

    const calls: ReadonlyArray<[string, (store: RedisIdempotencyStore) => Promise<unknown>]> = [
      ['begin', (store): Promise<unknown> => store.begin('k', 'fp', 30)],
      [
        'complete',
        (store): Promise<unknown> => store.complete('k', 'tok', { status: 200, headers: {} }, 60)
      ],
      ['release', (store): Promise<unknown> => store.release('k', 'tok')]
    ]

    it.each(calls)('%s keeps the code and details and reduces the cause', async (_name, call) => {
      // Arrange
      const failure = new CacheException(
        CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED,
        { name: 'script' },
        502,
        replyError("OOM command not allowed when used memory > 'maxmemory'.")
      )
      const { store, evaluate } = build()
      evaluate.mockRejectedValueOnce(failure)

      // Act
      const thrown = (await call(store).catch((error: unknown) => error)) as CacheException

      // Assert
      expect(thrown).toBeInstanceOf(CacheException)
      expect(thrown.code).toBe(CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED)
      expect(thrown.details).toEqual({ name: 'script' })
      expect(thrown.getStatus()).toBe(502)
      expect(thrown.cause).toEqual(new Error('OOM'))
      expect(inspect(thrown, { depth: 10, showHidden: true })).not.toContain(MARK)
    })

    it.each([
      ['a timeout', new Error('Command timed out')],
      ['a message that opens with an argument', replyError(`${MARK}-BODY refused`)],
      ['a value that is not an Error', `${MARK}-BODY`]
    ])('names no part of %s', async (_name, cause) => {
      // Arrange
      const { store, evaluate } = build()
      evaluate.mockRejectedValueOnce(
        new CacheException(CACHE_ERROR_CODES.CONNECTION_LOST, undefined, undefined, cause)
      )

      // Act
      const thrown = (await store.release('k', 'tok').catch((error: unknown) => error)) as Error

      // Assert
      expect(thrown.cause).toEqual(new Error('driver error'))
    })

    it('wraps a rejection that is not a CacheException', async () => {
      // Arrange
      const { store, evaluate } = build()
      evaluate.mockRejectedValueOnce(replyError('READONLY You cannot write against a replica.'))

      // Act
      const thrown = (await store.release('k', 'tok').catch((error: unknown) => error)) as Error

      // Assert
      expect(thrown).toBeInstanceOf(CacheException)
      expect((thrown as CacheException).code).toBe(CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED)
      expect(thrown.cause).toEqual(new Error('READONLY'))
      expect(inspect(thrown, { depth: 10, showHidden: true })).not.toContain(MARK)
    })
  })

  describe('complete', () => {
    it('sends the token, status, headers, ttl and body', async () => {
      // Arrange
      const { store, evaluate } = build(1)

      // Act
      const done = await store.complete(
        'k',
        'tok',
        { status: 201, headers: { a: 'b' }, body: 'text' },
        60
      )

      // Assert
      expect(done).toBe(true)
      expect(evaluate).toHaveBeenCalledWith(
        COMPLETE_SCRIPT,
        ['app:idem:k'],
        ['tok', 201, '{"a":"b"}', 60, 'text']
      )
    })

    it('sends no body argument when the response has none, and sends an empty one as it is', async () => {
      // Arrange
      const { store, evaluate } = build(1, 1)

      // Act
      await store.complete('k', 'tok', { status: 204, headers: {} }, 60)
      await store.complete('k', 'tok', { status: 200, headers: {}, body: '' }, 60)

      // Assert
      expect(evaluate.mock.calls[0]?.[2]).toEqual(['tok', 204, '{}', 60])
      expect(evaluate.mock.calls[1]?.[2]).toEqual(['tok', 200, '{}', 60, ''])
    })

    it("answers false when the claim is no longer the caller's", async () => {
      // Arrange
      const { store } = build(0)

      // Act / Assert
      expect(await store.complete('k', 'tok', { status: 200, headers: {} }, 60)).toBe(false)
    })

    it.each([[-1], [2], [null], ['1'], [true]])('rejects the reply %p', async (reply) => {
      // Arrange
      const { store } = build(reply)

      // Act / Assert
      expect(await codeOf(store.complete('k', 't', { status: 200, headers: {} }, 60))).toBe(
        CACHE_ERROR_CODES.DESERIALIZATION_FAILED
      )
    })

    it('refuses a bad ttl and an oversized header map before anything is sent', async () => {
      // Arrange
      const { store, evaluate } = build()
      const big = { k: 'a'.repeat(70_000) }

      // Act / Assert
      expect(await codeOf(store.complete('k', 't', { status: 200, headers: {} }, 1.5))).toBe(
        CACHE_ERROR_CODES.INVALID_OPTIONS
      )
      expect(await codeOf(store.complete('k', 't', { status: 200, headers: big }, 60))).toBe(
        CACHE_ERROR_CODES.INVALID_OPTIONS
      )
      expect(evaluate).not.toHaveBeenCalled()
    })

    it.each([
      ['a status over 599', { status: 600, headers: {} }],
      ['a fractional status', { status: 200.5, headers: {} }],
      ['no headers', { status: 200 }]
    ])('refuses %s before anything is sent', async (_name, response) => {
      // Arrange
      const { store, evaluate } = build(1)

      // Act
      const run = store.complete('k', 't', response as { status: number; headers: {} }, 60)

      // Assert
      expect(await codeOf(run)).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
      expect(evaluate).not.toHaveBeenCalled()
    })
  })

  describe('release', () => {
    it('sends the token on the namespaced key', async () => {
      // Arrange
      const { store, evaluate } = build(1)

      // Act / Assert
      expect(await store.release('k', 'tok')).toBe(true)
      expect(evaluate).toHaveBeenCalledWith(RELEASE_SCRIPT, ['app:idem:k'], ['tok'])
    })

    it("answers false when the claim is not the caller's", async () => {
      // Arrange
      const { store } = build(0)

      // Act / Assert
      expect(await store.release('k', 'tok')).toBe(false)
    })

    it('rejects a key that is not a record', async () => {
      // Arrange
      const { store } = build(-1)

      // Act / Assert
      expect(await codeOf(store.release('k', 'tok'))).toBe(CACHE_ERROR_CODES.DESERIALIZATION_FAILED)
    })
  })
})

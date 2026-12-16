/**
 * @fileoverview A Redis-backed {@link IRateLimitStore} on this package's connection, namespace and
 * script machinery. `hit` is one atomic count-and-decide script and `clear` one removal script, each
 * over the two keys of a rate-limit key: the counter and the block marker. The key arrives as the
 * limiter's digest and is used as given, never hashed again.
 *
 * The store decides nothing when Redis fails: it rejects, and the limiter's fail mode answers. Every
 * call goes through `CacheService.eval`, so a hit is reported to `events.onOperation` as `rateLimitHit` and a clear as `rateLimitClear`.
 *
 * Layer: rate-limit, the adapter that implements core's store port.
 */
import type { IRateLimitStore, RateLimitHit } from '@bymax-one/nest-core/rate-limit'
import { Inject, Injectable } from '@nestjs/common'

import {
  CACHE_ERROR_CODES,
  CacheException,
  CacheService,
  KeyBuilder,
  ScriptManagerService
} from '@bymax-one/nest-cache'
import type { CacheErrorCode, CacheEvalOperation } from '@bymax-one/nest-cache'

import { RATE_LIMIT_KEY_PREFIX } from './rate-limit-scope'
import {
  RATE_LIMIT_CLEAR_LUA,
  RATE_LIMIT_CLEAR_SCRIPT,
  RATE_LIMIT_HIT_LUA,
  RATE_LIMIT_HIT_SCRIPT
} from './rate-limit-scripts'

/** The largest window, limit or block accepted: the range `PEXPIRE` and `PX` take as an integer. */
const MAX_VALUE = 2_147_483_647

/** A digest as the limiter computes it: exactly 64 lowercase hexadecimal characters. */
const DIGEST = /^[0-9a-f]{64}$/

/** A Redis error reply opens with its code, in capitals. */
const REPLY_CODE = /^[A-Z]{2,16}(?= )/

/** Refuses an argument of the caller, naming it and never its value. */
function refused(option: string, reason: string): CacheException {
  return new CacheException(CACHE_ERROR_CODES.INVALID_OPTIONS, { option, reason })
}

/** Checks an integer argument against its range before anything is sent. */
function assertRange(option: string, value: number, min: number): void {
  if (!Number.isSafeInteger(value) || value < min || value > MAX_VALUE) {
    throw refused(option, `must be an integer from ${min} to ${MAX_VALUE}`)
  }
}

/** Checks the digest before it becomes part of a key. */
function assertDigest(key: unknown): asserts key is string {
  if (typeof key !== 'string' || !DIGEST.test(key)) {
    throw refused('key', 'must be 64 lowercase hexadecimal characters')
  }
}

/**
 * The failure of a script run, with its code, details and status. A cause, if any, becomes a new
 * error with the reply's code or `driver error`.
 */
function scrubbed(error: unknown): CacheException {
  const known = error instanceof CacheException
  if (known && error.cause === undefined) return error
  const cause: unknown = known ? error.cause : error
  const code = cause instanceof Error ? REPLY_CODE.exec(cause.message)?.[0] : undefined
  return new CacheException(
    known ? (error.code as CacheErrorCode) : CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED,
    known ? (error.details ?? undefined) : undefined,
    known ? error.getStatus() : undefined,
    new Error(code ?? 'driver error')
  )
}

/** Refuses a reply that is not the shape the script returns; it is never read as "allowed". */
function unexpected(): CacheException {
  return new CacheException(CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED, { reason: 'reply_invalid' })
}

/** Whether a reply member is a finite, non-negative integer. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Whether a reply is four counts whose third is the blocked flag, `0` or `1`. */
function isHitReply(reply: unknown): reply is [number, number, 0 | 1, number] {
  return (
    Array.isArray(reply) &&
    reply.length === 4 &&
    reply.every(isCount) &&
    (reply[2] === 0 || reply[2] === 1)
  )
}

/**
 * The `IRateLimitStore` of `@bymax-one/nest-core` on this package's Redis connection. It takes
 * `CacheService`, `ScriptManagerService` and `KeyBuilder` from `BymaxCacheModule` and registers its two
 * scripts when constructed. The host binds it to core's rate-limit store token.
 */
@Injectable()
export class RedisRateLimitStore implements IRateLimitStore {
  /** Counters live in Redis, shared by every process that uses it. */
  readonly kind = 'external'

  /**
   * @param cache - Runs the two scripts by name, reloading one when the server lost it, and reports
   *   a hit to `events.onOperation` as `rateLimitHit` and a clear as `rateLimitClear`.
   * @param scripts - Registers the two scripts.
   * @param keys - Checks the namespace; `cache` applies it to the keys.
   * @throws {CacheException} `INVALID_OPTIONS` when the namespace holds `{` or `}`: Redis Cluster
   *   would take it as the hash tag and put every counter in one slot.
   */
  constructor(
    @Inject(CacheService) private readonly cache: Pick<CacheService, 'eval'>,
    @Inject(ScriptManagerService) scripts: Pick<ScriptManagerService, 'register'>,
    @Inject(KeyBuilder) keys: KeyBuilder
  ) {
    if (/[{}]/.test(keys.applyNamespace(`${RATE_LIMIT_KEY_PREFIX}:`))) {
      throw refused('namespace', 'must not contain { or } for the rate-limit store')
    }
    scripts.register(RATE_LIMIT_HIT_SCRIPT, RATE_LIMIT_HIT_LUA)
    scripts.register(RATE_LIMIT_CLEAR_SCRIPT, RATE_LIMIT_CLEAR_LUA)
  }

  /** @inheritdoc */
  async hit(key: string, windowMs: number, limit: number, blockMs: number): Promise<RateLimitHit> {
    assertDigest(key)
    assertRange('windowMs', windowMs, 1)
    assertRange('limit', limit, 1)
    assertRange('blockMs', blockMs, 0)
    const reply = await this.run('rateLimitHit', RATE_LIMIT_HIT_SCRIPT, key, [
      windowMs,
      blockMs,
      limit
    ])
    if (!isHitReply(reply)) throw unexpected()
    const [hits, resetMs, blocked, blockResetMs] = reply
    return { hits, resetMs, isBlocked: blocked === 1, blockResetMs }
  }

  /** @inheritdoc */
  async clear(key: string): Promise<boolean> {
    assertDigest(key)
    const reply = await this.run('rateLimitClear', RATE_LIMIT_CLEAR_SCRIPT, key, [])
    if (!isCount(reply)) throw unexpected()
    return reply > 0
  }

  /** Runs one script on the two keys of a digest; a rejection is scrubbed before it leaves. */
  private async run(
    operation: CacheEvalOperation,
    script: string,
    digest: string,
    args: ReadonlyArray<string | number>
  ): Promise<unknown> {
    const base = `${RATE_LIMIT_KEY_PREFIX}:{${digest}}`
    try {
      return await this.cache.eval(script, [`${base}:h`, `${base}:b`], args, operation)
    } catch (error) {
      throw scrubbed(error)
    }
  }
}

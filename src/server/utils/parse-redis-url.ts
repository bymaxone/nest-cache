/**
 * Redis connection URL parser.
 *
 * Layer: server. Converts a `redis://` / `rediss://` URL into a partial
 * `RedisOptions`. Used by the connection manager to let a single URL stand in
 * for the discrete connection fields; the URL takes precedence when both are set.
 */
import type { RedisOptions } from 'ioredis'

import { decodeComponent, NativeURL, parseInteger } from '../connection/intrinsics'
import { DEFAULT_REDIS_PORT } from '../constants/default-namespace'

/**
 * Parses a Redis connection URL into ioredis `RedisOptions`.
 *
 * Supports `redis://` (plain TCP), `rediss://` (TLS — sets `tls: {}`), and
 * URL-encoded credentials (user, colon, password and `@` ahead of the host). Returns a partial —
 * discrete connection fields act as fallback when a field is absent from the URL.
 *
 * @param url - The connection URL.
 * @returns The parsed subset of `RedisOptions`.
 * @throws {Error} If the URL is malformed, the protocol is unsupported, or the
 *   URL is missing a host.
 * @example
 * parseRedisUrl(`rediss://${userinfo}@redis.example.com:6380/2`) // user, colon, password
 * // → { host: 'redis.example.com', port: 6380, username: 'default',
 * //     password: 'secret', db: 2, tls: {} }
 */
export function parseRedisUrl(url: string): Partial<RedisOptions> {
  const parsed = new NativeURL(url)

  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error(`Unsupported Redis protocol: ${parsed.protocol}`)
  }

  if (parsed.hostname === '') {
    throw new Error('Redis URL is missing a host')
  }

  const result: Partial<RedisOptions> = {
    host: parsed.hostname,
    port: parsed.port ? parseInteger(parsed.port, 10) : DEFAULT_REDIS_PORT
  }

  if (parsed.username) {
    result.username = decodeComponent(parsed.username)
  }
  if (parsed.password) {
    result.password = decodeComponent(parsed.password)
  }

  // A `redis://`/`rediss://` URL has an authority, so its pathname is either '' or
  // starts with '/'. Dropping the first character yields the db segment without a
  // regex (which keeps an equivalent `/^\//`-vs-`/\//` mutant out of the suite).
  const dbSegment = parsed.pathname.slice(1)
  if (dbSegment && /^\d+$/.test(dbSegment)) {
    result.db = parseInteger(dbSegment, 10)
  }

  if (parsed.protocol === 'rediss:') {
    result.tls = {}
  }

  return result
}

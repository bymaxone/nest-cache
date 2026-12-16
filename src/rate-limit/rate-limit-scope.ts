/**
 * The key-explorer scope of the rate-limit counters.
 *
 * Layer: rate-limit, the declaration an application adds to the scopes of `./admin`.
 */
import type { KeyBuilder } from '@bymax-one/nest-cache'
import type { CacheScope } from '@bymax-one/nest-cache/admin'

/** The prefix segment both keys of a rate-limit key sit under, after the namespace. */
export const RATE_LIMIT_KEY_PREFIX = 'rl'

/** The id of the scope {@link rateLimitScope} declares. */
export const RATE_LIMIT_SCOPE_ID = 'rate-limit'

/**
 * A scope that matches every counter and block marker of the store, for the application to add to the
 * `scopes` of `./admin`. It is readable because a value is an integer or `1` and a key is a digest
 * that names no client; declare it unreadable if the limiter keys by anything but a digest.
 *
 * @param keys - The module's key builder, which supplies the namespace and separator.
 * @returns The scope, whose pattern is `<namespace><separator>rl:*`, the layout of the store's keys.
 */
export function rateLimitScope(keys: KeyBuilder): CacheScope {
  return {
    id: RATE_LIMIT_SCOPE_ID,
    label: 'Rate limit counters',
    pattern: keys.applyNamespace(`${RATE_LIMIT_KEY_PREFIX}:*`),
    isReadable: true,
    origin:
      'Request counters and block markers written by the rate limiter. Keys are digests; values are counts.'
  }
}

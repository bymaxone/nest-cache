/**
 * Refuses a client that rewrites every key it sends.
 *
 * Layer: admin. `SCAN` lists the names Redis stores, and every command that takes a key prefixes it
 * again on a client built with ioredis `keyPrefix`. A key read back through such a client names a
 * different key than the one a scope was checked against, so a value outside the scope could be
 * described or revealed under the audited name.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import type { IRedisReader } from '../interfaces/redis-reader.interface'

/**
 * Throws unless the client's `keyPrefix` is absent or the empty string. Any other shape is refused.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 * @param client - A client a scope's connection handed out.
 * @returns The same client.
 * @throws {CacheException} `INVALID_SCOPE` with `reason: 'connection_has_key_prefix'`.
 */
export function refuseKeyPrefix<C extends IRedisReader>(client: C): C {
  const options: unknown = Reflect.get(client, 'options')
  const prefix: unknown =
    typeof options === 'object' && options !== null ? Reflect.get(options, 'keyPrefix') : undefined
  if (prefix !== undefined && prefix !== '') {
    throw new CacheException(CACHE_ERROR_CODES.INVALID_SCOPE, {
      reason: 'connection_has_key_prefix'
    })
  }
  return client
}

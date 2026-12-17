/**
 * Validation of the filters a listing or a count accepts.
 *
 * Layer: admin. Both closed sets are checked at runtime because the types are erased: a value that
 * arrives from a query string reaches the service as whatever the caller's framework produced. A
 * refused value is never echoed, only the option's name and the type received, so a filter cannot
 * be used to push text into an error body.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import type { KeyExpiryFilter, KeyTypeFilter, KeyspaceFilters } from '../types/keyspace.types'

/** The types a listing can be restricted to, as `SCAN ... TYPE` spells them. */
const TYPE_FILTERS: readonly string[] = ['string', 'hash', 'set', 'list', 'zset', 'stream']

/** The expiry states a listing can be restricted to. */
const EXPIRY_FILTERS: readonly string[] = ['expiring', 'persistent']

/**
 * Throws `INVALID_QUERY` for an option outside its closed set.
 *
 * @param option - The option's name.
 * @param value - The refused value; only its type reaches the details.
 * @throws {CacheException} Always.
 */
function refuseQuery(option: string, value: unknown): never {
  throw new CacheException(CACHE_ERROR_CODES.INVALID_QUERY, {
    option,
    received: value === null ? 'null' : typeof value
  })
}

/**
 * Reads the `type` filter.
 *
 * @param value - What the caller passed; `undefined` means no filter.
 * @returns The type, or `null` for none.
 * @throws {CacheException} `INVALID_QUERY` for any value outside the closed set, `null` and the
 *   empty string included.
 */
export function readTypeFilter(value: unknown): KeyTypeFilter | null {
  if (value === undefined) {
    return null
  }
  if (typeof value !== 'string' || !TYPE_FILTERS.includes(value)) {
    refuseQuery('type', value)
  }
  return value as KeyTypeFilter
}

/**
 * Reads the `expiry` filter.
 *
 * @param value - What the caller passed; `undefined` means no filter.
 * @returns The expiry state, or `null` for none.
 * @throws {CacheException} `INVALID_QUERY` for any value outside the closed set.
 */
export function readExpiryFilter(value: unknown): KeyExpiryFilter | null {
  if (value === undefined) {
    return null
  }
  if (typeof value !== 'string' || !EXPIRY_FILTERS.includes(value)) {
    refuseQuery('expiry', value)
  }
  return value as KeyExpiryFilter
}

/**
 * Reads both filters of a listing, before any command is sent.
 *
 * @param options - The listing options as the caller passed them.
 * @returns The validated filters.
 * @throws {CacheException} `INVALID_QUERY` when either is outside its closed set.
 */
export function readFilters(options: {
  readonly type?: unknown
  readonly expiry?: unknown
}): KeyspaceFilters {
  return { type: readTypeFilter(options.type), expiry: readExpiryFilter(options.expiry) }
}

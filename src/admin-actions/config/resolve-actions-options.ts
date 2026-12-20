/**
 * Validation and defaulting of the removal options.
 *
 * Layer: admin-actions. Runs once at wiring, so a missing sink or a bad limit stops the boot rather
 * than the first removal.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'
import { refuseAdminOption } from '@bymax-one/nest-cache/admin'

import {
  DEFAULT_INVALIDATE_ROUNDS_LIMIT,
  DEFAULT_UNLINK_BATCH_LIMIT,
  MAX_INVALIDATE_ROUNDS_LIMIT,
  MAX_UNLINK_BATCH_LIMIT
} from '../constants/actions-defaults'
import type {
  BymaxCacheAdminActionsModuleOptions,
  ResolvedActionsOptions
} from '../interfaces/actions-options.interface'

/**
 * Refuses a limit outside `1..max`.
 *
 * @param option - The option name.
 * @param value - The configured value.
 * @param max - The largest accepted value.
 * @throws {CacheException} `INVALID_SCOPE` when the value is not an integer in range.
 */
function requireLimit(option: string, value: number, max: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    refuseAdminOption(option, 'must be a positive integer', value)
  }
  if (value > max) {
    refuseAdminOption(option, 'is too large', value, { max })
  }
}

/**
 * Merges the removal options with their defaults and validates them.
 *
 * @param options - What the host wrote.
 * @returns The frozen options.
 * @throws {CacheException} `AUDIT_UNAVAILABLE` when no sink with a `record` function is bound;
 *   `INVALID_SCOPE` for a limit that is not an integer in range.
 */
export function resolveActionsOptions(
  options: BymaxCacheAdminActionsModuleOptions
): Readonly<ResolvedActionsOptions> {
  const sink: unknown = options.audit
  if (
    typeof sink !== 'object' ||
    sink === null ||
    typeof Reflect.get(sink, 'record') !== 'function'
  ) {
    throw new CacheException(CACHE_ERROR_CODES.AUDIT_UNAVAILABLE)
  }
  const resolved: ResolvedActionsOptions = {
    audit: options.audit,
    unlinkBatchLimit: options.unlinkBatchLimit ?? DEFAULT_UNLINK_BATCH_LIMIT,
    invalidateRoundsLimit: options.invalidateRoundsLimit ?? DEFAULT_INVALIDATE_ROUNDS_LIMIT,
    areConnectionsDisjoint: options.areConnectionsDisjoint ?? false,
    isGlobal: options.isGlobal ?? false
  }
  requireLimit('unlinkBatchLimit', resolved.unlinkBatchLimit, MAX_UNLINK_BATCH_LIMIT)
  requireLimit('invalidateRoundsLimit', resolved.invalidateRoundsLimit, MAX_INVALIDATE_ROUNDS_LIMIT)
  return Object.freeze(resolved)
}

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
 * Reads a flag the host wrote: a boolean, or absent for `false`.
 *
 * A truthy non-boolean such as the string `'false'` would otherwise be read as `true`.
 *
 * @param option - The option name.
 * @param value - The configured value, as the host wrote it.
 * @returns The flag.
 * @throws {CacheException} `INVALID_SCOPE` when the value is declared and is not a boolean.
 */
export function readFlag(option: string, value: unknown): boolean {
  if (value !== undefined && typeof value !== 'boolean') {
    refuseAdminOption(option, 'must be a boolean', value)
  }
  return value ?? false
}

/**
 * Merges the removal options with their defaults and validates them.
 *
 * @param options - What the host wrote.
 * @returns The frozen options.
 * @throws {CacheException} `AUDIT_UNAVAILABLE` when no sink with a `record` function is bound;
 *   `INVALID_SCOPE` for a limit that is not an integer in range , an
 *   `areConnectionsDisjoint` that is not a boolean.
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
  const disjoint = readFlag('areConnectionsDisjoint', options.areConnectionsDisjoint)
  const isGlobal = readFlag('isGlobal', options.isGlobal)
  const resolved: ResolvedActionsOptions = {
    audit: options.audit,
    unlinkBatchLimit: options.unlinkBatchLimit ?? DEFAULT_UNLINK_BATCH_LIMIT,
    invalidateRoundsLimit: options.invalidateRoundsLimit ?? DEFAULT_INVALIDATE_ROUNDS_LIMIT,
    areConnectionsDisjoint: disjoint,
    isGlobal
  }
  requireLimit('unlinkBatchLimit', resolved.unlinkBatchLimit, MAX_UNLINK_BATCH_LIMIT)
  requireLimit('invalidateRoundsLimit', resolved.invalidateRoundsLimit, MAX_INVALIDATE_ROUNDS_LIMIT)
  return Object.freeze(resolved)
}

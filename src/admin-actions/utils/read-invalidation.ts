/**
 * Validation of an `invalidatePrefix` request, and the `MATCH` pattern it resolves to.
 *
 * Layer: admin-actions. The pattern is built only from the scope's declared prefix and a validated
 * `subPrefix`, each escaped, so a caller selects a region inside the scope and never widens it.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'
import { readScopePattern } from '@bymax-one/nest-cache/admin'
import type { CacheScope } from '@bymax-one/nest-cache/admin'

import { MAX_SUB_PREFIX_LENGTH } from '../constants/actions-defaults'
import type { InvalidatePrefixOptions } from '../types/removal.types'
import { escapeGlob } from './escape-glob'

/** An unpaired surrogate: Redis would store it as another character. */
export const UNPAIRED_SURROGATE = /\p{Cs}/u

/** Characters a `subPrefix` may not hold: glob syntax and the escape. */
const FORBIDDEN_SUB_PREFIX = /[*?[\]\\]/u

/** The cursor Redis issues: an unsigned decimal integer. */
const CURSOR_SHAPE = /^\d{1,20}$/u

/** What a validated request resolves to. */
export interface ReadInvalidation {
  /** The literal prefix removed under. */
  readonly prefix: string
  /** The `MATCH` pattern, escaped. */
  readonly pattern: string
  /** Where to start. */
  readonly cursor: string
  /** Whether nothing is written. */
  readonly isDryRun: boolean
}

/**
 * Refuses a request the scope cannot honour.
 *
 * @param reason - A fixed reason; never the caller's text.
 * @throws {CacheException} `INVALID_QUERY`.
 */
function refuse(reason: string): never {
  throw new CacheException(CACHE_ERROR_CODES.INVALID_QUERY, { reason })
}

/**
 * Checks a `subPrefix`.
 *
 * @param subPrefix - What the caller sent.
 * @param isPrefixScope - Whether the scope ends in `*`, the only kind a `subPrefix` may narrow.
 * @throws {CacheException} `INVALID_QUERY`.
 */
function assertSubPrefix(subPrefix: unknown, isPrefixScope: boolean): void {
  if (typeof subPrefix !== 'string') {
    refuse('sub_prefix_not_a_string')
  }
  if (!isPrefixScope) {
    refuse('sub_prefix_needs_a_prefix_scope')
  }
  if (subPrefix.length === 0 || subPrefix.length > MAX_SUB_PREFIX_LENGTH) {
    refuse('sub_prefix_length')
  }
  if (FORBIDDEN_SUB_PREFIX.test(subPrefix) || UNPAIRED_SURROGATE.test(subPrefix)) {
    refuse('sub_prefix_characters')
  }
}

/**
 * Validates a request and builds its pattern.
 *
 * @param scope - The writable scope the caller named.
 * @param invalidation - What the caller sent.
 * @returns The prefix, the escaped pattern, the cursor and the mode.
 * @throws {CacheException} `INVALID_QUERY` for a `subPrefix` that is not accepted, on a scope that
 *   is an exact key, or a cursor that is not an unsigned integer.
 */
export function readInvalidation(
  scope: CacheScope,
  invalidation: InvalidatePrefixOptions
): ReadInvalidation {
  const { prefix: scopePrefix, isPrefixMatch } = readScopePattern(scope.pattern)
  const subPrefix: unknown = invalidation.subPrefix
  if (subPrefix !== undefined) {
    assertSubPrefix(subPrefix, isPrefixMatch)
  }
  const cursor: unknown = invalidation.cursor
  if (cursor !== undefined && (typeof cursor !== 'string' || !CURSOR_SHAPE.test(cursor))) {
    refuse('cursor_shape')
  }
  const isDryRun: unknown = invalidation.isDryRun
  // Anything but a boolean is refused: a dry run read as `false` would write.
  if (isDryRun !== undefined && typeof isDryRun !== 'boolean') {
    refuse('dry_run_not_a_boolean')
  }
  const prefix = `${scopePrefix}${typeof subPrefix === 'string' ? subPrefix : ''}`
  return {
    prefix,
    pattern: isPrefixMatch ? `${escapeGlob(prefix)}*` : escapeGlob(prefix),
    cursor: typeof cursor === 'string' ? cursor : '0',
    isDryRun: isDryRun === true
  }
}

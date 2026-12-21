/**
 * Administration option validation and defaulting.
 *
 * Layer: admin. Runs once at module wiring — every rule here is a bootstrap
 * invariant, so a misconfigured surface fails to start rather than serving a
 * misleading answer on its first request.
 */
import {
  DEFAULT_AUDIT_TIMEOUT_MS,
  DEFAULT_DEGRADED_ABOVE_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_SCAN_LIMIT,
  DEFAULT_SCAN_ROUNDS_LIMIT,
  MAX_SCAN_ROUNDS_LIMIT,
  DEFAULT_COMMAND_BATCH_LIMIT,
  DEFAULT_REVEAL_LIMIT,
  DEFAULT_REVEAL_STRING_LIMIT
} from '../constants/admin-defaults'
import type { BymaxCacheAdminModuleOptions } from '../interfaces/admin-module-options.interface'
import type { ICacheAdminAuditSink } from '../interfaces/audit.interface'
import type { CacheScope } from '../interfaces/cache-scope.interface'
import { refuseAdminOption } from './refuse-scope-option'
import { validateScopes } from './validate-scopes'

/** Administration options after defaults are merged and validated. */
/**
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export interface ResolvedAdminOptions {
  readonly scopes: readonly CacheScope[]
  readonly degradedAboveMs: number
  readonly probeTimeoutMs: number
  readonly auditTimeoutMs: number
  readonly scanLimit: number
  readonly scanRoundsLimit: number
  readonly commandBatchLimit: number
  readonly revealLimit: number
  readonly revealStringLimit: number
  readonly audit: ICacheAdminAuditSink | undefined
  readonly isGlobal: boolean
}

/** Largest delay (ms) `setTimeout` honours; a larger one is stored as 1 ms and fires at once. */
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1

/**
 * Rejects a threshold that is not a positive integer.
 *
 * A non-positive threshold is not a tuning choice but a broken surface: a zero
 * degraded threshold reports a healthy cache as degraded, and a zero probe
 * timeout reports every cache down without asking it anything. A fractional cap
 * is meaningless — 2.5 keys is not a page size.
 *
 * @param option - The option name, echoed so a consumer fixes the line they wrote.
 * @param value - The configured value; only its type, or the number itself, reaches the details.
 * @throws {CacheException} `INVALID_SCOPE` when the value is not a positive integer.
 */
function requirePositiveInteger(option: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    refuseAdminOption(option, 'must be a positive integer', value)
  }
}

/**
 * Checks the audit sink the host supplied.
 *
 * @param sink - The `audit` option as written; `undefined` means reveals are not recorded.
 * @returns The sink, or `undefined` when none was given.
 * @throws {CacheException} `INVALID_SCOPE` when it is not an object holding a `record` function.
 */
function readAuditSink(sink: unknown): ICacheAdminAuditSink | undefined {
  if (sink === undefined) {
    return undefined
  }
  if (
    typeof sink !== 'object' ||
    sink === null ||
    typeof Reflect.get(sink, 'record') !== 'function'
  ) {
    refuseAdminOption('audit', 'must be an object with a record function', sink)
  }
  return sink as ICacheAdminAuditSink
}

/**
 * Reads `isGlobal`: a boolean, or absent for `false`.
 *
 * @param value - The configured value, as the host wrote it.
 * @returns The flag.
 * @throws {CacheException} `INVALID_SCOPE` when the value is declared and is not a boolean.
 */
export function readGlobal(value: unknown): boolean {
  if (value !== undefined && typeof value !== 'boolean') {
    refuseAdminOption('isGlobal', 'must be a boolean', value)
  }
  return value ?? false
}

/**
 * Merges administration options with defaults, validates them, and freezes the
 * result.
 *
 * @param options - The raw consumer options.
 * @returns The frozen resolved options.
 * @throws {CacheException} `INVALID_SCOPE` when a scope is malformed or a
 *   threshold is not a positive integer.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export function resolveAdminOptions(
  options: BymaxCacheAdminModuleOptions
): Readonly<ResolvedAdminOptions> {
  const resolved: ResolvedAdminOptions = {
    scopes: validateScopes(options.scopes),
    degradedAboveMs: options.degradedAboveMs ?? DEFAULT_DEGRADED_ABOVE_MS,
    probeTimeoutMs: options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    auditTimeoutMs: options.auditTimeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS,
    scanLimit: options.scanLimit ?? DEFAULT_SCAN_LIMIT,
    scanRoundsLimit: options.scanRoundsLimit ?? DEFAULT_SCAN_ROUNDS_LIMIT,
    commandBatchLimit: options.commandBatchLimit ?? DEFAULT_COMMAND_BATCH_LIMIT,
    revealLimit: options.revealLimit ?? DEFAULT_REVEAL_LIMIT,
    revealStringLimit: options.revealStringLimit ?? DEFAULT_REVEAL_STRING_LIMIT,
    audit: readAuditSink(options.audit),
    isGlobal: readGlobal(options.isGlobal)
  }

  requirePositiveInteger('degradedAboveMs', resolved.degradedAboveMs)
  requirePositiveInteger('probeTimeoutMs', resolved.probeTimeoutMs)
  if (resolved.probeTimeoutMs > MAX_TIMER_DELAY_MS) {
    refuseAdminOption('probeTimeoutMs', 'is too large', resolved.probeTimeoutMs, {
      max: MAX_TIMER_DELAY_MS
    })
  }
  requirePositiveInteger('auditTimeoutMs', resolved.auditTimeoutMs)
  if (resolved.auditTimeoutMs > MAX_TIMER_DELAY_MS) {
    refuseAdminOption('auditTimeoutMs', 'is too large', resolved.auditTimeoutMs, {
      max: MAX_TIMER_DELAY_MS
    })
  }
  requirePositiveInteger('scanLimit', resolved.scanLimit)
  requirePositiveInteger('scanRoundsLimit', resolved.scanRoundsLimit)
  if (resolved.scanRoundsLimit > MAX_SCAN_ROUNDS_LIMIT) {
    refuseAdminOption('scanRoundsLimit', 'is too large', resolved.scanRoundsLimit, {
      max: MAX_SCAN_ROUNDS_LIMIT
    })
  }
  requirePositiveInteger('commandBatchLimit', resolved.commandBatchLimit)
  requirePositiveInteger('revealLimit', resolved.revealLimit)
  requirePositiveInteger('revealStringLimit', resolved.revealStringLimit)

  return Object.freeze(resolved)
}

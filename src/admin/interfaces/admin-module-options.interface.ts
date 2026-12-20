/**
 * Options for the administration module.
 *
 * Layer: admin. The application declares which keyspaces exist and how patient
 * this deployment is; the library owns everything else.
 */
import type { ICacheAdminAuditSink } from './audit.interface'
import type { CacheScope } from './cache-scope.interface'

/** Consumer-supplied options for `BymaxCacheAdminModule`. */
export interface BymaxCacheAdminModuleOptions {
  /**
   * The keyspaces this deployment exposes, in the order a surface should offer
   * them. Validated and frozen at wiring — see `validateScopes`.
   */
  scopes: readonly CacheScope[]
  /** Round trip above which health reports `degraded`. Default: 250 ms. */
  degradedAboveMs?: number
  /** How long a health probe waits before reporting `down`. Default: 2000 ms. */
  probeTimeoutMs?: number
  /**
   * How long the audit sink may take to record an event before the call it guards is refused with
   * `AUDIT_FAILED`. A whole number of milliseconds from 1 to 2^31-1. Default: 5000 ms.
   */
  auditTimeoutMs?: number
  /** Most keys one listing reads before reporting the page incomplete. Default: 500. */
  scanLimit?: number
  /**
   * Most `SCAN` round trips one listing request makes before it returns a cursor to continue from.
   * A whole number from 1 to 10 000. Default: 100.
   */
  scanRoundsLimit?: number
  /** Most commands one pipeline flush sends. Default: 100. */
  commandBatchLimit?: number
  /** Most members or hash fields one value reveal returns. Default: 200. */
  revealLimit?: number
  /** Most UTF-16 units one revealed string value carries; a surrogate pair is never split. Default: 4096. */
  revealStringLimit?: number
  /**
   * Where reveals are recorded. With a sink configured, a reveal that cannot be recorded is
   * refused: the value is discarded and the call fails with `AUDIT_FAILED`. Omitted: reveals are
   * not recorded and `revealValue` ignores its `context`.
   */
  audit?: ICacheAdminAuditSink
  /** Register the module globally. Default: `false` — an admin surface is wired where it is used. */
  isGlobal?: boolean
}

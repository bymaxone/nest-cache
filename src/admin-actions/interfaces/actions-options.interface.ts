/**
 * Options of the removal module.
 *
 * Layer: admin-actions.
 */
import type { ICacheAdminAuditSink } from '@bymax-one/nest-cache/admin'

/** Options for `BymaxCacheAdminActionsModule`. */
export interface BymaxCacheAdminActionsModuleOptions {
  /**
   * Where every removal is recorded, before it happens. Required: there is no unaudited mode. A
   * sink that does not record within the admin module's `auditTimeoutMs` ends the request with
   * `cache.audit_failed` and nothing is removed.
   */
  audit: ICacheAdminAuditSink
  /** Keys one `UNLINK` carries, 1 to 10 000. Default 100. */
  unlinkBatchLimit?: number
  /**
   * `SCAN` round trips one `invalidatePrefix` request spends before it answers with a cursor,
   * 1 to 10 000. Default 100.
   */
  invalidateRoundsLimit?: number
  /** Register globally. Default `false`. */
  isGlobal?: boolean
}

/** The options after defaults and validation. */
export interface ResolvedActionsOptions {
  readonly audit: ICacheAdminAuditSink
  readonly unlinkBatchLimit: number
  readonly invalidateRoundsLimit: number
  readonly isGlobal: boolean
}

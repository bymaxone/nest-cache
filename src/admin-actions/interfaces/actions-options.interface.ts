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
  /**
   * Asserts that no two providers behind the administration scopes reach the same Redis server and
   * database. By default a scope that is not writable vetoes its keys on every connection, because
   * two clients can point at one keyspace and nothing can tell. With `true` a key is vetoed only by
   * a scope served by the same provider or client. If the assertion is false, a key a non-writable
   * scope protects becomes deletable through a writable scope on the other provider. Default
   * `false`.
   */
  areConnectionsDisjoint?: boolean
  /** Register globally. Default `false`. */
  isGlobal?: boolean
}

/** The options after defaults and validation. */
export interface ResolvedActionsOptions {
  readonly audit: ICacheAdminAuditSink
  readonly unlinkBatchLimit: number
  readonly invalidateRoundsLimit: number
  readonly areConnectionsDisjoint: boolean
  readonly isGlobal: boolean
}

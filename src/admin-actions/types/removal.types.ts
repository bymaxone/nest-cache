/**
 * Result and request types of the removal service.
 *
 * Layer: admin-actions.
 */
import type { CacheAdminActor } from '@bymax-one/nest-cache/admin'

/** Who asked. Required: every removal is audited. */
export interface CacheAdminActionContext {
  /** The operator behind the call. */
  readonly actor: CacheAdminActor
}

/** What `deleteKey` reports. */
export interface DeleteKeyResult {
  /** `deleted` when a key was removed, `missing` when there was none; both are audited. */
  readonly status: 'deleted' | 'missing'
  /** The scope the caller named. */
  readonly scopeId: string
  /** The key the caller named. */
  readonly key: string
}

/** What a caller may ask of `invalidatePrefix`. */
export interface InvalidatePrefixOptions {
  /** Narrows the scope's prefix; 1 to 256 characters, none of `* ? [ ] \`. Prefix scopes only. */
  readonly subPrefix?: string
  /** Where a previous page stopped. Valid only with the same `subPrefix`. */
  readonly cursor?: string
  /** Count what would be removed without sending a write. */
  readonly isDryRun?: boolean
}

/** One page of an invalidation. */
export interface InvalidationPage {
  /** The scope the caller named. */
  readonly scopeId: string
  /** The literal prefix removed under: the scope's prefix plus `subPrefix`. */
  readonly prefix: string
  /** Keys removed on this page; in a dry run, keys that would have been. */
  readonly removedCount: number
  /** Keys this page found that a scope that is not writable also covers, and left in place. */
  readonly skippedCount: number
  /** Whether the whole prefix has been walked. */
  readonly isComplete: boolean
  /** Where to continue, or `null` when complete. */
  readonly cursor: string | null
  /** Whether nothing was written. */
  readonly isDryRun: boolean
}

/** What `describeConfig` reports. */
export interface ActionsConfig {
  /** Keys per `UNLINK`. */
  readonly unlinkBatchLimit: number
  /** `SCAN` rounds per `invalidatePrefix` request. */
  readonly invalidateRoundsLimit: number
  /** The scopes a removal may name, in declaration order. */
  readonly writableScopeIds: readonly string[]
}

/** The two commands removal needs from a connection. Nothing else is reachable through it. */
export interface IRedisEraser {
  /** Asynchronous delete; resolves with the number of keys removed. */
  unlink(...keys: string[]): Promise<number>
}

/**
 * The removal service: delete one key, or invalidate a prefix a page at a time.
 *
 * Layer: admin-actions. Every removal is bounded, audited before it writes, limited to scopes the
 * host declared writable, and sent as `UNLINK` only.
 */
import { Inject, Injectable, Logger } from '@nestjs/common'

import { CACHE_ERROR_CODES, CacheException, pinned } from '@bymax-one/nest-cache'
import {
  AdminConnectionRegistry,
  BYMAX_CACHE_ADMIN_OPTIONS,
  SCAN_END_CURSOR,
  findScope,
  isKeyInScope,
  readScopePattern,
  recordBounded,
  requireActor,
  scanScope
} from '@bymax-one/nest-cache/admin'
import type {
  CacheAdminActor,
  CacheAdminRemovalEvent,
  CacheScope,
  ICacheAdminAuditSink,
  ResolvedAdminOptions
} from '@bymax-one/nest-cache/admin'

import { BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS } from '../constants/bymax-cache-admin-actions.constants'
import type { ResolvedActionsOptions } from '../interfaces/actions-options.interface'
import type {
  ActionsConfig,
  CacheAdminActionContext,
  DeleteKeyResult,
  InvalidatePrefixOptions,
  InvalidationPage
} from '../types/removal.types'
import { readInvalidation, UNPAIRED_SURROGATE } from '../utils/read-invalidation'
import { resolveTarget } from '../utils/removal-target'
import type { RemovalClient, RemovalTarget } from '../utils/removal-target'

/** What one request has settled before it touches Redis. */
interface Plan {
  readonly actor: CacheAdminActor
  readonly scope: CacheScope
  readonly target: RemovalTarget
}

/** What a run has removed so far, kept outside the run so a failure part-way still reports it. */
interface Progress {
  removed: number
}

/** Removes keys from the scopes a host declared writable. */
@Injectable()
export class CacheAdminActionsService {
  private readonly logger = new Logger(CacheAdminActionsService.name)

  /**
   * @param admin - The validated `./admin` options: the scopes and the audit timeout.
   * @param options - The validated removal options.
   * @param connections - Resolves a scope's connection, as `./admin` does.
   */
  constructor(
    @Inject(BYMAX_CACHE_ADMIN_OPTIONS) private readonly admin: ResolvedAdminOptions,
    @Inject(BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS) private readonly options: ResolvedActionsOptions,
    @Inject(AdminConnectionRegistry) private readonly connections: AdminConnectionRegistry
  ) {}

  /**
   * Reports the limits in force and the scopes a removal may name.
   *
   * @returns The configuration, with no connection detail.
   */
  describeConfig(): ActionsConfig {
    return {
      unlinkBatchLimit: this.options.unlinkBatchLimit,
      invalidateRoundsLimit: this.options.invalidateRoundsLimit,
      writableScopeIds: this.admin.scopes
        .filter((scope) => scope.isWritable === true)
        .map((scope) => scope.id)
    }
  }

  /**
   * Removes one key from a writable scope.
   *
   * The request is audited before the write; a sink that fails or does not answer in time ends it
   * with `AUDIT_FAILED` and the key stays. A key that does not exist answers `missing` and is
   * audited all the same.
   *
   * @param scopeId - The scope the caller named.
   * @param key - The key to remove; it must belong to the scope.
   * @param context - Who asked.
   * @returns What happened to the key.
   * @throws {CacheException} `AUDIT_UNAVAILABLE`, `AUDIT_ACTOR_REQUIRED`, `INVALID_KEY`,
   *   `SCOPE_NOT_FOUND`, `KEY_NOT_IN_SCOPE`, `SCOPE_NOT_WRITABLE`, `UNSUPPORTED_IN_CLUSTER`,
   *   `INVALID_SCOPE` or `AUDIT_FAILED`.
   */
  async deleteKey(
    scopeId: string,
    key: string,
    context: CacheAdminActionContext
  ): Promise<DeleteKeyResult> {
    const sink = this.sink()
    const actor = requireActor(context)
    const scope = this.writableScope(scopeId)
    if (typeof key !== 'string' || UNPAIRED_SURROGATE.test(key)) {
      throw new CacheException(CACHE_ERROR_CODES.INVALID_KEY, { reason: 'ill_formed_key' })
    }
    if (!isKeyInScope(scope.pattern, key)) {
      throw new CacheException(CACHE_ERROR_CODES.KEY_NOT_IN_SCOPE, { scopeId: scope.id, key })
    }
    const target = resolveTarget(
      this.connections,
      this.admin.scopes,
      scope,
      'deleteKey',
      this.options.areConnectionsDisjoint
    )
    if (target.isVetoed(key)) {
      throw new CacheException(CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE, { scopeId: scope.id, key })
    }
    const base = { action: 'delete_key', scopeId: scope.id, key, actor, isDryRun: false } as const
    await this.record(sink, { ...base, phase: 'requested', at: now() })
    const progress: Progress = { removed: 0 }
    await this.untilFailure(sink, base, progress, async () => {
      await this.unlink(target.redis, [key], progress)
    })
    await this.recordAfter(sink, {
      ...base,
      phase: 'completed',
      at: now(),
      removedCount: progress.removed
    })
    return { status: progress.removed > 0 ? 'deleted' : 'missing', scopeId: scope.id, key }
  }

  /**
   * Removes the keys under a writable scope's prefix, one bounded page per call.
   *
   * A page ends at the end of the prefix or after `invalidateRoundsLimit` `SCAN` rounds, and carries
   * the cursor to continue from. Keys a scope that is not writable also covers are left in place
   * and counted in `skippedCount`; a dry run reports the same counts and sends no write.
   *
   * @param scopeId - The scope the caller named.
   * @param invalidation - `subPrefix`, `cursor` and `isDryRun`.
   * @param context - Who asked.
   * @returns The page.
   * @throws {CacheException} As {@link CacheAdminActionsService.deleteKey}, and `INVALID_QUERY` for
   *   a `subPrefix` or a cursor that is not accepted.
   */
  async invalidatePrefix(
    scopeId: string,
    invalidation: InvalidatePrefixOptions,
    context: CacheAdminActionContext
  ): Promise<InvalidationPage> {
    const sink = this.sink()
    const actor = requireActor(context)
    const scope = this.writableScope(scopeId)
    const { prefix, pattern, cursor, isDryRun } = readInvalidation(scope, invalidation)
    const target = resolveTarget(
      this.connections,
      this.admin.scopes,
      scope,
      'invalidatePrefix',
      this.options.areConnectionsDisjoint
    )
    const plan: Plan = { actor, scope, target }
    const base = {
      action: 'invalidate_prefix',
      scopeId: scope.id,
      prefix,
      actor,
      isDryRun
    } as const
    await this.record(sink, { ...base, phase: 'requested', at: now() })
    const progress: Progress = { removed: 0 }
    const page = await this.untilFailure(
      sink,
      base,
      progress,
      async () => await this.sweep(plan, { pattern, prefix, cursor, isDryRun }, progress)
    )
    if (!isDryRun) {
      await this.recordAfter(sink, {
        ...base,
        phase: 'completed',
        at: now(),
        removedCount: page.removedCount,
        skippedCount: page.skippedCount
      })
    }
    return page
  }

  /**
   * Walks the prefix for up to `invalidateRoundsLimit` rounds, removing what may be removed.
   *
   * @param plan - The scope and connection settled for this request.
   * @param walk - The pattern, the prefix it stands for, where to start and whether to write.
   * @param progress - Keeps the count removed, so a failure part-way still reports it.
   * @returns The page.
   */
  private async sweep(
    plan: Plan,
    walk: { pattern: string; prefix: string; cursor: string; isDryRun: boolean },
    progress: Progress
  ): Promise<InvalidationPage> {
    const seen = new Set<string>()
    let cursor = walk.cursor
    let skippedCount = 0
    for (let round = 0; round < this.options.invalidateRoundsLimit; round += 1) {
      const scan = await scanScope(plan.target.redis, walk.pattern, cursor, null, {
        keyLimit: Infinity,
        rounds: 1,
        count: this.options.unlinkBatchLimit
      })
      cursor = scan.cursor
      const keys = scan.keys.filter((key) => !seen.has(key) && this.isUnder(plan, walk.prefix, key))
      keys.forEach((key) => seen.add(key))
      const removable = keys.filter((key) => !plan.target.isVetoed(key))
      skippedCount += keys.length - removable.length
      if (walk.isDryRun) {
        progress.removed += removable.length
      } else {
        await this.unlink(plan.target.redis, removable, progress)
      }
      if (cursor === SCAN_END_CURSOR) {
        break
      }
    }
    const isComplete = cursor === SCAN_END_CURSOR
    return {
      scopeId: plan.scope.id,
      prefix: walk.prefix,
      removedCount: progress.removed,
      skippedCount,
      isComplete,
      cursor: isComplete ? null : cursor,
      isDryRun: walk.isDryRun
    }
  }

  /**
   * Whether a key the server returned lies under the prefix, by the library's own comparison.
   *
   * @param plan - The scope settled for this request.
   * @param prefix - The literal prefix being removed.
   * @param key - A key `SCAN` returned.
   * @returns `true` when the key is inside the scope and, for a scope that matches a prefix, starts
   *   with `prefix`, or, for a scope that matches one exact key, equals `prefix`.
   */
  private isUnder(plan: Plan, prefix: string, key: string): boolean {
    const { isPrefixMatch } = readScopePattern(plan.scope.pattern)
    return (
      isKeyInScope(plan.scope.pattern, key) &&
      (isPrefixMatch ? key.startsWith(prefix) : key === prefix)
    )
  }

  /**
   * Sends `UNLINK` in batches of at most `unlinkBatchLimit` keys.
   *
   * @param client - The connection's client.
   * @param keys - Keys to remove.
   * @param progress - Adds what the server reports removed after each batch, so a later batch that
   *   fails leaves the earlier ones counted.
   */
  private async unlink(
    client: RemovalClient,
    keys: readonly string[],
    progress: Progress
  ): Promise<void> {
    const size = this.options.unlinkBatchLimit
    for (let start = 0; start < keys.length; start += size) {
      const reply: unknown = await pinned(client.unlink(...keys.slice(start, start + size)))
      progress.removed += typeof reply === 'number' && Number.isInteger(reply) ? reply : 0
    }
  }

  /**
   * Runs the part of a removal that follows the `requested` event. When it throws, a real run
   * records a `failed` event with the count removed so far, best effort, and the original error is
   * rethrown unchanged. A dry run wrote nothing, so it records nothing.
   *
   * @param sink - The audit sink.
   * @param base - The fields every event of this request shares.
   * @param progress - What the run has removed so far.
   * @param work - The scan and the writes.
   * @returns What `work` returned.
   * @throws Whatever `work` threw.
   */
  private async untilFailure<T>(
    sink: ICacheAdminAuditSink,
    base: Omit<CacheAdminRemovalEvent, 'phase' | 'at'>,
    progress: Progress,
    work: () => Promise<T>
  ): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (!base.isDryRun) {
        await this.recordAfter(sink, {
          ...base,
          phase: 'failed',
          at: now(),
          removedCount: progress.removed,
          reason: 'removal_failed'
        })
      }
      throw error
    }
  }

  /**
   * Reads the scope a caller named and refuses one that does not allow removals.
   *
   * @param scopeId - The scope a caller named.
   * @returns The scope.
   * @throws {CacheException} `SCOPE_NOT_FOUND` or `SCOPE_NOT_WRITABLE`.
   */
  private writableScope(scopeId: string): CacheScope {
    const scope = findScope(this.admin.scopes, scopeId)
    if (scope.isWritable !== true) {
      throw new CacheException(CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE, { scopeId: scope.id })
    }
    return scope
  }

  /**
   * Gives the sink, refusing before any work when none is bound.
   *
   * @returns The audit sink.
   * @throws {CacheException} `AUDIT_UNAVAILABLE`.
   */
  private sink(): ICacheAdminAuditSink {
    const sink: unknown = this.options.audit
    if (
      typeof sink !== 'object' ||
      sink === null ||
      typeof Reflect.get(sink, 'record') !== 'function'
    ) {
      throw new CacheException(CACHE_ERROR_CODES.AUDIT_UNAVAILABLE)
    }
    return this.options.audit
  }

  /**
   * Records the event that comes before the write; a failure ends the request.
   *
   * @param sink - The audit sink.
   * @param event - What is about to happen.
   * @throws {CacheException} `AUDIT_FAILED` when the sink throws, rejects or does not answer in time.
   */
  private async record(sink: ICacheAdminAuditSink, event: CacheAdminRemovalEvent): Promise<void> {
    try {
      await recordBounded(sink, event, this.admin.auditTimeoutMs)
    } catch (cause) {
      if (cause instanceof CacheException) {
        throw cause
      }
      throw new CacheException(CACHE_ERROR_CODES.AUDIT_FAILED, undefined, undefined, cause)
    }
  }

  /**
   * Records the event that follows the write. The keys are already gone, so a failure is logged
   * with fixed text and never undoes or fails the removal.
   *
   * @param sink - The audit sink.
   * @param event - What happened.
   */
  private async recordAfter(
    sink: ICacheAdminAuditSink,
    event: CacheAdminRemovalEvent
  ): Promise<void> {
    try {
      await recordBounded(sink, event, this.admin.auditTimeoutMs)
    } catch {
      this.logger.warn('The audit sink did not record the outcome of a removal that already ran.')
    }
  }
}

/**
 * Reads the clock.
 *
 * @returns The current time, ISO 8601.
 */
function now(): string {
  return new Date().toISOString()
}

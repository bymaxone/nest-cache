/**
 * Reads the keyspace an administration surface is allowed to see.
 *
 * Layer: admin. Three questions — what is in here, what is this key, and what
 * does it hold — answered under a declared allowlist that decides which keys are
 * reachable and which values are withheld.
 *
 * **Every command this service issues is read-only.** The client it holds can
 * delete, expire and flush; nothing here does. That is enforced rather than
 * asserted — `check:admin-readonly` fails the build if a mutating command
 * appears anywhere in this subpath.
 */
import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  awaitAll,
  CACHE_ERROR_CODES,
  CacheException,
  CacheService,
  guardClient,
  pinned
} from '@bymax-one/nest-cache'

import { BYMAX_CACHE_ADMIN_OPTIONS } from '../bymax-cache-admin.constants'
import type { ResolvedAdminOptions } from '../config/resolved-admin-options'
import { findScope, isKeyInScope } from '../config/validate-scopes'
import { REVEAL_BYTES_PER_CHARACTER } from '../constants/admin-defaults'
import type { CacheAdminRevealContext } from '../interfaces/audit.interface'
import type { CacheScope, ListedScope } from '../interfaces/cache-scope.interface'
import type {
  IRedisReader,
  IRedisReaderSource,
  PipelineReply
} from '../interfaces/redis-reader.interface'
import type {
  KeyDetail,
  KeyEntry,
  KeyExpiryFilter,
  KeyTypeFilter,
  KeyspacePage,
  RedisKeyType,
  RevealResult,
  RevealedValue,
  ScopeCount
} from '../types/keyspace.types'
import { requireActor, recordReveal } from '../utils/audit-reveal'
import { readFilters, readTypeFilter } from '../utils/read-query'
import { readKeyTtl, readKeyType, readSizeBytes } from '../utils/read-replies'
import { scanUpTo } from '../utils/read-scan'
import { refuseKeyPrefix } from '../utils/refuse-key-prefix'
import { SCAN_END_CURSOR, scanScope } from '../utils/scan-scope'
import {
  AdminConnectionRegistry,
  DEFAULT_CONNECTION_ID,
  isClusterClient
} from './admin-connection-registry'

/** Matches an unpaired UTF-16 surrogate and nothing else: a pair and U+FFFD do not match. */
const UNPAIRED_SURROGATE = /\p{Cs}/u

/** Commands one key costs to describe without sizing: `TYPE` and `TTL`. */
const DESCRIBE_COMMANDS_PER_KEY = 2

/** The extra `MEMORY USAGE` a sized key costs. */
const SIZING_COMMANDS_PER_KEY = 1

/** What `TYPE` answers for a key that does not exist. */
const TYPE_NONE = 'none'

/** Options for one keyspace listing. */
export interface ListKeysOptions {
  /** Cursor from a previous page; omit to start at the beginning of the scope. */
  cursor?: string
  /**
   * Measure each key's serialized size.
   *
   * Opt-in because it is not free: it adds a `MEMORY USAGE` per key, and Redis
   * is single-threaded, so the cost lands on every other client waiting behind
   * the batch — on a server an operator is inspecting precisely because it is
   * unwell.
   */
  includeSize?: boolean
  /**
   * Only keys of this Redis type, applied by the server with `SCAN ... TYPE`, so a filtered page
   * costs no more than an unfiltered one. Anything outside the closed set is `INVALID_QUERY`.
   */
  type?: KeyTypeFilter
  /**
   * Only keys that expire, or only keys that never do. Applied to the `TTL` read the page already
   * makes, so it adds no command; a key that vanished between `SCAN` and `TTL` matches neither.
   * A cursor is only valid with the filters it was issued under.
   */
  expiry?: KeyExpiryFilter
}

/** Options for one key count. */
export interface CountKeysOptions {
  /** Cursor from a previous call; omit to start at the beginning of the scope. */
  cursor?: string
  /** Only keys of this Redis type, applied by the server with `SCAN ... TYPE`. */
  type?: KeyTypeFilter
}

/**
 * Keeps the entries whose expiry matches the filter.
 *
 * @param entries - The described entries.
 * @param expiry - The filter, or `null` for none.
 * @returns The entries that match; all of them when there is no filter.
 */
function filterByExpiry(entries: KeyEntry[], expiry: KeyExpiryFilter | null): KeyEntry[] {
  return expiry === null ? entries : entries.filter((entry) => entry.ttl.kind === expiry)
}

/**
 * Whether a collection read that found nothing means the key is gone. Redis deletes a hash, set, list
 * or sorted set when it loses its last member, so it never holds an empty one: a read that finished
 * with no entries, of a key `TYPE` just reported, found the key deleted in between. A read that stopped
 * before it finished found nothing yet, which is not the same.
 *
 * @param count - How many entries the read returned.
 * @param isComplete - Whether the read went to the end of the collection.
 */
function isGone(count: number, isComplete: boolean): boolean {
  return count === 0 && isComplete
}

/** Whether a UTF-16 unit is the first half of a surrogate pair. */
function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff
}

/**
 * Reads a pipeline reply slot, treating a per-command error as an unknown
 * reading rather than a failure.
 *
 * One command erroring is a fact this surface could not learn about one key; it
 * is not a reason to drop the key from a listing it demonstrably belongs to.
 *
 * @param replies - The pipeline's replies, or `null` when it answered none.
 * @param index - The slot to read.
 * @returns The value, or `null` when absent or errored.
 */
function replyAt(replies: PipelineReply[] | null, index: number): unknown {
  // `.at` rather than a computed index: the same read without an object-injection sink.
  const slot = replies?.at(index)
  if (!slot || slot[0] !== null) {
    return null
  }
  return slot[1]
}

/**
 * Reads a `ZRANGE ... WITHSCORES` reply into members and scores.
 *
 * **Two wire shapes, both real.** ioredis 6 defaults to RESP3, where a
 * with-scores reply arrives as an array of `[member, score]` pairs; under RESP2
 * (and under `replyMapping: 'legacy'` for the typed commands) the same reply is
 * a flat alternating sequence. This was measured against a real server — the
 * flat shape alone passed a unit suite and produced `member: "z1,1"` against
 * Redis, because `String(['z1','1'])` is `'z1,1'`.
 *
 * An unpaired trailing element in the flat shape is dropped rather than given an
 * invented score.
 *
 * @param reply - Whatever the server answered.
 * @param limit - Most members to return.
 * @returns The paired members and whether the reply was returned whole; a reply that is not a list
 *   holds none and is never whole.
 */
function readScoredMembers(
  reply: unknown,
  limit: number
): { members: { member: string; score: string }[]; isComplete: boolean } {
  if (!Array.isArray(reply)) {
    return { members: [], isComplete: false }
  }
  const members: { member: string; score: string }[] = []
  let pairCount = 0
  let pendingMember: string | null = null

  for (const element of reply) {
    if (Array.isArray(element)) {
      // RESP3: the element IS the pair.
      const [member, score] = element
      pairCount += 1
      if (members.length < limit) {
        members.push({ member: String(member), score: String(score) })
      }
      continue
    }
    // RESP2: alternating member, score. Paired by walking rather than by index,
    // so there is no unreachable bounds fallback to test.
    if (pendingMember === null) {
      pendingMember = String(element)
      continue
    }
    pairCount += 1
    if (members.length < limit) {
      members.push({ member: pendingMember, score: String(element) })
    }
    pendingMember = null
  }
  return { members, isComplete: members.length === pairCount }
}

/** Reads the keyspace an administration surface is allowed to see. */
@Injectable()
export class CacheAdminService {
  /**
   * @param cache - Supplies the client. `CacheService.getClient()` refuses
   *   cluster mode, so this surface inherits that rule rather than restating it.
   * @param options - The resolved administration options.
   * @param connections - Resolves the connection a scope names. Absent only when a service is
   *   built by hand over scopes that name none; a scope that names one then fails closed.
   */
  constructor(
    @Inject(CacheService) private readonly cache: IRedisReaderSource,
    @Inject(BYMAX_CACHE_ADMIN_OPTIONS) private readonly options: ResolvedAdminOptions,
    @Optional()
    @Inject(AdminConnectionRegistry)
    private readonly connections?: AdminConnectionRegistry
  ) {}

  /**
   * Returns the declared scopes.
   *
   * **Never touches the connection**, and that is a property rather than an
   * accident of the current implementation. A surface reads this to decide what
   * it may offer at all, so it must answer during an outage — an operator whose
   * cache is down is exactly the person who needs to be told what the inspector
   * covers. The tempting change is a liveness check to make the list "more
   * accurate"; it would turn a declaration into a measurement, and a scope that
   * vanished during an outage reads as a scope that was removed.
   *
   * @returns The allowlist in declaration order, each scope with the connection it is read through
   *   and without the provider token behind it.
   */
  listScopes(): readonly ListedScope[] {
    return this.options.scopes.map((scope) => ({
      id: scope.id,
      label: scope.label,
      pattern: scope.pattern,
      isReadable: scope.isReadable,
      origin: scope.origin,
      ...(scope.isWritable === undefined ? {} : { isWritable: scope.isWritable }),
      ...(scope.connectionLabel === undefined ? {} : { connectionLabel: scope.connectionLabel }),
      connectionId: scope.connectionLabel ?? DEFAULT_CONNECTION_ID
    }))
  }

  /**
   * Lists one page of the keys in a scope.
   *
   * The page may carry slightly MORE than `scanLimit` entries: the limit stops
   * the scan loop, and the batch that crosses it is kept whole rather than
   * trimmed, because the cursor has already moved past those keys and trimming
   * would drop them from every subsequent page too. A request also stops after
   * `scanRoundsLimit` round trips, so a scope that matches few keys cannot walk the
   * whole keyspace in one call: the page is then incomplete, possibly empty, and
   * carries the cursor to continue from.
   *
   * @param scopeId - The scope a caller named.
   * @param listOptions - Cursor and whether to measure sizes.
   * @returns The page, with the sample it read and whether it reached the end.
   * @throws {CacheException} `SCOPE_NOT_FOUND` for an undeclared id, or
   *   `UNSUPPORTED_IN_CLUSTER` in cluster mode.
   */
  async listKeys(scopeId: string, listOptions: ListKeysOptions = {}): Promise<KeyspacePage> {
    // Validated before any command is sent: a refused filter never reaches Redis.
    const filters = readFilters(listOptions)
    const scope = findScope(this.options.scopes, scopeId)
    const client = this.scanClientOf(scope)
    const limit = this.options.scanLimit
    const rounds = this.options.scanRoundsLimit

    const scan = await scanScope(
      client,
      scope.pattern,
      listOptions.cursor ?? SCAN_END_CURSOR,
      filters.type,
      { keyLimit: limit, rounds, count: limit }
    )

    // Everything collected is returned, deliberately: `SCAN` hands back whole
    // batches and the cursor has already moved past them, so trimming the tail
    // to hit an exact page size would drop keys that no later page can reach —
    // silent loss in the one screen whose job is to say what is there. The limit
    // therefore stops the LOOP rather than cutting the result, and the final
    // batch may overshoot it by up to one batch.
    const isComplete = scan.cursor === SCAN_END_CURSOR
    const includeSize = listOptions.includeSize === true
    const described = await pinned(this.describeAll(client, scan.keys, includeSize))
    const entries = filterByExpiry(described, filters.expiry)

    return {
      scopeId: scope.id,
      entries,
      sampledCount: entries.length,
      scannedCount: described.length,
      filters,
      sampledBytes: includeSize ? sumMeasured(entries) : null,
      isComplete,
      scanLimit: limit,
      scanRoundsLimit: rounds,
      cursor: isComplete ? null : scan.cursor
    }
  }

  /**
   * Counts the keys of a scope with `SCAN` alone.
   *
   * Sends no `TYPE`, `TTL` or `MEMORY USAGE`, stops after `scanRoundsLimit` round trips and returns
   * the cursor to continue from: the caller adds the counts of the pages it asked for. Keys the scan
   * returned more than once inside this call are counted once. It never returns a key name, and it
   * counts a scope that withholds values as readily as one that does not, as listing already shows
   * the names of both.
   *
   * @param scopeId - The scope a caller named.
   * @param countOptions - Cursor and type filter.
   * @returns This call's count, whether the scope was exhausted and the cursor to continue from.
   * @throws {CacheException} `INVALID_QUERY` for a `type` outside the closed set, `SCOPE_NOT_FOUND`
   *   for an undeclared id, or `UNSUPPORTED_IN_CLUSTER` in cluster mode.
   */
  async countKeys(scopeId: string, countOptions: CountKeysOptions = {}): Promise<ScopeCount> {
    const type = readTypeFilter(countOptions.type)
    const scope = findScope(this.options.scopes, scopeId)
    const client = this.scanClientOf(scope)
    const rounds = this.options.scanRoundsLimit
    const scan = await scanScope(
      client,
      scope.pattern,
      countOptions.cursor ?? SCAN_END_CURSOR,
      type,
      { keyLimit: Infinity, rounds, count: this.options.scanLimit }
    )
    const isComplete = scan.cursor === SCAN_END_CURSOR
    return {
      scopeId: scope.id,
      count: new Set(scan.keys).size,
      isComplete,
      cursor: isComplete ? null : scan.cursor,
      scanRoundsLimit: rounds
    }
  }

  /**
   * Describes one key without reading its value.
   *
   * Works on an unreadable scope: only the value is withheld, never the
   * description. {@link KeyDetail.isReadable} lets a surface disable the reveal
   * rather than discovering the refusal by attempting it.
   *
   * @param scopeId - The scope a caller named.
   * @param key - The key, which must belong to that scope.
   * @returns The key's type, remaining life, and whether its value may be read.
   * @throws {CacheException} `INVALID_KEY`, `SCOPE_NOT_FOUND` or `KEY_NOT_IN_SCOPE`.
   */
  async describeKey(scopeId: string, key: string): Promise<KeyDetail> {
    const scope = this.resolve(scopeId, key)
    const client = this.clientOf(scope)
    const [type, ttl] = await pinned(awaitAll<unknown>([client.type(key), client.ttl(key)]))
    return {
      scopeId: scope.id,
      key,
      type: readKeyType(type),
      ttl: readKeyTtl(ttl),
      sizeBytes: null,
      isReadable: this.withholder(scope, key) === undefined
    }
  }

  /**
   * Reads a key's value, or explains why it will not.
   *
   * @param scopeId - The scope a caller named.
   * @param key - The key, which must belong to that scope.
   * @param context - Who asks. Ignored unless an `audit` sink is configured, in which case it is
   *   required: the call is recorded, and a revealed value is released only once the sink has
   *   accepted the record.
   * @returns The value, a refusal carrying the scope's `origin`, or `missing`.
   * @throws {CacheException} `INVALID_KEY`, `SCOPE_NOT_FOUND` or `KEY_NOT_IN_SCOPE`;
   *   `AUDIT_ACTOR_REQUIRED` when a sink is configured and no actor is named, before anything is
   *   read; `AUDIT_FAILED` when the sink refuses a revealed value, which is discarded.
   */
  async revealValue(
    scopeId: string,
    key: string,
    context?: CacheAdminRevealContext
  ): Promise<RevealResult> {
    const sink = this.options.audit
    if (sink === undefined) {
      return await this.revealUnaudited(scopeId, key)
    }
    const actor = requireActor(context)
    return await recordReveal(
      sink,
      actor,
      scopeId,
      await this.revealUnaudited(scopeId, key),
      this.options.auditTimeoutMs
    )
  }

  /**
   * Reads a key's value without recording the read.
   *
   * @param scopeId - The scope a caller named.
   * @param key - The key, which must belong to that scope.
   * @returns The value, a refusal carrying the scope's `origin`, or `missing`.
   */
  private async revealUnaudited(scopeId: string, key: string): Promise<RevealResult> {
    const scope = this.resolve(scopeId, key)
    // Refused BEFORE any read. Fetching the value and discarding it would have
    // already pulled the secret into this process.
    const withholder = this.withholder(scope, key)
    if (withholder !== undefined) {
      return { status: 'withheld', key, scopeId: withholder.id, origin: withholder.origin }
    }
    const client = this.clientOf(scope)
    const rawType = await pinned(client.type(key))
    if (rawType === TYPE_NONE) {
      return { status: 'missing', key }
    }
    const type = readKeyType(rawType)
    const value = await pinned(this.readValue(client, key, type))
    return value === null ? { status: 'missing', key } : { status: 'revealed', key, type, value }
  }

  /**
   * Finds the scope that withholds a key's value, deny winning over allow.
   *
   * A key may fall under several scopes (`app:*` and `app:secrets:*`). Its value is readable only
   * when every scope that matches it is, so naming the broader readable scope cannot reach into a
   * withheld one nested inside it.
   *
   * @param named - The scope the caller named.
   * @param key - The key, already confirmed to belong to `named`.
   * @returns The scope that withholds the value, or `undefined` when none does.
   */
  private withholder(named: CacheScope, key: string): CacheScope | undefined {
    // Only scopes on the same connection compete: a pattern on another Redis names other keys.
    return named.isReadable
      ? this.options.scopes.find(
          (scope) =>
            !scope.isReadable &&
            this.sourceOf(scope) === this.sourceOf(named) &&
            isKeyInScope(scope.pattern, key)
        )
      : named
  }

  /**
   * Gives the provider a scope is read through.
   *
   * Two scopes compete for a key only when this is the same provider for both, however each was
   * declared: a token and no token, or two tokens, can resolve to one provider. Without the
   * registry no named connection resolves, so they all count as one and a deny is never skipped.
   *
   * @param scope - A declared scope.
   * @returns The module's cache, the scope's resolved provider, or `undefined` with no registry.
   */
  private sourceOf(scope: CacheScope): IRedisReaderSource | undefined {
    return scope.connection === undefined
      ? this.cache
      : this.connections?.connectionOf(scope).source
  }

  /**
   * Gives the client a scope is read through.
   *
   * @param scope - A declared scope.
   * @returns The guarded client of the scope's connection, the cache module's by default.
   * @throws {CacheException} `INVALID_SCOPE` when the scope names a connection and this service was
   *   built without the registry that resolves it, so it never reads another connection's keys, or
   *   when the client prefixes its keys.
   */
  private clientOf(scope: CacheScope): IRedisReader {
    const source = this.sourceOf(scope)
    if (source === undefined) {
      throw new CacheException(CACHE_ERROR_CODES.INVALID_SCOPE, { reason: 'connection_unresolved' })
    }
    return refuseKeyPrefix(guardClient(source.getClient()))
  }

  /**
   * Gives the client for a `SCAN`, refusing a cluster's.
   *
   * @param scope - A declared scope.
   * @returns The guarded client.
   * @throws {CacheException} `UNSUPPORTED_IN_CLUSTER` for a dedicated connection that is a cluster.
   */
  private scanClientOf(scope: CacheScope): IRedisReader {
    const client = this.clientOf(scope)
    if (scope.connection !== undefined && isClusterClient(client)) {
      throw new CacheException(CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER, { operation: 'scan' })
    }
    return client
  }

  /**
   * Resolves a scope and confirms the key belongs to it.
   *
   * The membership check is the reason scope patterns are restricted to a
   * literal prefix: it makes this decidable exactly, rather than by a matcher
   * that could be more permissive than the server's.
   *
   * @param scopeId - The scope a caller named.
   * @param key - The key a caller named.
   * @returns The resolved scope.
   * @throws {CacheException} `INVALID_KEY`, `SCOPE_NOT_FOUND` or `KEY_NOT_IN_SCOPE`.
   */
  private resolve(scopeId: string, key: string): CacheScope {
    // Redis stores an unpaired surrogate as U+FFFD, so such a key would be read as another key and
    // could slip past a deny scope written with a literal U+FFFD. The key is not echoed.
    if (UNPAIRED_SURROGATE.test(key)) {
      throw new CacheException(CACHE_ERROR_CODES.INVALID_KEY, { reason: 'ill_formed_key' })
    }
    const scope = findScope(this.options.scopes, scopeId)
    if (!isKeyInScope(scope.pattern, key)) {
      throw new CacheException(CACHE_ERROR_CODES.KEY_NOT_IN_SCOPE, { scopeId: scope.id, key })
    }
    return scope
  }

  /**
   * Describes every key on a page, in batches bounded by command count.
   *
   * The bound is in commands rather than keys because that is the resource
   * actually spent: describing a key costs two commands, or three when sized,
   * and Redis works through a flush single-threaded while every other client
   * waits. At least one key goes per batch, so a limit below one key's cost
   * still makes progress instead of dividing to nothing.
   *
   * @param client - The reader.
   * @param keys - The page's keys.
   * @param includeSize - Whether to add `MEMORY USAGE`.
   * @returns One entry per key, in page order.
   */
  private async describeAll(
    client: IRedisReader,
    keys: readonly string[],
    includeSize: boolean
  ): Promise<KeyEntry[]> {
    const perKey = DESCRIBE_COMMANDS_PER_KEY + (includeSize ? SIZING_COMMANDS_PER_KEY : 0)
    const chunkSize = Math.max(1, Math.floor(this.options.commandBatchLimit / perKey))
    const entries: KeyEntry[] = []

    for (let start = 0; start < keys.length; start += chunkSize) {
      const chunk = keys.slice(start, start + chunkSize)
      const pipeline = client.pipeline()
      for (const key of chunk) {
        pipeline.type(key).ttl(key)
        if (includeSize) {
          pipeline.memory('USAGE', key)
        }
      }
      const replies = await pinned(pipeline.exec())
      chunk.forEach((key, index) => {
        const base = index * perKey
        entries.push({
          key,
          type: readKeyType(replyAt(replies, base)),
          ttl: readKeyTtl(replyAt(replies, base + 1)),
          sizeBytes: includeSize ? readSizeBytes(replyAt(replies, base + 2)) : null
        })
      })
    }
    return entries
  }

  /**
   * Reads a string with one ranged read of four bytes per character of the limit.
   *
   * @param client - The reader.
   * @param key - The key to read.
   * @returns The value cut to `revealStringLimit`, or `null` when the key vanished between reads.
   */
  private async readString(client: IRedisReader, key: string): Promise<RevealedValue | null> {
    const limit = this.options.revealStringLimit
    const bytes = limit * REVEAL_BYTES_PER_CHARACTER
    const reply = await pinned(client.call('GETRANGE', key, 0, bytes))
    const value = typeof reply === 'string' ? reply : ''
    // An empty answer is both a string that is empty and a key that is gone, and the key was there a
    // moment ago, so the type is asked again to tell them apart.
    if (value === '' && (await pinned(client.type(key))) === TYPE_NONE) {
      return null
    }
    let capped = value.slice(0, limit)
    // A cut that lands between the two halves of a surrogate pair leaves a lone high surrogate, which is
    // not text; it is dropped, only when something was cut.
    if (capped.length < value.length && isHighSurrogate(capped.charCodeAt(capped.length - 1))) {
      capped = capped.slice(0, -1)
    }
    return {
      kind: 'string',
      value: capped,
      // The range is inclusive, so a reply cut by it holds more than `bytes` bytes, which is more than
      // `limit` UTF-16 units since a unit takes at most three bytes, so the length check alone tells a cut value.
      isComplete: capped.length === value.length
    }
  }

  /**
   * Reads a value according to its Redis type, truncating to the configured caps.
   *
   * @param client - The reader.
   * @param key - The key to read.
   * @param type - The key's type.
   * @returns The value, or `null` when the key vanished between reads.
   */
  private async readValue(
    client: IRedisReader,
    key: string,
    type: RedisKeyType
  ): Promise<RevealedValue | null> {
    switch (type) {
      case 'string':
        return await pinned(this.readString(client, key))
      case 'hash':
        return await pinned(this.readHash(client, key))
      case 'set':
        return await pinned(this.readSet(client, key))
      case 'list':
        return await pinned(this.readList(client, key))
      case 'zset':
        return await pinned(this.readSortedSet(client, key))
      default:
        return { kind: 'unsupported', type }
    }
  }

  /** Reads a hash with `HSCAN`; `null` when it is gone. */
  private async readHash(client: IRedisReader, key: string): Promise<RevealedValue | null> {
    const limit = this.options.revealLimit
    const { entries, isComplete } = await pinned(
      scanUpTo(limit, (cursor) => client.call('HSCAN', key, cursor, 'COUNT', limit), true)
    )
    if (isGone(entries.length, isComplete)) {
      return null
    }
    return {
      kind: 'hash',
      // `field`, not `name`: Redis's own vocabulary for a hash is field/value
      // (`HSET key field value`, `HDEL key field`). A generic `name` loses the
      // domain term in the one place a reader would check it against the
      // server's documentation.
      fields: entries.map(([field, value]) => ({ field, value })),
      isComplete
    }
  }

  /** Reads a set with `SSCAN`; `null` when it is gone. */
  private async readSet(client: IRedisReader, key: string): Promise<RevealedValue | null> {
    const limit = this.options.revealLimit
    const { entries, isComplete } = await pinned(
      scanUpTo(limit, (cursor) => client.call('SSCAN', key, cursor, 'COUNT', limit), false)
    )
    if (isGone(entries.length, isComplete)) {
      return null
    }
    return { kind: 'members', members: entries.map(([member]) => member), isComplete }
  }

  /** Reads a list with one range; `null` when it is gone. */
  private async readList(client: IRedisReader, key: string): Promise<RevealedValue | null> {
    const limit = this.options.revealLimit
    const all = await pinned(client.lrange(key, 0, limit))
    if (isGone(all.length, true)) {
      return null
    }
    const kept = all.slice(0, limit)
    return { kind: 'members', members: kept, isComplete: kept.length === all.length }
  }

  /** Reads a sorted set with one range; `null` when it is gone. */
  private async readSortedSet(client: IRedisReader, key: string): Promise<RevealedValue | null> {
    const limit = this.options.revealLimit
    // Through `call` because ioredis's `zrange` overload set cannot be
    // narrowed to a four-argument signature — see the reader interface.
    const reply = await pinned(client.call('ZRANGE', key, 0, limit, 'WITHSCORES'))
    const { members, isComplete } = readScoredMembers(reply, limit)
    // Only an empty list is a finished read of nothing; a reply that is not a list is an unexpected
    // shape, which reads as no members rather than as a deleted key.
    if (Array.isArray(reply) && isGone(members.length, isComplete)) {
      return null
    }
    return { kind: 'scored', members, isComplete }
  }
}

/**
 * Sums the sizes that were actually measured.
 *
 * Keys the server declined to size contribute nothing rather than zero — the
 * total is a sum over what was measured, not a claim about the rest.
 *
 * @param entries - The described keys.
 * @returns The total measured bytes.
 */
function sumMeasured(entries: readonly KeyEntry[]): number {
  return entries.reduce((total, entry) => total + (entry.sizeBytes ?? 0), 0)
}

/**
 * The connections the administration surface reads through.
 *
 * Layer: admin. A scope may name a provider other than the cache module's own, because keys another
 * package writes can live on another Redis. The provider is resolved once, when the module starts,
 * so a token that names nothing usable stops the boot instead of failing the first request, and a
 * request never builds a lookup from its input: a caller names a scope or a label, and both select
 * what the host declared.
 */
import { Inject, Injectable } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'

import { CACHE_ERROR_CODES, CacheException, CacheService } from '@bymax-one/nest-cache'

import { BYMAX_CACHE_ADMIN_OPTIONS } from '../bymax-cache-admin.constants'
import type { ResolvedAdminOptions } from '../config/resolved-admin-options'
import type { CacheScope } from '../interfaces/cache-scope.interface'
import type { IRedisReader, IRedisReaderSource } from '../interfaces/redis-reader.interface'

/** What a scope without a `connection` reports as its connection. */
export const DEFAULT_CONNECTION_ID = 'default'

/** What a request needs of a connection: its client, and whether that client is a cluster's. */
export interface AdminConnection {
  /** The label an operator names; {@link DEFAULT_CONNECTION_ID} for the cache module's own. */
  readonly id: string
  /** Hands out the client. */
  readonly source: IRedisReaderSource
}

/**
 * Whether a source holds a value that can hand out a client.
 *
 * @param value - What the container resolved.
 * @returns `true` for an object or function with a `getClient` function.
 */
function isReaderSource(value: unknown): value is IRedisReaderSource {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof Reflect.get(value, 'getClient') === 'function'
  )
}

/**
 * Resolves the connections scopes name, once, and answers which one a scope or a label means.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
@Injectable()
export class AdminConnectionRegistry implements OnModuleInit {
  readonly #resolved: { token: unknown; source: IRedisReaderSource }[] = []

  /**
   * @param moduleRef - Looks a provider up by its token, across modules.
   * @param cache - The cache module's own connection, used by every scope that names none.
   * @param options - The validated options, whose scopes carry the tokens.
   */
  constructor(
    @Inject(ModuleRef) private readonly moduleRef: Pick<ModuleRef, 'get'>,
    @Inject(CacheService) private readonly cache: IRedisReaderSource,
    @Inject(BYMAX_CACHE_ADMIN_OPTIONS) private readonly options: ResolvedAdminOptions
  ) {}

  /**
   * Resolves every distinct token a scope names.
   *
   * @throws {CacheException} `INVALID_SCOPE` when a token resolves to nothing, or to something with
   *   no `getClient` function. The details name the scope's position and never the token.
   */
  onModuleInit(): void {
    for (const [index, scope] of this.options.scopes.entries()) {
      if (scope.connection === undefined || this.sourceOf(scope.connection) !== undefined) {
        continue
      }
      this.#resolved.push({
        token: scope.connection,
        source: this.resolve(index, scope.connection)
      })
    }
  }

  /**
   * Gives the connection a scope is read through.
   *
   * @param scope - A declared scope.
   * @returns The scope's own connection, or the cache module's.
   * @throws {CacheException} `INVALID_SCOPE` for a named connection that was never resolved.
   */
  connectionOf(scope: CacheScope): AdminConnection {
    if (scope.connection === undefined) {
      return { id: DEFAULT_CONNECTION_ID, source: this.cache }
    }
    const source = this.sourceOf(scope.connection)
    if (source === undefined) {
      // Never fall back to the cache module's own connection: that would read another Redis's keys.
      throw new CacheException(CACHE_ERROR_CODES.INVALID_SCOPE, { reason: 'connection_unresolved' })
    }
    return { id: scope.connectionLabel ?? scope.id, source }
  }

  /**
   * Gives the connection an operator named by label.
   *
   * @param label - A `connectionLabel` a scope declared, or `undefined` for the cache module's own.
   * @returns The connection.
   * @throws {CacheException} `SCOPE_NOT_FOUND` for a label no scope declared, before any command.
   */
  connectionByLabel(label: string | undefined): AdminConnection {
    if (label === undefined || label === DEFAULT_CONNECTION_ID) {
      return { id: DEFAULT_CONNECTION_ID, source: this.cache }
    }
    const scope = this.options.scopes.find((candidate) => candidate.connectionLabel === label)
    if (scope === undefined) {
      throw new CacheException(CACHE_ERROR_CODES.SCOPE_NOT_FOUND, { reason: 'unknown_connection' })
    }
    return this.connectionOf(scope)
  }

  /**
   * Finds what a token resolved to.
   *
   * @param token - A provider token.
   * @returns The resolved source, or `undefined` before it was resolved.
   */
  private sourceOf(token: unknown): IRedisReaderSource | undefined {
    return this.#resolved.find((entry) => entry.token === token)?.source
  }

  /**
   * Looks one token up.
   *
   * @param index - The position of the scope that names it.
   * @param token - The provider token.
   * @returns The provider.
   */
  private resolve(index: number, token: NonNullable<CacheScope['connection']>): IRedisReaderSource {
    let found: unknown
    let cause: unknown
    try {
      found = this.moduleRef.get(token, { strict: false })
    } catch (error) {
      cause = error
    }
    if (!isReaderSource(found)) {
      throw new CacheException(
        CACHE_ERROR_CODES.INVALID_SCOPE,
        {
          reason: `scopes[${index}].connection does not resolve to a provider with getClient()`,
          option: `scopes[${index}].connection`
        },
        undefined,
        cause
      )
    }
    return found
  }
}

/**
 * Whether a client belongs to a Redis Cluster, which has no `SCAN` over the whole keyspace.
 *
 * @param client - A client a source handed out.
 * @returns `true` when the client says it is a cluster's.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export function isClusterClient(client: IRedisReader): boolean {
  return Reflect.get(client, 'isCluster') === true
}

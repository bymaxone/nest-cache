/**
 * The connection a removal runs on, and the scopes that may veto a key on it.
 *
 * Layer: admin-actions. A key can fall under several scopes. A removal is allowed only when every
 * scope that covers it is writable, so naming a broad writable scope never reaches into a protected
 * region nested inside it. Two connections can reach one Redis keyspace without sharing a provider
 * or a client object, and nothing here can tell, so a scope that is not writable vetoes the key
 * whichever connection it names, unless the host declares its connections disjoint.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'
import { isClusterClient, isKeyInScope } from '@bymax-one/nest-cache/admin'
import type {
  AdminConnectionRegistry,
  CacheScope,
  IRedisReader,
  IRedisReaderSource
} from '@bymax-one/nest-cache/admin'

import type { IRedisEraser } from '../types/removal.types'

/** A client that can scan and unlink: the whole of what a removal sends. */
export type RemovalClient = IRedisReader & IRedisEraser

/** A scope that is not writable, and whether it can cover a key on the connection being used. */
interface Veto {
  readonly pattern: string
  readonly isShared: boolean
}

/** Where a removal runs and what may veto a key there. */
export interface RemovalTarget {
  /** The client of the named scope's connection. */
  readonly redis: RemovalClient
  /** Reports whether a scope that is not writable also covers the key on this connection. */
  readonly isVetoed: (key: string) => boolean
}

/**
 * Whether a client offers `unlink`.
 *
 * @param client - A client a source handed out.
 * @returns `true` when it can unlink.
 */
function canUnlink(client: IRedisReader): client is RemovalClient {
  return typeof Reflect.get(client, 'unlink') === 'function'
}

/**
 * Whether a client rewrites every key it sends, as an ioredis client built with `keyPrefix` does.
 *
 * `SCAN` returns the stored names, so a removal that scanned through such a client would send each
 * name back to be prefixed a second time and `UNLINK` a different key than the one it listed.
 *
 * @param client - A client a source handed out.
 * @returns `true` unless `keyPrefix` is absent or the empty string; any other shape is refused.
 */
function hasKeyPrefix(client: RemovalClient): boolean {
  const options: unknown = Reflect.get(client, 'options')
  const prefix: unknown =
    typeof options === 'object' && options !== null ? Reflect.get(options, 'keyPrefix') : undefined
  return prefix !== undefined && prefix !== ''
}

/**
 * Whether a provider hands out exactly this client.
 *
 * A provider that refuses to give a client under Redis Cluster hands out none, so it is never the
 * client of a connection that was resolved without that refusal.
 *
 * @param source - A provider.
 * @param client - The client of the named scope's connection.
 * @returns `true` when the provider's client is that object.
 * @throws Whatever else the provider's `getClient` throws.
 */
function providesClient(source: IRedisReaderSource, client: unknown): boolean {
  try {
    return source.getClient() === client
  } catch (error) {
    if (
      error instanceof CacheException &&
      error.code === CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER
    ) {
      return false
    }
    throw error
  }
}

/**
 * Resolves the connection of a scope and the scopes that veto keys on it.
 *
 * Nothing falls back to the cache module's own connection: a scope that names a connection the
 * registry cannot resolve answers the same `INVALID_SCOPE` as `./admin`.
 *
 * @param connections - The registry `./admin` resolved the scopes' connections with.
 * @param scopes - Every declared scope.
 * @param named - The scope the caller named.
 * @param operation - The operation, reported when a cluster is refused.
 * @param areConnectionsDisjoint - The host's declaration that connections never share a keyspace;
 *   only then does a scope on another provider and another client leave the key alone.
 * @returns The client and the veto test.
 * @throws {CacheException} `INVALID_SCOPE` for an unresolved connection or a client that cannot
 *   unlink or that prefixes every key; `UNSUPPORTED_IN_CLUSTER` for a cluster.
 */
export function resolveTarget(
  connections: Pick<AdminConnectionRegistry, 'connectionOf'>,
  scopes: readonly CacheScope[],
  named: CacheScope,
  operation: string,
  areConnectionsDisjoint: boolean
): RemovalTarget {
  const { source } = connections.connectionOf(named)
  const client = source.getClient()
  if (isClusterClient(client)) {
    throw new CacheException(CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER, { operation })
  }
  if (!canUnlink(client)) {
    throw new CacheException(CACHE_ERROR_CODES.INVALID_SCOPE, {
      reason: 'connection_cannot_unlink'
    })
  }
  if (hasKeyPrefix(client)) {
    throw new CacheException(CACHE_ERROR_CODES.INVALID_SCOPE, {
      reason: 'connection_has_key_prefix'
    })
  }
  const vetoes: Veto[] = scopes
    .filter((scope) => scope !== named && scope.isWritable !== true)
    .map((scope) => {
      const { source: vetoSource } = connections.connectionOf(scope)
      const isShared =
        !areConnectionsDisjoint || vetoSource === source || providesClient(vetoSource, client)
      return { pattern: scope.pattern, isShared }
    })
  return {
    redis: client,
    isVetoed: (key) => vetoes.some((veto) => veto.isShared && isKeyInScope(veto.pattern, key))
  }
}

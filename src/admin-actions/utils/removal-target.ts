/**
 * The connection a removal runs on, and the scopes that may veto a key on it.
 *
 * Layer: admin-actions. A key can fall under several scopes. A removal is allowed only when every
 * scope that covers it on the same Redis is writable, so naming a broad writable scope never
 * reaches into a protected region nested inside it.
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

/** A scope that is not writable, with the provider and the client it lives on. */
interface Veto {
  readonly pattern: string
  readonly source: IRedisReaderSource
  readonly connection: unknown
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
 * Resolves the connection of a scope and the scopes that veto keys on it.
 *
 * Nothing falls back to the cache module's own connection: a scope that names a connection the
 * registry cannot resolve answers the same `INVALID_SCOPE` as `./admin`.
 *
 * @param connections - The registry `./admin` resolved the scopes' connections with.
 * @param scopes - Every declared scope.
 * @param named - The scope the caller named.
 * @param operation - The operation, reported when a cluster is refused.
 * @returns The client and the veto test.
 * @throws {CacheException} `INVALID_SCOPE` for an unresolved connection or a client that cannot
 *   unlink; `UNSUPPORTED_IN_CLUSTER` for a cluster.
 */
export function resolveTarget(
  connections: Pick<AdminConnectionRegistry, 'connectionOf'>,
  scopes: readonly CacheScope[],
  named: CacheScope,
  operation: string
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
  const vetoes: Veto[] = scopes
    .filter((scope) => scope !== named && scope.isWritable !== true)
    .map((scope) => {
      const { source: vetoSource } = connections.connectionOf(scope)
      return { pattern: scope.pattern, source: vetoSource, connection: vetoSource.getClient() }
    })
  // Two providers can hand out one client, so the same provider is not the only way to share keys.
  return {
    redis: client,
    isVetoed: (key) =>
      vetoes.some(
        (veto) =>
          (veto.source === source || veto.connection === client) && isKeyInScope(veto.pattern, key)
      )
  }
}

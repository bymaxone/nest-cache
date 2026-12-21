/**
 * Copies the options a host supplied for ioredis by property access, from a typed key list.
 *
 * Layer: server. An object spread copies only own enumerable properties, so a group built as a class
 * instance, whose values sit behind prototype getters, would lose them: a getter-backed password or
 * tls would be validated (the validator reads by property access) and then silently dropped, and the
 * client would connect without it. Reading each documented key by property access, and dropping the
 * unset ones, makes what is validated and what the driver gets the same.
 */
import type { ClusterOptions } from 'ioredis'

import { readKey } from '../config/read-key'

type ClusterRedisOptions = NonNullable<ClusterOptions['redisOptions']>

/**
 * Options ioredis declares from 6.1.0 on (`commandTimeoutIncludesOfflineQueue` from 6.2.0), named here
 * so the records below are complete against the newest declarations and still type-check against
 * 6.0.x, which has none of them.
 */
type NewerClusterKey =
  | 'commandTimeoutIncludesOfflineQueue'
  | 'shardedSubscriberHealthCheckInterval'
  | 'subscriberNodeRole'
type NewerNodeKey = 'maintEndpointType' | 'maintRelaxedCommandTimeout' | 'maintRelaxedSocketTimeout'

/**
 * Every key of ioredis `ClusterOptions`. Typed as a complete record, so a key the driver adds fails
 * the type check here instead of being dropped.
 */
export const CLUSTER_OPTION_KEYS: Record<keyof ClusterOptions | NewerClusterKey, 0> = {
  autoPipeliningIgnoredCommands: 0,
  clusterNodeRetryStrategy: 0,
  clusterRetryStrategy: 0,
  commandTimeoutIncludesOfflineQueue: 0,
  dnsLookup: 0,
  enableAutoPipelining: 0,
  enableOfflineQueue: 0,
  enableReadyCheck: 0,
  himportFieldsets: 0,
  keyPrefix: 0,
  lazyConnect: 0,
  maxRedirections: 0,
  natMap: 0,
  redisOptions: 0,
  resolveSrv: 0,
  retryDelayOnClusterDown: 0,
  retryDelayOnFailover: 0,
  retryDelayOnMoved: 0,
  retryDelayOnTryAgain: 0,
  scaleReads: 0,
  scripts: 0,
  shardedSubscriberHealthCheckInterval: 0,
  shardedSubscribers: 0,
  showFriendlyErrorStack: 0,
  slotsRefreshInterval: 0,
  slotsRefreshTimeout: 0,
  subscriberNodeRole: 0,
  useSRVRecords: 0
}

/** Every key of the options a cluster hands to each node, as ioredis declares them. */
export const REDIS_OPTION_KEYS: Record<keyof ClusterRedisOptions | NewerNodeKey, 0> = {
  Connector: 0,
  autoPipeliningIgnoredCommands: 0,
  autoResendUnfulfilledCommands: 0,
  autoResubscribe: 0,
  blockingTimeout: 0,
  blockingTimeoutGrace: 0,
  clientInfoTag: 0,
  commandQueue: 0,
  commandTimeout: 0,
  connectTimeout: 0,
  connectionName: 0,
  db: 0,
  disableClientInfo: 0,
  disconnectTimeout: 0,
  enableAutoPipelining: 0,
  enableReadyCheck: 0,
  enableTLSForSentinelMode: 0,
  failoverDetector: 0,
  family: 0,
  keepAlive: 0,
  keyPrefix: 0,
  lazyConnect: 0,
  maintEndpointType: 0,
  maintRelaxedCommandTimeout: 0,
  maintRelaxedSocketTimeout: 0,
  maxLoadingRetryTime: 0,
  maxRetriesPerRequest: 0,
  monitor: 0,
  name: 0,
  natMap: 0,
  noDelay: 0,
  offlineQueue: 0,
  password: 0,
  preferredSlaves: 0,
  protocol: 0,
  reconnectOnError: 0,
  replyMapping: 0,
  role: 0,
  scripts: 0,
  sentinelCommandTimeout: 0,
  sentinelMaxConnections: 0,
  sentinelPassword: 0,
  sentinelReconnectStrategy: 0,
  sentinelRetryStrategy: 0,
  sentinelTLS: 0,
  sentinelUsername: 0,
  showFriendlyErrorStack: 0,
  socketTimeout: 0,
  stringNumbers: 0,
  tls: 0,
  updateSentinels: 0,
  username: 0
}

/**
 * Sets `key` on `target` as an own, enumerable, writable, configurable property. `defineProperty`, not
 * an assignment: an own `__proto__` key (a config parsed from JSON has one) would otherwise run the
 * inherited setter and give the copy that object as its prototype.
 */
function put(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  })
}

/**
 * Copies a group: the documented keys by property access, unset ones dropped, plus every own
 * enumerable key the list does not name, as given. The union keeps an option a newer ioredis added, or
 * one the installed declarations lag behind, from being lost, where a list alone would drop it.
 *
 * @param source - The group as the host wrote it; may be a class instance.
 * @param keys - The documented keys, as a complete record of the group's type.
 * @returns A plain object holding the set documented keys and the own keys the list does not name.
 */
function copySet<T extends object>(
  source: T | null | undefined,
  keys: Readonly<Record<keyof T, 0>>
): Partial<T> {
  const copy: Partial<T> = Object.create(null) as Partial<T>
  if (source === undefined || source === null) {
    return copy
  }
  // Reflect.get reads through getters and prototypes, like a property access; the key is a typed
  // list entry or an own key of the host's group, never a string the library builds.
  // defineProperty, not an assignment: an own `__proto__` key (a config parsed from JSON has one) would
  // otherwise run the inherited setter and give the copy that object as its prototype.
  for (const key of Object.keys(keys)) {
    const value: unknown = readKey(source, key)
    if (value !== undefined && value !== null) {
      put(copy, key, value)
    }
  }
  for (const key of Object.keys(source)) {
    if (!Object.hasOwn(keys, key)) {
      put(copy, key, Reflect.get(source, key))
    }
  }
  return copy
}

/**
 * Reads a group once: every documented key by property access, set or not, plus every own enumerable
 * key the list does not name. Unlike {@link copyClusterOptions} it keeps `null` and `undefined`, so a
 * check that must tell "unset" from "null" can still do so on the copy.
 *
 * @param source - The group as the host wrote it; may be a class instance.
 * @param keys - The documented keys, as a complete record of the group's type.
 * @returns A plain object holding what each key answered on this one read.
 */
export function readSet<T extends object>(
  source: T,
  keys: Readonly<Partial<Record<keyof T, 0>>>
): Partial<T> {
  const copy: Partial<T> = Object.create(null) as Partial<T>
  for (const key of Object.keys(keys)) {
    put(copy, key, readKey(source, key))
  }
  for (const key of Object.keys(source)) {
    if (!Object.hasOwn(keys, key)) {
      put(copy, key, Reflect.get(source, key))
    }
  }
  return copy
}

/**
 * The `cluster.options` the host supplied, with its `redisOptions`, copied by property access.
 *
 * @param options - The host's `cluster.options`; may be a class instance.
 * @returns A plain copy of the set keys, `redisOptions` included.
 */
export function copyClusterOptions(options: ClusterOptions | null | undefined): ClusterOptions {
  const copy = copySet(options, CLUSTER_OPTION_KEYS)
  return Object.assign(Object.create(null) as ClusterOptions, copy, {
    redisOptions: copySet(options?.redisOptions, REDIS_OPTION_KEYS)
  })
}

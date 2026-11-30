/**
 * Public configuration contracts for `BymaxCacheModule`.
 *
 * Layer: server. Describes every option a consumer passes to `forRoot` /
 * `forRootAsync`, plus the mode-specific connection blocks. ioredis types are
 * re-exported for consumer convenience. See `docs/technical_specification.md`
 * §4 for full semantics.
 */
import type { ConnectionOptions as TlsConnectionOptions } from 'node:tls'

import type {
  DynamicModule,
  ForwardReference,
  InjectionToken,
  OptionalFactoryDependency,
  Type
} from '@nestjs/common'
import type { ClusterNode, ClusterOptions, NatMap, RedisOptions, SentinelAddress } from 'ioredis'

import type { ICacheEvents } from './cache-events.interface'
import type { IScriptDefinition } from './script-definition.interface'
import type { ISerializer } from './serializer.interface'

/**
 * Standalone (single-node) connection settings.
 *
 * Either `url` OR `host` is required. When both are present, `url` wins —
 * discrete fields act as fallback (spec §11.3).
 */
export interface BymaxCacheStandaloneConnection {
  /** `redis://` or `rediss://` (TLS) URL — overrides discrete fields. */
  url?: string
  /** Hostname. Default: `localhost` when neither `url` nor `host` is set is rejected at validation. */
  host?: string
  /** TCP port, an integer from 1 to 65 535. Default: 6379. */
  port?: number
  /** Auth password. Never logged or echoed in events. */
  password?: string
  /** Logical database index, an integer from 0. */
  db?: number
  /** Auth username (Redis 6 ACLs). */
  username?: string
  /** TLS options for `rediss://` or explicit TLS. */
  tls?: TlsConnectionOptions
  /** Default: false (connects on `OnModuleInit`). */
  lazyConnect?: boolean
  /** Default: 10_000 ms. */
  connectTimeout?: number
  /** Default: 5_000 ms. */
  commandTimeout?: number
  /**
   * Default: 3. An integer from 0. `null` is refused: it means "retry without limit", which would
   * leave only `commandTimeout` to bound a command during an outage. `NaN`, an infinity, a fraction
   * or a string is refused as well.
   */
  maxRetriesPerRequest?: number
  /** Default: true. */
  enableReadyCheck?: boolean
  /** Default: false — fail fast instead of queueing. */
  enableOfflineQueue?: boolean
  /** Default: `(times) => Math.min(times * 50, 2000)`. */
  retryStrategy?: (times: number) => number | null | void
  /** Default: reconnects only on `READONLY` (replica failover). */
  reconnectOnError?: (err: Error) => boolean | 1 | 2
  /**
   * TCP keep-alive delay in ms. Default: 30_000. An integer from 1: `0` is refused because the socket
   * reads it as the operating system's own delay, which loses the probe.
   */
  keepAlive?: number
  /** Disable Nagle's algorithm. */
  noDelay?: boolean
  /** IP stack family. */
  family?: 4 | 6
  /**
   * `'disabled'` stops the client from asking the server for maintenance notifications (Redis Smart
   * Client Handoffs), which ioredis does from 6.1.0 on a RESP3 connection. Unset keeps the default of
   * ioredis, which is `'auto'` from 6.1.0; 6.0.0 has no such feature and ignores the option.
   * Standalone and sentinel modes only: ioredis disables it on every cluster node.
   */
  maintNotifications?: 'auto' | 'disabled'
  /**
   * The command timeout in ms while the server announces a maintenance window: ioredis uses the larger
   * of this and `commandTimeout`. Unset keeps the default of ioredis, which is 10 000 from 6.1.0; 6.0.0
   * has no such feature and ignores the option. `NaN`, an infinity and a value above 2^31-1 are
   * refused, because the timer would fire after 1 ms; a value that is not a number is refused for its
   * type. Standalone and sentinel modes only: a cluster takes it from `cluster.options.redisOptions`,
   * which is checked the same way.
   */
  maintRelaxedCommandTimeout?: number
  /**
   * The socket timeout in ms while the server announces a maintenance window: ioredis uses the larger
   * of this and its `socketTimeout`, which the library leaves unset, so this value applies as it is.
   * Default, range and modes as for `maintRelaxedCommandTimeout`.
   */
  maintRelaxedSocketTimeout?: number
}

/** Sentinel-mode connection settings. Required when `mode === 'sentinel'`. */
export interface BymaxCacheSentinelConnection {
  /** Sentinel addresses to query for the current master. */
  sentinels: SentinelAddress[]
  /** Master group name configured in the sentinels. */
  name: string
  /** Password for the sentinel nodes themselves. */
  sentinelPassword?: string
  /** Password for the data nodes. */
  password?: string
  /**
   * Connect to the master or a replica.
   * @remarks `'replica'` is the current Redis 7 terminology; `'slave'` is still
   * accepted by ioredis 5 at the wire level for backwards compatibility but
   * should be avoided in new code. Both values are accepted here and normalised
   * to the ioredis wire value internally.
   */
  role?: 'master' | 'replica' | 'slave'
  /**
   * Rewrites the master/replica addresses the sentinels announce. Needed when the
   * sentinels report addresses that are not reachable as-is from the client —
   * e.g. a NAT'd Docker/Kubernetes network where the announced internal IP must
   * be translated to a published host. Maps `'<announced-host>:<port>'` to the
   * reachable `{ host, port }`.
   */
  natMap?: NatMap
}

/** Cluster-mode connection settings. Required when `mode === 'cluster'`. */
export interface BymaxCacheClusterConnection {
  /** Seed nodes for cluster discovery. */
  nodes: ClusterNode[]
  /**
   * ioredis cluster options. Unset, the client fails fast like the other modes: `enableOfflineQueue`
   * false and `redisOptions` of `connectTimeout` 10 000 ms, `commandTimeout` 5 000 ms and
   * `maxRetriesPerRequest` 3. Anything set here wins over those.
   */
  options?: ClusterOptions
}

/** How `prefix` and `id` are joined into a key; see {@link BymaxCacheModuleOptions.keyEscaping}. */
export type KeyEscaping = 'legacy' | 'strict'

/**
 * Synchronous configuration for `BymaxCacheModule.forRoot()`.
 *
 * @see `docs/technical_specification.md` §4 for full semantics.
 */
export interface BymaxCacheModuleOptions {
  /** Connection mode. Default: `'standalone'`. */
  mode?: 'standalone' | 'sentinel' | 'cluster'
  /** Standalone connection block (used when `mode === 'standalone'`). */
  connection?: BymaxCacheStandaloneConnection
  /** Sentinel connection block (used when `mode === 'sentinel'`). */
  sentinel?: BymaxCacheSentinelConnection
  /** Cluster connection block (used when `mode === 'cluster'`). */
  cluster?: BymaxCacheClusterConnection
  /** Global namespace prefix applied to every key. Default: `'app'`. */
  namespace?: string
  /** Separator between namespace/prefix/id segments. Default: `':'`. */
  keySeparator?: string
  /**
   * How `prefix` and `id` are joined into a key. Default: `'legacy'`.
   *
   * - `'legacy'` joins them as given, so `('a', 'b:c')` and `('a:b', 'c')` name one key.
   * - `'strict'` escapes each part (`%`, the separator, glob metacharacters in the prefix, unpaired
   *   surrogates), so no two distinct tuples share a key. A part holding none of those keeps its key.
   *   A separator containing `%` is rejected under `'strict'`.
   *
   * Every instance sharing a Redis must use one mode: two modes compose different keys for a part
   * that holds a separator or `%`.
   */
  keyEscaping?: KeyEscaping
  /** Custom serializer. Default: `JsonSerializer`. */
  serializer?: ISerializer
  /** Connection lifecycle event hooks — plug a logger or metrics sink here. */
  events?: ICacheEvents
  /** Graceful shutdown timeout in ms. Default: 5000. */
  shutdownTimeoutMs?: number
  /**
   * The most Pub/Sub handler executions in flight at once across the whole subscriber, an integer from 1.
   * An execution covers decoding, validating and running the handler for one message. Default: unset,
   * which bounds nothing. Messages that arrive while every slot is taken wait in arrival order, up to
   * {@link BymaxCacheModuleOptions.pubsubMaxQueuedMessages}. One slow channel can hold every slot and
   * delay the others, and a handler that never settles keeps its slot for good.
   */
  pubsubMaxConcurrentHandlers?: number
  /**
   * How many Pub/Sub executions may wait for a slot, an integer from 0. A message that finds no slot
   * and no room is dropped, not retried, and reported as an `error` event with
   * `reason: 'handler_queue_full'`. Default: unset, which bounds the queue by nothing. Requires
   * {@link BymaxCacheModuleOptions.pubsubMaxConcurrentHandlers}.
   */
  pubsubMaxQueuedMessages?: number
  /**
   * Allows `flushNamespace()` to run even when `NODE_ENV` is `production` (trimmed, any letter case).
   * Default: false. SAFETY: leave false in real production environments.
   */
  allowFlushInProduction?: boolean
  /**
   * Register the module as global. Default: true.
   *
   * @remarks Read by {@link BymaxCacheModule.forRoot}. For `forRootAsync` the
   * `global` flag is decided synchronously — before the async factory resolves —
   * so pass `isGlobal` at the `forRootAsync({ isGlobal, ... })` call site; an
   * `isGlobal` returned from inside the async `useFactory` has no effect.
   */
  isGlobal?: boolean
  /** Lua scripts pre-registered at module init. */
  scripts?: readonly IScriptDefinition[]
}

/**
 * Async configuration for `BymaxCacheModule.forRootAsync()`.
 * Standard NestJS dynamic-module async options shape.
 *
 * @remarks The recommended async-registration contract: a `useFactory` returning
 * the module options. `forRootAsync`'s parameter is the builder-generated
 * async-options type — a superset that also accepts NestJS's `useClass` /
 * `useExisting` provider strategies — so this curated interface documents the
 * common `useFactory` path most consumers use rather than redefining it.
 */
export interface BymaxCacheModuleAsyncOptions {
  /** Modules to import so the factory can inject their providers. */
  imports?: Array<Type | DynamicModule | ForwardReference>
  /** Providers to inject into `useFactory`. */
  inject?: Array<InjectionToken | OptionalFactoryDependency>
  /** Factory returning the resolved module options. */
  useFactory: (...args: unknown[]) => Promise<BymaxCacheModuleOptions> | BymaxCacheModuleOptions
  /** Register the module as global. Default: true. */
  isGlobal?: boolean
}

/** Re-export ioredis types for consumer convenience. */
export type { ClusterNode, ClusterOptions, RedisOptions, SentinelAddress }

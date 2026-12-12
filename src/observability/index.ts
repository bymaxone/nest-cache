/**
 * Public API of the `@bymax-one/nest-cache/observability` subpath.
 *
 * Publishes the cache connections' lifecycle, its operations, Pub/Sub backlog and drops on the
 * application's `@prometheus-io/client` registry, reports its reachability to the readiness endpoint,
 * and writes its log events, through `@bymax-one/nest-core`'s contracts and the Nest logger.
 * `@bymax-one/nest-core` and `@prometheus-io/client` are optional peers, and this is the only entry that
 * loads either: `.`, `./admin` and `./shared` stay free of them.
 *
 * The library owns the semantics of its own events (two roles, six events, an `error` carrying a
 * `reason` that is not a socket failure), so an application wires this in instead of copying them.
 */
export { CacheConnectionMetrics } from './cache-connection-metrics'
export { CacheConnectionTally } from './connection-tally'
export type { CacheConnectionTallyOptions } from './connection-tally'
export { CacheHealthIndicator, CACHE_HEALTH_INDICATOR_NAME } from './cache-health-indicator'
export { CacheObservability } from './cache-observability'
export type { CacheObservabilityLogger, CacheObservabilityOptions } from './cache-observability'
export { CacheOperationMetrics } from './cache-operation-metrics'
export { combineCacheEvents } from './combine-cache-events'
export {
  CACHE_CONNECTION_TALLY,
  CACHE_EVENTS_METRIC,
  CACHE_LOG_EVENTS,
  CACHE_OBSERVABILITY,
  CACHE_OPERATIONS_METRIC,
  CACHE_PUBSUB_DROPPED_METRIC,
  CACHE_PUBSUB_QUEUED_METRIC,
  CACHE_READY_METRIC
} from './constants'

/**
 * Names, closed sets and tokens of the observability surface.
 *
 * Layer: observability. The metric names and the log event codes are a public contract: dashboards
 * and alerts are written against them, so they change only with a release that says so. The label
 * values come from the closed sets below, so no event can mint a series without bound.
 */
import type { CacheOperationName, CacheOperationOutcome } from '@bymax-one/nest-cache/shared'

/** Counter of connection lifecycle events, labelled by role and event. */
export const CACHE_EVENTS_METRIC = 'bymax_cache_connection_events_total'

/** Gauge of whether each connection is currently ready, labelled by role. */
export const CACHE_READY_METRIC = 'bymax_cache_connection_ready'

/** Label naming which connection an observation belongs to. */
export const ROLE_LABEL = 'role'

/** Label naming the lifecycle event on the counter. */
export const EVENT_LABEL = 'event'

/** Injection token for the {@link CacheConnectionTally} the contributor publishes. */
export const CACHE_CONNECTION_TALLY = Symbol('CACHE_CONNECTION_TALLY')

/** Counter of cache commands, labelled by command and how it ended. */
export const CACHE_OPERATIONS_METRIC = 'bymax_cache_operations_total'

/** Gauge of the Pub/Sub messages waiting for a handler slot. */
export const CACHE_PUBSUB_QUEUED_METRIC = 'bymax_cache_pubsub_queued'

/** Counter of the Pub/Sub messages dropped because every slot and the whole queue were taken. */
export const CACHE_PUBSUB_DROPPED_METRIC = 'bymax_cache_pubsub_dropped_total'

/** Label naming the command on the operations counter. */
export const OPERATION_LABEL = 'operation'

/** Label naming how the command ended on the operations counter. */
export const OUTCOME_LABEL = 'outcome'

/** Injection token for the {@link CacheObservability} the contributor publishes. */
export const CACHE_OBSERVABILITY = Symbol('CACHE_OBSERVABILITY')

/**
 * Every command name an operation counter may carry, as a complete record: a name added to
 * `CacheOperationName` fails the type check here until it is listed. Only the keys are read; each value is a placeholder.
 */
export const CACHE_OPERATION_NAMES: Readonly<Record<CacheOperationName, 0>> = {
  get: 0,
  getRaw: 0,
  set: 0,
  setRaw: 0,
  setNx: 0,
  del: 0,
  delMany: 0,
  exists: 0,
  incr: 0,
  decr: 0,
  expire: 0,
  ttl: 0,
  persist: 0,
  mget: 0,
  mset: 0,
  hget: 0,
  hset: 0,
  hgetall: 0,
  hdel: 0,
  sadd: 0,
  srem: 0,
  smembers: 0,
  sismember: 0,
  scard: 0,
  keys: 0,
  scan: 0,
  flushNamespace: 0,
  eval: 0,
  rateLimitHit: 0,
  rateLimitClear: 0,
  isHealthy: 0,
  ping: 0,
  info: 0
}

/** Every outcome an operation counter may carry, as a complete record. */
export const CACHE_OPERATION_OUTCOMES: Readonly<Record<CacheOperationOutcome, 0>> = {
  hit: 0,
  miss: 0,
  ok: 0,
  error: 0
}

/**
 * Returns `value` unchanged, typed as an `as const` assertion would type it: an object with each
 * value's literal type and every key read-only. Stryker does not mutate an expression under a type
 * assertion, so the table below calls this instead, which leaves its values open to mutation.
 *
 * @param value - The constant.
 * @returns The same value.
 */
function literal<const T>(value: T): T {
  return value
}

/**
 * The code of every log event the library writes, as the `event` field of an object message.
 *
 * One code per connection or Pub/Sub event the library already reports, and one for the failure of a
 * host hook; the README lists the level, the moment and the fields of each.
 */
export const CACHE_LOG_EVENTS = literal({
  connect: 'CACHE_CONNECT',
  ready: 'CACHE_READY',
  close: 'CACHE_CLOSE',
  reconnecting: 'CACHE_RECONNECTING',
  end: 'CACHE_END',
  connectionError: 'CACHE_CONNECTION_ERROR',
  forcedDisconnect: 'CACHE_FORCED_DISCONNECT',
  handlerError: 'CACHE_HANDLER_ERROR',
  pubsubDropped: 'CACHE_PUBSUB_DROPPED',
  hookFailed: 'CACHE_HOOK_FAILED'
})

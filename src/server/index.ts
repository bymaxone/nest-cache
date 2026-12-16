/**
 * Public API of the `@bymax-one/nest-cache` (server) subpath.
 *
 * The NestJS-facing surface: the dynamic module, the connection manager, the
 * key builder, the typed cache service, the default serializer, the Pub/Sub
 * and Lua script services, the public contracts, DI tokens, and errors.
 */

// Module
export { BymaxCacheModule } from './bymax-cache.module'
export { BYMAX_CACHE_CAPABILITIES, CacheCapabilitiesContributor } from './bymax-cache.capabilities'
export type {
  CacheCapabilityContribution,
  CacheCapabilityContributor,
  CacheCapabilityEntry
} from './bymax-cache.capabilities'

// Services / managers
export { ConnectionManager } from './connection/connection.manager'
export { createConnectionManager } from './connection/create-connection-manager'
export { KeyBuilder } from './utils/key-builder'

// Shared with the `./admin` subpath, which is a separate bundle that imports this package by name.
// Marked `@internal`: the build strips it from the declarations, so it is not part of the public API.
/** @internal */
export { guardClient } from './utils/guard-client'
export { absorbCall, awaitAll, onRejection, pinned, settleWithin } from './utils/settle'
export type { Settlement } from './utils/settle'

// Cache service + default serializer
export { CacheService } from './services/cache.service'
export { JsonSerializer } from './utils/json-serializer'

// Pub/Sub + Lua script manager
export { PubSubService } from './services/pubsub.service'
export type { Unsubscribe } from './services/pubsub.service'
export { ScriptManagerService } from './services/script-manager.service'

// Interfaces / contracts
export type {
  BymaxCacheClusterConnection,
  BymaxCacheModuleAsyncOptions,
  BymaxCacheModuleOptions,
  BymaxCacheSentinelConnection,
  BymaxCacheStandaloneConnection,
  ClusterNode,
  ClusterOptions,
  KeyEscaping,
  RedisOptions,
  SentinelAddress
} from './interfaces/cache-module-options.interface'
export type { ICacheEvents } from './interfaces/cache-events.interface'
export type {
  ReadOptions,
  ReadValidator,
  StandardSchemaLike,
  StandardSchemaResult
} from './interfaces/read-options.interface'
export type { ISerializer } from './interfaces/serializer.interface'
export type { IScriptDefinition } from './interfaces/script-definition.interface'
export type { IPubSubHandler, IPubSubPatternHandler } from './interfaces/pubsub-handler.interface'

// Injection tokens (Symbol)
export {
  BYMAX_CACHE_CONNECTION,
  BYMAX_CACHE_EVENTS,
  BYMAX_CACHE_KEY_BUILDER,
  BYMAX_CACHE_OPTIONS,
  BYMAX_CACHE_SCRIPT_REGISTRY,
  BYMAX_CACHE_SERIALIZER
} from './bymax-cache.constants'

// Resolved options — the shape stored under `BYMAX_CACHE_OPTIONS`. Exported so a
// consumer injecting that token (and the `./admin` subpath, which crosses the
// package boundary rather than bundling a second copy of these modules) has a
// type for it.
export type { ResolvedOptions } from './config/resolved-options'
export {
  DEFAULT_KEY_SEPARATOR,
  DEFAULT_NAMESPACE,
  DEFAULT_REDIS_PORT
} from './constants/default-namespace'

// Errors
export { CacheException } from './errors/cache.exception'
export { CACHE_ERROR_CODES, CACHE_ERROR_MESSAGES } from './errors/cache-error-codes'
export type { CacheErrorCode } from './errors/cache-error-codes'

// Re-export ioredis core types for consumer convenience
export type { Redis, RedisKey } from 'ioredis'

// Shared re-exports (convenience — also available from `@bymax-one/nest-cache/shared`)
export { CACHE_EVENT_NAMES } from '../shared'
export type {
  CacheConnectionStatus,
  CacheEvalOperation,
  CacheEventName,
  CacheOperationName,
  CacheOperationOutcome,
  CacheKeyPrefix,
  CacheNamespace,
  SerializableValue
} from '../shared'

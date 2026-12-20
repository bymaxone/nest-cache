/**
 * Public API of the `@bymax-one/nest-cache/admin` subpath.
 *
 * A privileged, read-only administration surface: health, `INFO` statistics,
 * resolved configuration, keyspace listing, key inspection and value reveal —
 * all under an allowlist the *application* declares and this library validates.
 *
 * **Kept out of the main entry on purpose.** Importing this subpath is a
 * greppable, reviewable act, which is what a privileged read surface should be;
 * a consumer that never wires it cannot resolve a reveal service from DI by
 * accident, and never pays for it in the main bundle.
 *
 * The library owns the mechanism. Which keyspaces exist, the `origin` prose that
 * explains them, the routes, and the guards that protect them all belong to the
 * application — a cache library cannot know that another library writes at Redis
 * root through `CacheService.getClient()`, and must not depend on that library
 * to learn it.
 */

// Module
export { BymaxCacheAdminModule } from './bymax-cache-admin.module'
export type { BymaxCacheAdminModuleAsyncOptions } from './bymax-cache-admin.module'

// Services
export { CacheStatusService } from './services/cache-status.service'
export type { ICacheProbe } from './services/cache-status.service'
export { CacheAdminService } from './services/cache-admin.service'
export type { CountKeysOptions, ListKeysOptions } from './services/cache-admin.service'

// Scope model + helpers
export type { CacheScope, ListedScope } from './interfaces/cache-scope.interface'
export { findScope, isKeyInScope, readScopePattern, validateScopes } from './config/validate-scopes'
export { resolveAdminOptions } from './config/resolved-admin-options'
export type { ResolvedAdminOptions } from './config/resolved-admin-options'
export type { BymaxCacheAdminModuleOptions } from './interfaces/admin-module-options.interface'

// Reader contracts (a consumer standing in its own client, or asserting read-only)
export type {
  AdminReadCommand,
  IRedisPipeline,
  IRedisReader,
  IRedisReaderSource,
  PipelineReply
} from './interfaces/redis-reader.interface'

// Health / config types
export type {
  CacheConfig,
  CacheHealth,
  CacheMode,
  CacheProbe,
  CacheProbeDegraded,
  CacheProbeDown,
  CacheProbeFailure,
  CacheProbeUp
} from './types/cache-health.types'

// INFO reading
export { parseInfoFields, readRedisStats } from './utils/parse-info'
export type {
  BgsaveStatus,
  KeyspaceDatabase,
  MaxMemory,
  RedisStats,
  ReplicationRole
} from './types/redis-stats.types'

// Keyspace types + reply narrowing
export { readKeyTtl, readKeyType, readSizeBytes } from './utils/read-replies'
export type {
  KeyDetail,
  KeyEntry,
  KeyExpiryFilter,
  KeyTtl,
  KeyTypeFilter,
  KeyspaceFilters,
  KeyspacePage,
  RedisKeyType,
  RevealResult,
  RevealedValue,
  ScopeCount
} from './types/keyspace.types'

// Audit
export type {
  CacheAdminActor,
  CacheAdminAuditEvent,
  CacheAdminRemovalEvent,
  CacheAdminRevealContext,
  CacheAdminRevealEvent,
  ICacheAdminAuditSink
} from './interfaces/audit.interface'

// Helpers `./admin-actions` shares so the two subpaths agree on scopes, connections and audit.
// Implementation details: they leave the public surface in 2.0.0.
export { AdminConnectionRegistry, isClusterClient } from './services/admin-connection-registry'
export { refuseAdminOption } from './config/refuse-scope-option'
export { refuseKeyPrefix } from './utils/refuse-key-prefix'
export { recordBounded } from './utils/audit-record'
export { requireActor } from './utils/audit-reveal'
export { SCAN_END_CURSOR, scanScope } from './utils/scan-scope'

// Injection token
export { BYMAX_CACHE_ADMIN_OPTIONS } from './bymax-cache-admin.constants'

// Defaults, exported so a consumer can document what it did not override
export {
  DEFAULT_AUDIT_TIMEOUT_MS,
  DEFAULT_COMMAND_BATCH_LIMIT,
  DEFAULT_DEGRADED_ABOVE_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_REVEAL_LIMIT,
  DEFAULT_REVEAL_STRING_LIMIT,
  DEFAULT_SCAN_LIMIT
} from './constants/admin-defaults'

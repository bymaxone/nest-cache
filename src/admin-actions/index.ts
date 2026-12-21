/**
 * `@bymax-one/nest-cache/admin-actions` — scoped, audited removal of keys.
 *
 * Layer: admin-actions. Privileged and deliberately separate from `.` and `./admin`: the only Redis
 * write it issues is `UNLINK`, enforced by `pnpm check:admin-actions-commands`.
 */

// Module
export { BymaxCacheAdminActionsModule } from './bymax-cache-admin-actions.module'
export type { BymaxCacheAdminActionsModuleAsyncOptions } from './bymax-cache-admin-actions.module'

// Service
export { CacheAdminActionsService } from './services/cache-admin-actions.service'

// Options and results
export type { BymaxCacheAdminActionsModuleOptions } from './interfaces/actions-options.interface'
export type {
  ActionsConfig,
  CacheAdminActionContext,
  DeleteKeyResult,
  InvalidatePrefixOptions,
  InvalidationPage
} from './types/removal.types'

// Injection token
export { BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS } from './constants/bymax-cache-admin-actions.constants'

// Defaults, exported so a consumer can document what it did not override
export {
  DEFAULT_INVALIDATE_ROUNDS_LIMIT,
  DEFAULT_UNLINK_BATCH_LIMIT,
  MAX_SUB_PREFIX_LENGTH
} from './constants/actions-defaults'

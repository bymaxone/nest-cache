/**
 * The removal module.
 *
 * Layer: admin-actions. Wires {@link CacheAdminActionsService} over an already configured
 * `BymaxCacheAdminModule`.
 *
 * **Requires `BymaxCacheAdminModule` to be resolvable** — it supplies the scopes, the connections
 * they name and the audit timeout. Register it with `isGlobal: true`, or import it into the same
 * module that imports this one. **Not global by default**: a privileged surface is wired where it
 * is used.
 */
import { Module } from '@nestjs/common'
import type { DynamicModule, InjectionToken, OptionalFactoryDependency } from '@nestjs/common'

import { pinned } from '@bymax-one/nest-cache'

import { readFlag, resolveActionsOptions } from './config/resolve-actions-options'
import { BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS } from './constants/bymax-cache-admin-actions.constants'
import type { BymaxCacheAdminActionsModuleOptions } from './interfaces/actions-options.interface'
import { CacheAdminActionsService } from './services/cache-admin-actions.service'

/** Async wiring for {@link BymaxCacheAdminActionsModule.forRootAsync}. */
export interface BymaxCacheAdminActionsModuleAsyncOptions {
  /** Modules exporting whatever the factory injects, or the administration module itself. */
  imports?: DynamicModule['imports']
  /** Providers injected into the factory. */
  inject?: (InjectionToken | OptionalFactoryDependency)[]
  /** Builds the removal options. */
  useFactory: (
    ...args: never[]
  ) => BymaxCacheAdminActionsModuleOptions | Promise<BymaxCacheAdminActionsModuleOptions>
  /** Register globally. Decided synchronously; default `false`. */
  isGlobal?: boolean
}

/** Scoped, audited removal for `@bymax-one/nest-cache`. */
@Module({})
export class BymaxCacheAdminActionsModule {
  /**
   * Registers the removal surface with statically known options.
   *
   * @param options - The audit sink, plus any limits.
   * @returns The dynamic module.
   * @throws {CacheException} `AUDIT_UNAVAILABLE` without a sink; `INVALID_SCOPE` for a bad limit.
   */
  static forRoot(options: BymaxCacheAdminActionsModuleOptions): DynamicModule {
    const resolved = resolveActionsOptions(options)
    return {
      module: BymaxCacheAdminActionsModule,
      global: resolved.isGlobal,
      providers: [
        { provide: BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS, useValue: resolved },
        CacheAdminActionsService
      ],
      exports: [BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS, CacheAdminActionsService]
    }
  }

  /**
   * Registers the removal surface with options built asynchronously.
   *
   * @param options - Factory wiring plus the synchronous `isGlobal` flag.
   * @returns The dynamic module.
   * @throws {CacheException} `INVALID_SCOPE` when `isGlobal` is declared and is not a boolean.
   */
  static forRootAsync(options: BymaxCacheAdminActionsModuleAsyncOptions): DynamicModule {
    return {
      module: BymaxCacheAdminActionsModule,
      global: readFlag('isGlobal', options.isGlobal),
      imports: options.imports ?? [],
      providers: [
        {
          provide: BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS,
          inject: options.inject ?? [],
          useFactory: async (...args: never[]): Promise<ReturnType<typeof resolveActionsOptions>> =>
            resolveActionsOptions(await pinned(options.useFactory(...args)))
        },
        CacheAdminActionsService
      ],
      exports: [BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS, CacheAdminActionsService]
    }
  }
}

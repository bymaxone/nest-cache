/**
 * Unit tests for the wiring of {@link BymaxCacheAdminActionsModule}: both registration paths
 * resolve the service over a real administration module, registration is global only when asked,
 * and a missing sink or a bad limit stops the boot rather than the first removal.
 *
 * Layer: admin-actions.
 */
import { Global, Inject, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'
import { BymaxCacheAdminModule } from '@bymax-one/nest-cache/admin'

import { BymaxCacheAdminActionsModule } from './bymax-cache-admin-actions.module'
import { BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS } from './constants/bymax-cache-admin-actions.constants'
import { CacheAdminActionsService } from './services/cache-admin-actions.service'
import { BYMAX_CACHE_OPTIONS, BYMAX_CACHE_SERIALIZER } from '../server/bymax-cache.constants'
import { applyDefaults } from '../server/config/default-options'
import { CacheService } from '../server/services/cache.service'
import { JsonSerializer } from '../server/utils/json-serializer'

import type { DynamicModule } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'
import type { CacheScope } from '@bymax-one/nest-cache/admin'

const SCOPES: readonly CacheScope[] = [
  { id: 'app', label: 'App', pattern: 'app:*', isReadable: true, isWritable: true, origin: 'o' }
]
const SINK = { record: jest.fn() }

/** Stands in for the cache module's exports, which the administration services inject. */
@Global()
@Module({
  providers: [
    { provide: CacheService, useValue: { getClient: jest.fn() } },
    { provide: BYMAX_CACHE_OPTIONS, useValue: applyDefaults({ connection: { host: 'h' } }) },
    { provide: BYMAX_CACHE_SERIALIZER, useValue: new JsonSerializer() }
  ],
  exports: [CacheService, BYMAX_CACHE_OPTIONS, BYMAX_CACHE_SERIALIZER]
})
class FakeCacheModule {}

/** Boots the removal module beside a global administration module and the cache providers. */
const boot = async (definition: DynamicModule): Promise<TestingModule> =>
  await Test.createTestingModule({
    imports: [
      FakeCacheModule,
      BymaxCacheAdminModule.forRoot({ scopes: SCOPES, isGlobal: true }),
      definition
    ]
  }).compile()

describe('BymaxCacheAdminActionsModule.forRoot', () => {
  it('resolves the service and the resolved options by token', async () => {
    const moduleRef = await boot(BymaxCacheAdminActionsModule.forRoot({ audit: SINK }))

    expect(moduleRef.get(CacheAdminActionsService)).toBeInstanceOf(CacheAdminActionsService)
    expect(moduleRef.get(BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS)).toMatchObject({
      unlinkBatchLimit: 100
    })
  })

  it('is not global unless asked', () => {
    expect(BymaxCacheAdminActionsModule.forRoot({ audit: SINK }).global).toBe(false)
    expect(BymaxCacheAdminActionsModule.forRoot({ audit: SINK, isGlobal: true }).global).toBe(true)
  })

  it('stops the boot without an audit sink', () => {
    expect(() => BymaxCacheAdminActionsModule.forRoot({} as never)).toThrow(
      expect.objectContaining({ code: CACHE_ERROR_CODES.AUDIT_UNAVAILABLE })
    )
  })

  it('stops the boot for a limit beyond its maximum', () => {
    expect(() =>
      BymaxCacheAdminActionsModule.forRoot({ audit: SINK, unlinkBatchLimit: 10_001 })
    ).toThrow(expect.objectContaining({ code: CACHE_ERROR_CODES.INVALID_SCOPE }))
  })
})

describe('BymaxCacheAdminActionsModule.forRootAsync', () => {
  it('resolves the service from a factory that injects a provider', async () => {
    const moduleRef = await boot(
      BymaxCacheAdminActionsModule.forRootAsync({
        imports: [FakeCacheModule],
        inject: [BYMAX_CACHE_OPTIONS],
        useFactory: () => ({ audit: SINK, invalidateRoundsLimit: 7 })
      })
    )

    expect(moduleRef.get(CacheAdminActionsService).describeConfig()).toMatchObject({
      invalidateRoundsLimit: 7,
      writableScopeIds: ['app']
    })
  })

  // A truthy non-boolean such as 'false' would make the removal service injectable app-wide.
  it.each([['false'], ['true'], [1], [0], [null]])('refuses isGlobal = %p', (value) => {
    const useFactory = (): { audit: typeof SINK } => ({ audit: SINK })

    expect(() =>
      BymaxCacheAdminActionsModule.forRootAsync({ useFactory, isGlobal: value as never })
    ).toThrow(expect.objectContaining({ details: expect.objectContaining({ option: 'isGlobal' }) }))
  })

  it('is not global unless asked', () => {
    const useFactory = (): { audit: typeof SINK } => ({ audit: SINK })

    expect(BymaxCacheAdminActionsModule.forRootAsync({ useFactory }).global).toBe(false)
    expect(BymaxCacheAdminActionsModule.forRootAsync({ useFactory, isGlobal: true }).global).toBe(
      true
    )
  })

  it('refuses a factory result without a sink when the module is built', async () => {
    const failure: unknown = await boot(
      BymaxCacheAdminActionsModule.forRootAsync({ useFactory: () => ({}) as never })
    ).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(CacheException)
    expect(failure).toMatchObject({ code: CACHE_ERROR_CODES.AUDIT_UNAVAILABLE })
  })
})

describe('what the module exports', () => {
  /** Injects both exports into a module that only imports the removal module. */
  @Module({})
  class Consumer {
    constructor(
      @Inject(CacheAdminActionsService) readonly service: CacheAdminActionsService,
      @Inject(BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS) readonly options: unknown
    ) {}
  }

  it.each([['forRoot'], ['forRootAsync']])(
    'hands the service and the options out by %s',
    async (path) => {
      const definition =
        path === 'forRoot'
          ? BymaxCacheAdminActionsModule.forRoot({ audit: SINK })
          : BymaxCacheAdminActionsModule.forRootAsync({ useFactory: () => ({ audit: SINK }) })
      const consumer: DynamicModule = {
        module: Consumer,
        imports: [definition],
        providers: [Consumer]
      }
      const moduleRef = await Test.createTestingModule({
        imports: [
          FakeCacheModule,
          BymaxCacheAdminModule.forRoot({ scopes: SCOPES, isGlobal: true }),
          consumer
        ]
      }).compile()

      const injected = moduleRef.get(Consumer)

      expect(injected.service).toBeInstanceOf(CacheAdminActionsService)
      expect(injected.options).toMatchObject({ unlinkBatchLimit: 100 })
    }
  )
})

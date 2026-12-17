/**
 * End-to-end tests of a scope on a dedicated connection against TWO real Redis servers
 * (Testcontainers): the same key name lives on both, and each scope reads only its own server.
 */
import { Module } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { Redis } from 'ioredis'

import { BymaxCacheModule, CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'
import {
  BymaxCacheAdminModule,
  CacheAdminService,
  CacheStatusService
} from '@bymax-one/nest-cache/admin'

import { startRedisContainer, type StartedRedis } from './helpers/start-redis-container'

const BILLING_REDIS = Symbol('BILLING_REDIS')

describe('cache admin on a dedicated connection (two real Redis servers)', () => {
  let main: StartedRedis
  let billing: StartedRedis
  let billingClient: Redis
  let app: TestingModule
  let admin: CacheAdminService
  let status: CacheStatusService

  beforeAll(async () => {
    ;[main, billing] = await Promise.all([startRedisContainer(), startRedisContainer()])
    billingClient = new Redis(billing.url)
    const mainClient = new Redis(main.url)
    await mainClient.set('shared:key', 'from-main')
    await mainClient.set('shared:main-only', '1')
    await billingClient.set('shared:key', 'from-billing')
    await billingClient.set('shared:billing-only', '1')
    await mainClient.quit()

    @Module({
      providers: [{ provide: BILLING_REDIS, useValue: { getClient: (): Redis => billingClient } }],
      exports: [BILLING_REDIS]
    })
    class BillingModule {}

    @Module({
      imports: [
        BillingModule,
        BymaxCacheModule.forRoot({ connection: { url: main.url }, namespace: 'e2e' }),
        BymaxCacheAdminModule.forRoot({
          scopes: [
            { id: 'main', label: 'Main', pattern: 'shared:*', isReadable: true, origin: 'main' },
            {
              id: 'billing',
              label: 'Billing',
              pattern: 'shared:*',
              isReadable: true,
              origin: 'billing',
              connection: BILLING_REDIS,
              connectionLabel: 'billing-redis'
            }
          ]
        })
      ]
    })
    class AppModule {}

    app = await Test.createTestingModule({ imports: [AppModule] }).compile()
    await app.init()
    admin = app.get(CacheAdminService)
    status = app.get(CacheStatusService)
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await billingClient?.quit()
    await Promise.all([main?.container.stop(), billing?.container.stop()])
  })

  it('lists each scope from its own server', async () => {
    const mainKeys = (await admin.listKeys('main')).entries.map((entry) => entry.key).sort()
    const billingKeys = (await admin.listKeys('billing')).entries.map((entry) => entry.key).sort()

    expect(mainKeys).toEqual(['shared:key', 'shared:main-only'])
    expect(billingKeys).toEqual(['shared:billing-only', 'shared:key'])
  })

  it('reveals the same key name with each server’s own value', async () => {
    const fromMain = await admin.revealValue('main', 'shared:key')
    const fromBilling = await admin.revealValue('billing', 'shared:key')

    expect(fromMain).toMatchObject({ status: 'revealed', value: { value: 'from-main' } })
    expect(fromBilling).toMatchObject({ status: 'revealed', value: { value: 'from-billing' } })
  })

  it('counts and reports the labelled server', async () => {
    expect((await admin.countKeys('billing')).count).toBe(2)
    expect((await status.health('billing-redis')).status).toBe('up')
    expect((await status.stats('billing-redis')).keyspace[0]?.keys).toBe(2)
    expect(status.config('billing-redis').connection.host).toBeNull()
  })

  it('refuses an unknown label before any command', async () => {
    await expect(status.health('nope')).rejects.toMatchObject({
      code: CACHE_ERROR_CODES.SCOPE_NOT_FOUND
    })
    await expect(status.health('nope')).rejects.toBeInstanceOf(CacheException)
  })

  it('never exposes the provider token', () => {
    expect(JSON.stringify(admin.listScopes())).not.toContain('BILLING_REDIS')
    expect(admin.listScopes().map((scope) => scope.connectionId)).toEqual([
      'default',
      'billing-redis'
    ])
  })
})

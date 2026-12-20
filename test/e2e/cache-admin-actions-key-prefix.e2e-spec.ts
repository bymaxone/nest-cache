/**
 * End-to-end test of `/admin-actions` on a dedicated connection whose client was built with
 * `keyPrefix`: the removal is refused, because `SCAN` lists stored names and `UNLINK` would prefix
 * each of them again, deleting a key other than the one listed.
 *
 * Layer: e2e (real Redis through Testcontainers).
 */
import { Module } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { Redis } from 'ioredis'

import { BymaxCacheModule, CACHE_ERROR_CODES } from '@bymax-one/nest-cache'
import { BymaxCacheAdminModule } from '@bymax-one/nest-cache/admin'
import {
  BymaxCacheAdminActionsModule,
  CacheAdminActionsService
} from '@bymax-one/nest-cache/admin-actions'

import { startRedisContainer, type StartedRedis } from './helpers/start-redis-container'

const PREFIXED = Symbol('PREFIXED')

describe('cache admin actions on a client with keyPrefix (real Redis)', () => {
  let redis: StartedRedis
  let raw: Redis
  let prefixed: Redis
  let app: TestingModule
  let actions: CacheAdminActionsService

  beforeAll(async () => {
    redis = await startRedisContainer()
    raw = new Redis(redis.url)
    prefixed = new Redis(redis.url, { keyPrefix: 'P:' })
    await raw.set('P:shared:a', '1')
    await raw.set('P:P:shared:a', 'decoy-double-prefixed')
    @Module({
      providers: [{ provide: PREFIXED, useValue: { getClient: (): Redis => prefixed } }],
      exports: [PREFIXED]
    })
    class P {}
    @Module({
      imports: [
        P,
        BymaxCacheModule.forRoot({ connection: { url: redis.url }, namespace: 'e2e' }),
        BymaxCacheAdminModule.forRoot({
          isGlobal: true,
          scopes: [
            {
              id: 'p',
              label: 'P',
              pattern: 'P:shared:*',
              isReadable: true,
              isWritable: true,
              origin: 'o',
              connection: PREFIXED,
              connectionLabel: 'prefixed'
            }
          ]
        }),
        BymaxCacheAdminActionsModule.forRoot({ audit: { record: (): void => undefined } })
      ]
    })
    class A {}
    app = await Test.createTestingModule({ imports: [A] }).compile()
    await app.init()
    actions = app.get(CacheAdminActionsService)
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await raw?.quit()
    await prefixed?.quit()
    await redis?.container.stop()
  })

  it('refuses a removal on a client that prefixes its keys and leaves every key alone', async () => {
    const context = { actor: { id: 'op' } }

    await expect(actions.deleteKey('p', 'P:shared:a', context)).rejects.toMatchObject({
      code: CACHE_ERROR_CODES.INVALID_SCOPE,
      details: { reason: 'connection_has_key_prefix' }
    })
    await expect(actions.invalidatePrefix('p', { isDryRun: false }, context)).rejects.toMatchObject(
      { details: { reason: 'connection_has_key_prefix' } }
    )
    expect((await raw.keys('*')).sort()).toEqual(['P:P:shared:a', 'P:shared:a'])
  })
})

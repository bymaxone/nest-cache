/**
 * End-to-end test of `./admin` reads on a dedicated connection whose client was built with
 * `keyPrefix`: every read is refused, because `SCAN` lists stored names and the key commands would
 * prefix each of them again, reading a key other than the one listed.
 *
 * Layer: e2e (real Redis through Testcontainers).
 */
import { Module } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { Redis } from 'ioredis'

import { BymaxCacheModule } from '@bymax-one/nest-cache'
import { BymaxCacheAdminModule, CacheAdminService } from '@bymax-one/nest-cache/admin'

import { startRedisContainer, type StartedRedis } from './helpers/start-redis-container'

const PREFIXED = Symbol('PREFIXED')

describe('measure admin reads on a client with keyPrefix', () => {
  let redis: StartedRedis
  let raw: Redis
  let prefixed: Redis
  let app: TestingModule
  let admin: CacheAdminService

  beforeAll(async () => {
    redis = await startRedisContainer()
    raw = new Redis(redis.url)
    prefixed = new Redis(redis.url, { keyPrefix: 'P:' })
    await raw.set('P:shared:a', 'visible')
    await raw.set('P:P:shared:a', 'DECOY-OUT-OF-SCOPE')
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
              origin: 'o',
              connection: PREFIXED,
              connectionLabel: 'prefixed'
            }
          ]
        })
      ]
    })
    class A {}
    app = await Test.createTestingModule({ imports: [A] }).compile()
    await app.init()
    admin = app.get(CacheAdminService)
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await raw?.quit()
    await prefixed?.quit()
    await redis?.container.stop()
  })

  it('refuses every read on a client that prefixes its keys and returns nothing', async () => {
    const reasons = async (p: Promise<unknown>): Promise<unknown> =>
      p.then(
        () => 'accepted',
        (e: unknown) => (e as { details?: unknown }).details
      )
    const refused = { reason: 'connection_has_key_prefix' }
    expect(await reasons(admin.listKeys('p'))).toEqual(refused)
    expect(await reasons(admin.countKeys('p'))).toEqual(refused)
    expect(await reasons(admin.describeKey('p', 'P:shared:a'))).toEqual(refused)
    expect(
      await reasons(admin.revealValue('p', 'P:shared:a', { actor: { id: 'op' } } as never))
    ).toEqual(refused)
  })
})

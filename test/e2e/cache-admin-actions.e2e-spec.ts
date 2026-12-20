/**
 * End-to-end tests of `/admin-actions` against a REAL Redis (Testcontainers).
 *
 * A prefix holding more keys than one request may remove is invalidated across several calls by
 * the cursor; keys of a protected scope nested in the writable one survive, and the server's own
 * command counters show that the only write sent was `UNLINK`.
 *
 * Layer: e2e (real Redis through Testcontainers).
 */
import { Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BymaxCacheModule, CacheService } from '@bymax-one/nest-cache'
import { BymaxCacheAdminModule, type CacheScope } from '@bymax-one/nest-cache/admin'
import {
  BymaxCacheAdminActionsModule,
  CacheAdminActionsService
} from '@bymax-one/nest-cache/admin-actions'

import { startRedisContainer, type StartedRedis } from './helpers/start-redis-container'

import type { TestingModule } from '@nestjs/testing'

const NS = 'e2e-actions'
const SCOPES: readonly CacheScope[] = [
  { id: 'app', label: 'App', pattern: `${NS}:*`, isReadable: true, isWritable: true, origin: 'o' },
  { id: 'secrets', label: 'Secrets', pattern: `${NS}:secret:*`, isReadable: false, origin: 'o' },
  { id: 'meta', label: 'Meta', pattern: `${NS}:meta:*`, isReadable: true, origin: 'o' }
]
const BULK = 1_500
const CONTEXT = { actor: { id: 'op-e2e' } }

describe('cache admin actions (real Redis)', () => {
  let redis: StartedRedis
  let app: TestingModule
  let actions: CacheAdminActionsService
  let cache: CacheService
  const events: unknown[] = []

  /** How many times the server ran a command. */
  async function calls(name: string): Promise<number> {
    const stats = await cache.getClient().info('commandstats')
    const match = new RegExp(`cmdstat_${name}:calls=(\\d+)`).exec(stats)
    return Number(match?.[1] ?? 0)
  }

  beforeAll(async () => {
    redis = await startRedisContainer()
    @Module({
      imports: [
        BymaxCacheModule.forRoot({ connection: { url: redis.url }, namespace: NS }),
        BymaxCacheAdminModule.forRoot({ scopes: SCOPES, isGlobal: true }),
        BymaxCacheAdminActionsModule.forRoot({
          audit: { record: (event) => void events.push(event) },
          unlinkBatchLimit: 100,
          invalidateRoundsLimit: 3
        })
      ]
    })
    class AppModule {}
    app = await Test.createTestingModule({ imports: [AppModule] }).compile()
    await app.init()
    actions = app.get(CacheAdminActionsService)
    cache = app.get(CacheService)
    const client = cache.getClient()
    for (let from = 0; from < BULK; from += 500) {
      const pairs = Array.from({ length: 500 }, (_, i) => [`${NS}:bulk:${from + i}`, 'v']).flat()
      await client.mset(...pairs)
    }
    await client.set(`${NS}:secret:token`, 'hunter2')
    await client.set(`${NS}:meta:flag`, 'on')
    await client.set(`${NS}:a*b:one`, '1')
    await client.set(`${NS}:aXb:two`, '2')
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await redis?.container.stop()
  })

  // Scenario: a glob character in the sub-prefix is refused, and an accepted sub-prefix matches literally.
  // Rule: `a*b:` is refused as a sub-prefix; the sub-prefix `aXb:` removes `aXb:two` and not the key
  // `a*b:one` that a glob reading of `a*b:` would have reached; that key goes only when named.
  it('refuses a glob in the sub-prefix and matches an accepted sub-prefix literally', async () => {
    await expect(
      actions.invalidatePrefix('app', { subPrefix: 'a*b:' }, CONTEXT)
    ).rejects.toMatchObject({ code: 'cache.invalid_query' })

    const walk = await resumeAll({ subPrefix: 'aXb:' })

    expect(walk).toMatchObject({ removed: 1, skipped: 0 })
    expect(await cache.getClient().exists(`${NS}:aXb:two`)).toBe(0)
    expect(await cache.getClient().exists(`${NS}:a*b:one`)).toBe(1)

    const removed = await actions.deleteKey('app', `${NS}:a*b:one`, CONTEXT)

    expect(removed.status).toBe('deleted')
  })

  // Scenario: more keys than one call may remove, then a dry run, then the real removal by cursor.
  // Rule: each call stops at its round budget with a cursor; a dry run changes nothing and agrees
  // with the real total; the last call is complete; the protected keys are still there; the only
  // write the server ran was UNLINK.
  it('invalidates a large prefix across calls and leaves the protected scope alone', async () => {
    const dryRun = await resumeAll({ isDryRun: true })
    const unlinksBefore = await calls('unlink')
    expect(await cache.getClient().exists(`${NS}:bulk:0`)).toBe(1)

    const real = await resumeAll({})

    expect(real.pages).toBeGreaterThan(1)
    expect(real.removed).toBe(dryRun.removed)
    expect(real.skipped).toBe(dryRun.skipped)
    expect(real.skipped).toBe(2)
    expect(await cache.getClient().exists(`${NS}:secret:token`)).toBe(1)
    expect(await cache.getClient().exists(`${NS}:meta:flag`)).toBe(1)
    expect(await cache.getClient().exists(`${NS}:bulk:0`)).toBe(0)
    expect((await calls('unlink')) - unlinksBefore).toBeGreaterThan(0)
    expect(await calls('del')).toBe(0)
    expect(await calls('flushdb')).toBe(0)
    expect(events.length).toBeGreaterThan(0)
  })

  /** Calls `invalidatePrefix` until the walk completes, summing what each page reports. */
  async function resumeAll(options: { isDryRun?: boolean; subPrefix?: string }): Promise<{
    removed: number
    skipped: number
    pages: number
  }> {
    let cursor: string | undefined
    let removed = 0
    let skipped = 0
    let pages = 0
    do {
      const page = await actions.invalidatePrefix(
        'app',
        { ...options, ...(cursor === undefined ? {} : { cursor }) },
        CONTEXT
      )
      removed += page.removedCount
      skipped += page.skippedCount
      pages += 1
      cursor = page.cursor ?? undefined
    } while (cursor !== undefined)
    return { removed, skipped, pages }
  }
})

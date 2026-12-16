/**
 * End-to-end tests for `RedisRateLimitStore` against a REAL Redis (Testcontainers), standalone and a
 * three-node Redis Cluster.
 *
 * Layer: rate-limit, the store against the server it runs its scripts on.
 *
 * The count-and-decide script, the block rule, the lost-expiry repair, the hash tag that keeps both
 * keys of one limiter key in one slot, and the recovery after `SCRIPT FLUSH` are only meaningful on a
 * real server: `ioredis-mock` does not run Lua. The store also runs core's own conformance suite,
 * unmodified, on both topologies.
 */
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

import { describeRateLimitStoreContract } from '@bymax-one/nest-core/testing'
import { CacheAdminService } from '@bymax-one/nest-cache/admin'
import {
  CACHE_ERROR_CODES,
  CacheException,
  CacheService,
  KeyBuilder,
  ScriptManagerService
} from '@bymax-one/nest-cache'
import { RedisRateLimitStore, rateLimitScope } from '@bymax-one/nest-cache/rate-limit'
import { Redis, Cluster } from 'ioredis'

import { bootAdminApp } from './fixtures/test-admin-app.module'
import { bootCacheApp, type CacheAppOptions } from './fixtures/test-cache-app.module'
import { startRedisCluster, type StartedRedisCluster } from './helpers/start-redis-cluster'
import { startRedisContainer, type StartedRedis } from './helpers/start-redis-container'

import type { TestingModule } from '@nestjs/testing'

/** A key as the limiter computes it: 64 lowercase hexadecimal characters (SHA-256). */
const digest = (name: string): string => createHash('sha256').update(name).digest('hex')

const LONG_MS = 60_000

/** The store of an app context, wired the way a host module wires it. */
function storeOf(app: TestingModule): RedisRateLimitStore {
  return new RedisRateLimitStore(
    app.get(CacheService),
    app.get(ScriptManagerService),
    app.get(KeyBuilder)
  )
}

/** The two Redis keys of a digest under a namespace. */
const keysOf = (namespace: string, key: string): [string, string] => [
  `${namespace}:rl:{${key}}:h`,
  `${namespace}:rl:{${key}}:b`
]

/** Rejects with the code of the library's error, or fails the row. */
async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error: unknown) {
    if (error instanceof CacheException) return error.code
    throw error
  }
  throw new Error('expected a rejection')
}

/** Rows on the window, the limit and the block. */
function windowRows(namespace: string, appOf: () => TestingModule): void {
  // Item 1 and 2: the first hit opens a window of windowMs; hit number `limit` is allowed and the next is not.
  it('opens a window on the first hit and refuses the hit after the limit', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:first`)

    const first = await store.hit(key, 5_000, 2, 0)
    const second = await store.hit(key, 5_000, 2, 0)
    const third = await store.hit(key, 5_000, 2, 0)

    expect(first).toMatchObject({ hits: 1, isBlocked: false, blockResetMs: 0 })
    expect(first.resetMs).toBeGreaterThan(5_000 - 50)
    expect(first.resetMs).toBeLessThanOrEqual(5_000)
    expect(second.isBlocked).toBe(false)
    expect(third).toMatchObject({ hits: 3, isBlocked: true, blockResetMs: 0 })
  })

  // Item 3: 200 racing hits on one key with limit 100 allow exactly 100.
  it('allows exactly the limit among 200 concurrent hits', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:race`)

    const answers = await Promise.all(
      Array.from({ length: 200 }, () => store.hit(key, LONG_MS, 100, 0))
    )

    expect(answers.filter((answer) => !answer.isBlocked)).toHaveLength(100)
    expect(answers.filter((answer) => answer.isBlocked)).toHaveLength(100)
  })

  // Item 4: a block outlives the window; a hit during it neither counts nor extends it.
  it('holds a block past its window without counting or extending it', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:block`)

    await store.hit(key, 300, 1, 5_000)
    const refused = await store.hit(key, 300, 1, 5_000)
    const during = await store.hit(key, 300, 1, 5_000)
    await sleep(450)
    const after = await store.hit(key, 300, 1, 5_000)

    expect(refused).toMatchObject({ hits: 2, isBlocked: true })
    expect(during.hits).toBe(2)
    expect(after).toMatchObject({ hits: 0, isBlocked: true, resetMs: 0 })
    expect(after.blockResetMs).toBeLessThanOrEqual(refused.blockResetMs - 300)
  })
}

/** Rows on the block-free window end, a counter that lost its expiry, and `clear`. */
function repairRows(
  namespace: string,
  appOf: () => TestingModule,
  rawOf: () => Redis | Cluster
): void {
  // Item 5: with no block, a refused key is allowed again as soon as its window ends.
  it('allows a refused key again once its window ends when blockMs is 0', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:no-block`)

    await store.hit(key, 300, 1, 0)
    expect((await store.hit(key, 300, 1, 0)).isBlocked).toBe(true)
    await sleep(450)

    expect(await store.hit(key, 300, 1, 0)).toMatchObject({ hits: 1, isBlocked: false })
  })

  // Item 6: a counter that lost its expiry gets one on the next hit.
  it('gives a counter with no expiry one on the next hit', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:lost-expiry`)
    const [hits] = keysOf(namespace, key)
    await rawOf().set(hits, '3')
    expect(await rawOf().pttl(hits)).toBe(-1)

    const answer = await store.hit(key, 4_000, 10, 0)

    expect(answer.hits).toBe(4)
    expect(answer.resetMs).toBeGreaterThan(0)
    const ttl = await rawOf().pttl(hits)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(4_000)
  })

  // Item 7: clear reports whether it removed anything, and removes the block too.
  it('clears a counted key, an absent key and a blocked key', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:clear`)

    expect(await store.clear(key)).toBe(false)
    await store.hit(key, LONG_MS, 1, LONG_MS)
    await store.hit(key, LONG_MS, 1, LONG_MS)
    expect(await store.clear(key)).toBe(true)
    expect(await store.hit(key, LONG_MS, 1, LONG_MS)).toMatchObject({ hits: 1, isBlocked: false })
    for (const redisKey of keysOf(namespace, key)) {
      expect(await rawOf().exists(redisKey)).toBe(redisKey.endsWith(':h') ? 1 : 0)
    }
  })
}

/** Rows on a script flush and on slot placement. */
function recoveryRows(
  namespace: string,
  appOf: () => TestingModule,
  rawOf: () => Redis | Cluster
): void {
  // Item 12: the NOSCRIPT recovery runs the hit once, not twice.
  it('counts once after SCRIPT FLUSH', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:script-flush`)
    await store.hit(key, LONG_MS, 10, 0)
    const raw = rawOf()
    if (raw instanceof Cluster) {
      await Promise.all(raw.nodes('master').map((node) => node.script('FLUSH')))
    } else {
      await raw.script('FLUSH')
    }

    expect((await store.hit(key, LONG_MS, 10, 0)).hits).toBe(2)
  })

  // Item 13: both keys of one limiter key share a slot, and distinct keys are counted apart.
  it('keeps both keys of a limiter key in one slot', async () => {
    const store = storeOf(appOf())
    const key = digest(`${namespace}:slot`)
    const other = digest(`${namespace}:slot-other`)
    await store.hit(key, LONG_MS, 1, LONG_MS)
    await store.hit(key, LONG_MS, 1, LONG_MS)
    const [hits, block] = keysOf(namespace, key)

    expect(await rawOf().exists(hits, block)).toBe(2)
    const raw = rawOf()
    if (raw instanceof Cluster) {
      expect(await raw.cluster('KEYSLOT', hits)).toEqual(await raw.cluster('KEYSLOT', block))
    }
    expect((await store.hit(other, LONG_MS, 1, 0)).hits).toBe(1)
  })
}

/** The rows both topologies share; `rawOf` reads the server the store writes to. */
function sharedRows(
  namespace: string,
  appOf: () => TestingModule,
  rawOf: () => Redis | Cluster
): void {
  windowRows(namespace, appOf)
  repairRows(namespace, appOf, rawOf)
  recoveryRows(namespace, appOf, rawOf)
}

describe('RedisRateLimitStore E2E (real Redis)', () => {
  const NAMESPACE = 'e2e-rl'
  let redis: StartedRedis
  let app: TestingModule
  let raw: Redis

  beforeAll(async () => {
    redis = await startRedisContainer()
    app = await bootCacheApp({ connection: { url: redis.url }, namespace: NAMESPACE })
    raw = new Redis(redis.url)
  }, 60_000)

  afterAll(async () => {
    raw?.disconnect()
    await app?.close()
    await redis?.container.stop()
  })

  sharedRows(
    NAMESPACE,
    () => app,
    () => raw
  )

  // Item 16: core's conformance suite, unmodified.
  describeRateLimitStoreContract(() => storeOf(app), { describe, it, expect })

  // Item 14: the scope matches both keys, the admin surface lists them, and describeKey reports a TTL.
  it('lists both keys through the scope with a TTL', async () => {
    const store = storeOf(app)
    const key = digest('scope')
    await store.hit(key, LONG_MS, 1, LONG_MS)
    await store.hit(key, LONG_MS, 1, LONG_MS)
    const admin = await bootAdminApp(
      { connection: { url: redis.url }, namespace: NAMESPACE },
      { scopes: [rateLimitScope(app.get(KeyBuilder))] }
    )
    try {
      const service = admin.get(CacheAdminService)
      const page = await service.listKeys('rate-limit')
      const listed = page.entries.map((entry) => entry.key)

      for (const redisKey of keysOf(NAMESPACE, key)) {
        expect(listed).toContain(redisKey)
        expect((await service.describeKey('rate-limit', redisKey)).ttl).toMatchObject({
          kind: 'expiring'
        })
      }
    } finally {
      await admin.close()
    }
  })

  // Item 15: the counters live in the namespace, so a flush resets every limit.
  it('loses its counters to flushNamespace', async () => {
    const store = storeOf(app)
    const key = digest('flush')
    await store.hit(key, LONG_MS, 1, 0)

    await app.get(CacheService).flushNamespace()

    expect((await store.hit(key, LONG_MS, 1, 0)).hits).toBe(1)
  })

  // Item 10: with Redis stopped, a call rejects with a coded error and never resolves to an answer.
  it('rejects while Redis is stopped', async () => {
    const outage = await startRedisContainer()
    const stopped = await bootCacheApp({
      connection: { url: outage.url, commandTimeout: 1_000 },
      namespace: NAMESPACE
    })
    try {
      const store = storeOf(stopped)
      await store.hit(digest('outage'), LONG_MS, 1, 0)
      await outage.container.stop()

      const code = await codeOf(store.hit(digest('outage'), LONG_MS, 1, 0))
      const clearCode = await codeOf(store.clear(digest('outage')))

      const down: string[] = [CACHE_ERROR_CODES.CONNECTION_LOST, CACHE_ERROR_CODES.COMMAND_TIMEOUT]
      expect(down).toContain(code)
      expect(down).toContain(clearCode)
    } finally {
      await stopped.close()
    }
  }, 60_000)
})

describe('RedisRateLimitStore E2E (Redis Cluster)', () => {
  const NAMESPACE = 'e2e-rl-cluster'
  let cluster: StartedRedisCluster
  let app: TestingModule
  let raw: Cluster

  beforeAll(async () => {
    cluster = await startRedisCluster(7230)
    const options: CacheAppOptions = {
      mode: 'cluster',
      cluster: { nodes: cluster.nodes },
      namespace: NAMESPACE
    }
    app = await bootCacheApp(options)
    raw = new Cluster(cluster.nodes)
  }, 180_000)

  afterAll(async () => {
    raw?.disconnect()
    await app?.close()
    await cluster?.container.stop()
  })

  sharedRows(
    NAMESPACE,
    () => app,
    () => raw
  )

  // Item 16 on a cluster.
  describeRateLimitStoreContract(() => storeOf(app), { describe, it, expect })

  // Item 13: two limiter keys that land on different nodes are counted independently.
  it('counts keys on different nodes independently', async () => {
    const store = storeOf(app)
    const nodes = new Map<number, string>()
    for (let i = 0; nodes.size < 2 && i < 200; i += 1) {
      const key = digest(`node-${String(i)}`)
      const slot = Number(await raw.cluster('KEYSLOT', keysOf(NAMESPACE, key)[0]))
      nodes.set(Math.floor(slot / 5_462), key)
    }
    const [one, two] = [...nodes.values()]

    expect(nodes.size).toBe(2)
    expect((await store.hit(one as string, LONG_MS, 1, 0)).hits).toBe(1)
    expect((await store.hit(two as string, LONG_MS, 1, 0)).hits).toBe(1)
    expect((await store.hit(one as string, LONG_MS, 1, 0)).hits).toBe(2)
  })
})

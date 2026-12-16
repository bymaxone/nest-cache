/**
 * End-to-end test of `RedisRateLimitStore` under core's own rate limiter, against a REAL Redis
 * (Testcontainers).
 *
 * Layer: rate-limit, the store as the guard of `@bymax-one/nest-core` drives it.
 *
 * The store refuses any key that is not 64 lowercase hexadecimal characters, so a limiter that
 * handed it another shape would be refused on every request. These rows run the real guard, the
 * real runtime and the real key derivation of core over the store, and read the answer a client
 * would get. The fail mode is `closed` so a refused key shows as a 503, never as an allowed request.
 */
import { BymaxCacheModule } from '@bymax-one/nest-cache'
import { RedisRateLimitStore } from '@bymax-one/nest-cache/rate-limit'
import {
  BYMAX_RATE_LIMIT_STORE,
  BymaxRateLimitGuard,
  BymaxRateLimitModule
} from '@bymax-one/nest-core/rate-limit'
import { Controller, Get, HttpException, Module } from '@nestjs/common'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { Test, type TestingModule } from '@nestjs/testing'
import { Redis } from 'ioredis'

import { startRedisContainer, type StartedRedis } from './helpers/start-redis-container'

const NAMESPACE = 'e2e-rl-core'
const LIMIT = 2
const WINDOW_SECONDS = 60

@Controller('items')
class ItemsController {
  @Get()
  list(): string {
    return 'ok'
  }
}

/** What the guard did to one request: the status a client sees and its `Retry-After`. */
interface Answer {
  readonly status: number
  readonly code: string | undefined
  readonly retryAfter: string | undefined
}

/** A reply that records the headers the guard sets, as Express and Fastify replies accept them. */
class RecordingReply {
  readonly headers = new Map<string, string>()

  header(name: string, value: string): void {
    this.headers.set(name, value)
  }
}

/** Sends one request from an address through core's guard and reports the answer. */
async function request(guard: BymaxRateLimitGuard, address: string): Promise<Answer> {
  const reply = new RecordingReply()
  const incoming = {
    originalUrl: '/items',
    url: '/items',
    route: { path: '/items' },
    socket: { remoteAddress: address }
  }
  const context = new ExecutionContextHost(
    [incoming, reply],
    ItemsController,
    ItemsController.prototype.list
  )
  context.setType('http')
  try {
    await guard.canActivate(context)
  } catch (error: unknown) {
    if (!(error instanceof HttpException)) throw error
    const body = error.getResponse() as { code?: string }
    return {
      status: error.getStatus(),
      code: body.code,
      retryAfter: reply.headers.get('Retry-After')
    }
  }
  return { status: 200, code: undefined, retryAfter: undefined }
}

describe('RedisRateLimitStore under the core rate limiter E2E (real Redis)', () => {
  let redis: StartedRedis
  let app: TestingModule
  let raw: Redis
  let guard: BymaxRateLimitGuard

  beforeAll(async () => {
    redis = await startRedisContainer()

    @Module({
      imports: [
        BymaxCacheModule.forRoot({ connection: { url: redis.url }, namespace: NAMESPACE }),
        BymaxRateLimitModule.forRoot({
          enabled: true,
          failMode: 'closed',
          buckets: [{ name: 'api', limit: LIMIT, windowSeconds: WINDOW_SECONDS, isDefault: true }]
        })
      ],
      controllers: [ItemsController],
      providers: [
        RedisRateLimitStore,
        { provide: BYMAX_RATE_LIMIT_STORE, useExisting: RedisRateLimitStore }
      ]
    })
    class RateLimitedAppModule {}

    app = await Test.createTestingModule({ imports: [RateLimitedAppModule] }).compile()
    await app.init()
    guard = app.get(BymaxRateLimitGuard)
    raw = new Redis(redis.url)
  }, 60_000)

  afterAll(async () => {
    raw?.disconnect()
    await app?.close()
    await redis?.container.stop()
  })

  // The client is counted on the store's own keys: LIMIT allowed, then 429 with a usable Retry-After.
  it('allows the limit, then answers 429 with a Retry-After inside the window', async () => {
    const first = await request(guard, '203.0.113.10')
    const second = await request(guard, '203.0.113.10')
    const third = await request(guard, '203.0.113.10')

    expect([first.status, second.status]).toEqual([200, 200])
    expect(third.status).toBe(429)
    expect(third.code).toBe('BYMAX_TOO_MANY_REQUESTS')
    const retryAfter = Number(third.retryAfter)
    expect(Number.isInteger(retryAfter)).toBe(true)
    expect(retryAfter).toBeGreaterThanOrEqual(1)
    expect(retryAfter).toBeLessThanOrEqual(WINDOW_SECONDS)
  })

  // A different client has its own counter.
  it('does not block a second client', async () => {
    const answers = await Promise.all([
      request(guard, '203.0.113.20'),
      request(guard, '203.0.113.20'),
      request(guard, '203.0.113.20')
    ])
    const other = await request(guard, '203.0.113.21')

    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(1)
    expect(other.status).toBe(200)
  })

  // The counters are in Redis under the namespace, two keys per limited client, both with a tag.
  it('keeps the counters of core limited clients in Redis under the namespace', async () => {
    const keys = await raw.keys(`${NAMESPACE}:rl:*`)

    expect(keys.length).toBeGreaterThanOrEqual(2)
    for (const key of keys) {
      expect(key).toMatch(new RegExp(`^${NAMESPACE}:rl:\\{[0-9a-f]{64}\\}:[hb]$`))
    }
  })
})

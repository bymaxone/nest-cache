/**
 * End-to-end test of both metrics contributors under `@bymax-one/nest-core`'s own discovery.
 *
 * Nothing registers by hand: core finds the two marked providers at bootstrap and hands them its
 * registry. Their series must be on that one instance, which is the `Registry` of the
 * `@prometheus-io/client` this package resolves, and not on the client's global default registry.
 */
import { BYMAX_METRICS_REGISTRY, BymaxCoreModule } from '@bymax-one/nest-core'
import { Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { register, Registry } from '@prometheus-io/client'

import { BymaxCacheModule } from '@bymax-one/nest-cache'
import {
  CACHE_CONNECTION_TALLY,
  CACHE_READY_METRIC,
  CacheConnectionMetrics,
  CacheConnectionTally
} from '@bymax-one/nest-cache/metrics'
import {
  CACHE_OBSERVABILITY,
  CACHE_OPERATIONS_METRIC,
  CacheObservability,
  CacheOperationMetrics,
  combineCacheEvents
} from '@bymax-one/nest-cache/observability'

// Swap real ioredis for the in-memory mock so the app boots without a socket.
jest.mock('ioredis', () => {
  const Mock = require('ioredis-mock')
  return require('../../src/test-helpers/ioredis-module').ioredisModule(Mock, Mock)
})

describe('cache metrics on the registry of nest-core', () => {
  it('publishes both contributors on the one registry core discovers them for', async () => {
    const tally = new CacheConnectionTally()
    const silent = (): void => undefined
    const observability = new CacheObservability({
      logger: { debug: silent, log: silent, warn: silent, error: silent }
    })

    @Module({
      imports: [
        BymaxCoreModule.forRoot({ metrics: { enabled: true, collectDefaultMetrics: false } }),
        BymaxCacheModule.forRoot({
          connection: { host: 'localhost' },
          events: combineCacheEvents(tally.events, observability.events)
        })
      ],
      providers: [
        { provide: CACHE_CONNECTION_TALLY, useValue: tally },
        { provide: CACHE_OBSERVABILITY, useValue: observability },
        CacheConnectionMetrics,
        CacheOperationMetrics
      ]
    })
    class ApplicationModule {}

    const moduleRef = await Test.createTestingModule({ imports: [ApplicationModule] }).compile()
    await moduleRef.init()
    const registry = moduleRef.get<Registry>(BYMAX_METRICS_REGISTRY, { strict: false })
    const text = await registry.metrics()
    const global = await register.metrics()
    await moduleRef.close()

    expect(registry).toBeInstanceOf(Registry)
    expect(text).toContain(`${CACHE_READY_METRIC}{role="main"} 1`)
    expect(text).toContain(`# TYPE ${CACHE_OPERATIONS_METRIC} counter`)
    expect(global).not.toContain('bymax_cache_')
  })
})

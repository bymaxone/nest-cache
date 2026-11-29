/**
 * Unit tests for the TLS options {@link ConnectionManager} hands to ioredis for the sentinels, against a
 * fake ioredis.
 *
 * Layer: server. The sentinels are reached with TLS exactly when the data nodes are.
 */
import { EventEmitter } from 'node:events'

import { applyDefaults } from '../config/default-options'
import { ConnectionManager } from './connection.manager'

import type { BymaxCacheModuleOptions } from '../interfaces/cache-module-options.interface'

interface Captured extends EventEmitter {
  options: Record<string, unknown>
}

// `var`: initialised before the hoisted import runs the mock factory (see connection.manager.spec).
var redisInstances: Captured[]

jest.mock('ioredis', () => {
  class FakeRedis extends EventEmitter {
    status = 'wait'
    options: Record<string, unknown>
    quit = jest.fn().mockResolvedValue('OK')
    disconnect = jest.fn()
    connector = { connect: jest.fn() }
    connect = jest.fn().mockResolvedValue(undefined)
    constructor(options: Record<string, unknown>) {
      super()
      this.options = options
      redisInstances.push(this as unknown as Captured)
    }
  }
  class FakeCluster extends EventEmitter {
    status = 'wait'
    quit = jest.fn().mockResolvedValue('OK')
    disconnect = jest.fn()
  }
  return require('../../test-helpers/ioredis-module').ioredisModule(FakeRedis, FakeCluster)
})

beforeEach(() => {
  redisInstances = []
})

/** Builds a manager from resolved defaults over a connection to `h`. */
function makeManager(options: Partial<BymaxCacheModuleOptions>): ConnectionManager {
  return new ConnectionManager(applyDefaults({ connection: { host: 'h' }, ...options }))
}

describe('the TLS toward the sentinels', () => {
  // With TLS configured for the data nodes, the sentinel connection uses it too: without these
  // two options ioredis talks to the sentinels in cleartext and sends `sentinelPassword` that way.
  it('enables TLS toward the sentinels when connection.tls is set', () => {
    const tls = { servername: 'redis.internal' }
    const manager = makeManager({
      mode: 'sentinel',
      connection: { host: 'h', tls },
      sentinel: {
        name: 'mymaster',
        sentinels: [{ host: 's', port: 26379 }],
        sentinelPassword: 'sp'
      }
    })

    manager.getClient()
    const opts = redisInstances[0]?.options ?? {}
    expect(opts['enableTLSForSentinelMode']).toBe(true)
    expect(opts['sentinelTLS']).toBe(tls)
  })

  // A profile name is accepted in `tls`, but `sentinelTLS` takes an object only: the name travels as
  // `{ profile }`, which the driver resolves the same way.
  it('names a tls profile in an object for the sentinels', () => {
    const manager = makeManager({
      mode: 'sentinel',
      connection: { host: 'h', tls: 'RedisCloudFixed' as never },
      sentinel: { name: 'mymaster', sentinels: [{ host: 's', port: 26379 }] }
    })

    manager.getClient()
    const opts = redisInstances[0]?.options ?? {}
    expect(opts['tls']).toBe('RedisCloudFixed')
    expect(opts['sentinelTLS']).toEqual({ profile: 'RedisCloudFixed' })
  })

  // Sentinel TLS follows the resolved TLS options, so a rediss:// url that gives the data nodes TLS
  // gives the sentinels TLS too.
  it('enables TLS toward the sentinels when a rediss:// connection.url sets it', () => {
    const manager = makeManager({
      mode: 'sentinel',
      connection: { url: 'rediss://h:6379' },
      sentinel: { name: 'mymaster', sentinels: [{ host: 's', port: 26379 }] }
    })

    manager.getClient()
    const opts = redisInstances[0]?.options ?? {}
    expect(opts['enableTLSForSentinelMode']).toBe(true)
    expect(opts['sentinelTLS']).toEqual({})
  })

  // Without connection.tls nothing changes: no TLS option reaches the sentinel connection.
  it('does not enable TLS toward the sentinels when connection.tls is unset', () => {
    const manager = makeManager({
      mode: 'sentinel',
      sentinel: { name: 'mymaster', sentinels: [{ host: 's', port: 26379 }] }
    })

    manager.getClient()
    const opts = redisInstances[0]?.options ?? {}
    expect(opts['enableTLSForSentinelMode']).toBeUndefined()
    expect(opts['sentinelTLS']).toBeUndefined()
  })
})

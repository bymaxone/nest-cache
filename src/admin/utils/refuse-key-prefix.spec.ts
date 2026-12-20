/**
 * Unit tests for the key-prefix refusal: a client that rewrites its keys is never read through.
 *
 * Layer: admin.
 */
import { Cluster } from 'ioredis'

import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import type { IRedisReader } from '../interfaces/redis-reader.interface'

import { refuseKeyPrefix } from './refuse-key-prefix'

/** A reader that carries the given `options`, as an ioredis client does. */
function withOptions(options: unknown): IRedisReader {
  return Object.assign({} as IRedisReader, { options })
}

/** What the refusal throws for a client, or `undefined` when it lets the client through. */
function refusal(client: IRedisReader): unknown {
  try {
    refuseKeyPrefix(client)
  } catch (error) {
    return error instanceof CacheException ? { code: error.code, details: error.details } : error
  }
  return undefined
}

describe('refuseKeyPrefix', () => {
  it('refuses a non-empty keyPrefix', () => {
    expect(refusal(withOptions({ keyPrefix: 'P:' }))).toEqual({
      code: CACHE_ERROR_CODES.INVALID_SCOPE,
      details: { reason: 'connection_has_key_prefix' }
    })
  })

  it('refuses a keyPrefix that is not a string', () => {
    expect(refusal(withOptions({ keyPrefix: 5 }))).toMatchObject({
      code: CACHE_ERROR_CODES.INVALID_SCOPE
    })
    expect(refusal(withOptions({ keyPrefix: null }))).toMatchObject({
      code: CACHE_ERROR_CODES.INVALID_SCOPE
    })
  })

  it('returns the same client when keyPrefix is absent or empty', () => {
    for (const options of [{ keyPrefix: '' }, {}, null, 'P:', undefined]) {
      const client = withOptions(options)
      expect(refuseKeyPrefix(client)).toBe(client)
    }
  })
})

describe('refuseKeyPrefix on a real ioredis Cluster', () => {
  it('refuses a prefix given through redisOptions, which the Cluster exposes as options.keyPrefix', () => {
    const cluster = new Cluster([{ host: '127.0.0.1', port: 1 }], {
      lazyConnect: true,
      redisOptions: { keyPrefix: 'P:' }
    })
    try {
      expect(refusal(cluster as unknown as IRedisReader)).toMatchObject({
        code: CACHE_ERROR_CODES.INVALID_SCOPE
      })
    } finally {
      cluster.disconnect()
    }
  })
})

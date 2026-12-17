/**
 * Listing filters and key counting of {@link CacheAdminService}.
 *
 * Layer: admin.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { FakeReader, build, describeReplies } from './__tests__/cache-admin.fixtures'

/** The error a promise rejects with. */
async function rejection(promise: Promise<unknown>): Promise<CacheException> {
  try {
    await promise
  } catch (error) {
    return error as CacheException
  }
  throw new Error('expected a rejection')
}

describe('CacheAdminService.listKeys filters', () => {
  // The type filter is the server's: the TYPE argument must reach SCAN, not be applied afterwards.
  it('sends SCAN ... TYPE <type> when a type is asked for', async () => {
    const reader = new FakeReader([['0', ['app:a']]], {
      pipelineReplies: describeReplies([['hash', -1]])
    })

    const page = await build(reader).listKeys('cache', { type: 'hash' })

    expect(reader.scanArgs[0]).toEqual(['0', 'MATCH', 'app:*', 'COUNT', 500, 'TYPE', 'hash'])
    expect(page.filters).toEqual({ type: 'hash', expiry: null })
  })

  it('sends no TYPE argument without a type filter', async () => {
    const reader = new FakeReader([['0', []]])

    const page = await build(reader).listKeys('cache')

    expect(reader.scanArgs[0]).toEqual(['0', 'MATCH', 'app:*', 'COUNT', 500])
    expect(page.filters).toEqual({ type: null, expiry: null })
  })

  it('keeps only expiring keys and reports what the scan returned before the filter', async () => {
    const reader = new FakeReader([['0', ['app:a', 'app:b', 'app:c']]], {
      pipelineReplies: describeReplies([
        ['string', 30],
        ['string', -1],
        ['string', -2]
      ])
    })

    const page = await build(reader).listKeys('cache', { expiry: 'expiring' })

    expect(page.entries.map((entry) => entry.key)).toEqual(['app:a'])
    expect(page.sampledCount).toBe(1)
    expect(page.scannedCount).toBe(3)
    expect(page.filters.expiry).toBe('expiring')
  })

  it('keeps only persistent keys, and a vanished key matches neither filter', async () => {
    const reader = new FakeReader([['0', ['app:a', 'app:b', 'app:c']]], {
      pipelineReplies: describeReplies([
        ['string', 30],
        ['string', -1],
        ['string', -2]
      ])
    })

    const page = await build(reader).listKeys('cache', { expiry: 'persistent' })

    expect(page.entries.map((entry) => entry.key)).toEqual(['app:b'])
    expect(page.scannedCount).toBe(3)
  })

  it('reports scannedCount equal to sampledCount without an expiry filter', async () => {
    const reader = new FakeReader([['0', ['app:a', 'app:b']]], {
      pipelineReplies: describeReplies([
        ['string', 30],
        ['string', -1]
      ])
    })

    const page = await build(reader).listKeys('cache')

    expect(page.scannedCount).toBe(2)
    expect(page.sampledCount).toBe(2)
  })

  it.each([
    ['type', { type: 'nope' }],
    ['type', { type: 'other' }],
    ['type', { type: '' }],
    ['type', { type: null }],
    ['type', { type: 7 }],
    ['expiry', { expiry: 'soon' }],
    ['expiry', { expiry: '' }],
    ['expiry', { expiry: null }]
  ])('refuses an invalid %s with INVALID_QUERY before any command is sent', async (option, bad) => {
    const reader = new FakeReader()

    const error = await rejection(build(reader).listKeys('cache', bad as never))

    expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_QUERY)
    expect(error.getResponse()).toMatchObject({ error: { details: { option } } })
    expect(reader.scanArgs).toEqual([])
  })

  it('never echoes the refused value', async () => {
    const error = await rejection(
      build(new FakeReader()).listKeys('cache', { type: 'SECRET-VALUE' as never })
    )

    expect(JSON.stringify(error.getResponse())).not.toContain('SECRET-VALUE')
  })
})

describe('CacheAdminService.countKeys', () => {
  it('counts with SCAN alone and returns no key name', async () => {
    const reader = new FakeReader([['0', ['app:a', 'app:b']]])

    const count = await build(reader).countKeys('cache')

    expect(count).toEqual({
      scopeId: 'cache',
      count: 2,
      isComplete: true,
      cursor: null,
      scanRoundsLimit: 100
    })
    expect(reader.pipelines).toEqual([])
    expect(reader.calls).toEqual([])
  })

  it('counts a key the scan returned twice once', async () => {
    const reader = new FakeReader([
      ['5', ['app:a', 'app:b']],
      ['0', ['app:b', 'app:c']]
    ])

    const count = await build(reader).countKeys('cache')

    expect(count.count).toBe(3)
  })

  it('stops after scanRoundsLimit rounds and returns the cursor to continue from', async () => {
    const reader = new FakeReader([['7', ['app:a']]])

    const count = await build(reader, { scanRoundsLimit: 3 }).countKeys('cache')

    expect(reader.scanArgs).toHaveLength(3)
    expect(count).toMatchObject({ isComplete: false, cursor: '7', count: 1, scanRoundsLimit: 3 })
  })

  it('does not stop at scanLimit keys: only the round budget bounds a count', async () => {
    const batch = Array.from({ length: 4 }, (_, index) => `app:${index}`)
    const reader = new FakeReader([
      ['5', batch],
      ['0', ['app:z']]
    ])

    const count = await build(reader, { scanLimit: 2 }).countKeys('cache')

    expect(count).toMatchObject({ count: 5, isComplete: true })
  })

  it('resumes from the cursor it is given and sends the type filter', async () => {
    const reader = new FakeReader([['0', ['app:a']]])

    await build(reader).countKeys('cache', { cursor: '42', type: 'zset' })

    expect(reader.scanArgs[0]).toEqual(['42', 'MATCH', 'app:*', 'COUNT', 500, 'TYPE', 'zset'])
  })

  it('counts a scope that withholds values', async () => {
    const reader = new FakeReader([['0', ['auth:1']]])

    const count = await build(reader).countKeys('auth')

    expect(count.count).toBe(1)
  })

  it('refuses an invalid type with INVALID_QUERY before any command is sent', async () => {
    const reader = new FakeReader()

    const error = await rejection(build(reader).countKeys('cache', { type: 'x' as never }))

    expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_QUERY)
    expect(reader.scanArgs).toEqual([])
  })

  it('refuses an undeclared scope', async () => {
    const error = await rejection(build(new FakeReader()).countKeys('nope'))

    expect(error.code).toBe(CACHE_ERROR_CODES.SCOPE_NOT_FOUND)
  })
})

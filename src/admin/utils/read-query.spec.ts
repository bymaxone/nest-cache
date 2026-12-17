/**
 * Unit tests for the listing filter validators.
 *
 * Layer: admin.
 */
import { readExpiryFilter, readFilters, readTypeFilter } from './read-query'

describe('readTypeFilter', () => {
  it.each(['string', 'hash', 'set', 'list', 'zset', 'stream'])('accepts %s', (type) => {
    expect(readTypeFilter(type)).toBe(type)
  })

  it('treats undefined as no filter', () => {
    expect(readTypeFilter(undefined)).toBeNull()
  })

  it.each(['other', '', 'HASH', ' hash', null, 0, {}, ['hash']])('refuses %p', (bad) => {
    expect(() => readTypeFilter(bad)).toThrow(
      expect.objectContaining({ code: 'cache.invalid_query' })
    )
  })
})

describe('readExpiryFilter', () => {
  it.each(['expiring', 'persistent'])('accepts %s', (expiry) => {
    expect(readExpiryFilter(expiry)).toBe(expiry)
  })

  it('treats undefined as no filter', () => {
    expect(readExpiryFilter(undefined)).toBeNull()
  })

  it.each(['soon', '', null, 1, true])('refuses %p', (bad) => {
    expect(() => readExpiryFilter(bad)).toThrow(
      expect.objectContaining({ code: 'cache.invalid_query' })
    )
  })
})

describe('readFilters', () => {
  it('reads both', () => {
    expect(readFilters({ type: 'set', expiry: 'persistent' })).toEqual({
      type: 'set',
      expiry: 'persistent'
    })
  })

  it('defaults both to null', () => {
    expect(readFilters({})).toEqual({ type: null, expiry: null })
  })

  it.each([
    ['null', null, 'null'],
    ['a number', 3, 'number']
  ])('reports %s as its type only', (_name, value, received) => {
    let error: unknown
    try {
      readFilters({ type: value as never })
    } catch (caught) {
      error = caught
    }

    expect((error as { getResponse(): unknown }).getResponse()).toMatchObject({
      error: { details: { option: 'type', received } }
    })
  })

  it('reports the type option first when both are invalid', () => {
    let error: unknown
    try {
      readFilters({ type: 'x', expiry: 'y' })
    } catch (caught) {
      error = caught
    }

    expect((error as { getResponse(): unknown }).getResponse()).toMatchObject({
      error: { details: { option: 'type', received: 'string' } }
    })
  })
})

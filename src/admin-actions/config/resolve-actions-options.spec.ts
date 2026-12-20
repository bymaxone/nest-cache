/**
 * Unit tests for the removal options: the sink is required, the limits default and are bounded.
 *
 * Layer: admin-actions.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { resolveActionsOptions } from './resolve-actions-options'

import type { BymaxCacheAdminActionsModuleOptions } from '../interfaces/actions-options.interface'

const audit = { record: (): void => undefined }

/** Reads the details a refusal carries. */
const detailsOf = (options: unknown): Record<string, unknown> => {
  try {
    resolveActionsOptions(options as BymaxCacheAdminActionsModuleOptions)
  } catch (error) {
    return (error as CacheException).details ?? {}
  }
  throw new Error('expected a refusal')
}

describe('resolveActionsOptions', () => {
  it('defaults the limits and the registration', () => {
    expect(resolveActionsOptions({ audit })).toEqual({
      audit,
      unlinkBatchLimit: 100,
      invalidateRoundsLimit: 100,
      areConnectionsDisjoint: false,
      isGlobal: false
    })
  })

  it('keeps what the host wrote', () => {
    const resolved = resolveActionsOptions({
      audit,
      unlinkBatchLimit: 7,
      invalidateRoundsLimit: 9,
      areConnectionsDisjoint: true,
      isGlobal: true
    })

    expect(resolved).toMatchObject({
      unlinkBatchLimit: 7,
      invalidateRoundsLimit: 9,
      areConnectionsDisjoint: true,
      isGlobal: true
    })
    expect(Object.isFrozen(resolved)).toBe(true)
  })

  it.each([
    ['no option at all', undefined],
    ['null', null],
    ['a function', (): void => undefined],
    ['an object without record', {}],
    ['a record that is not a function', { record: 1 }]
  ])('answers AUDIT_UNAVAILABLE for %s as the sink', (_name, sink) => {
    const attempt = (): unknown => resolveActionsOptions({ audit: sink } as never)

    expect(attempt).toThrow(CacheException)
    try {
      attempt()
    } catch (error) {
      expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.AUDIT_UNAVAILABLE)
    }
  })

  it.each([
    ['unlinkBatchLimit', 0],
    ['unlinkBatchLimit', 1.5],
    ['unlinkBatchLimit', -1],
    ['invalidateRoundsLimit', 0],
    ['invalidateRoundsLimit', Number.NaN]
  ])('refuses %s = %s', (option, value) => {
    expect(detailsOf({ audit, [option]: value })).toMatchObject({ option })
  })

  it.each([
    ['unlinkBatchLimit', 10_000, 10_001],
    ['invalidateRoundsLimit', 10_000, 10_001]
  ])('accepts %s at %s and refuses %s', (option, ok, tooMany) => {
    expect(() => resolveActionsOptions({ audit, [option]: ok })).not.toThrow()
    expect(detailsOf({ audit, [option]: tooMany })).toMatchObject({ option, max: ok })
  })
})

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
    expect(detailsOf({ audit, [option]: value })).toMatchObject({
      option,
      reason: `${option} must be a positive integer`
    })
  })

  it.each([
    ['unlinkBatchLimit', 10_000, 10_001],
    ['invalidateRoundsLimit', 10_000, 10_001]
  ])('accepts %s at %s and refuses %s', (option, ok, tooMany) => {
    expect(() => resolveActionsOptions({ audit, [option]: ok })).not.toThrow()
    expect(detailsOf({ audit, [option]: tooMany })).toMatchObject({
      option,
      max: ok,
      reason: `${option} is too large`
    })
  })

  // A truthy non-boolean would switch off the cross-connection veto, so only a boolean is accepted.
  it.each([['false'], ['true'], [1], [0], [null], [{}]])(
    'refuses areConnectionsDisjoint = %s',
    (value) => {
      expect(detailsOf({ audit, areConnectionsDisjoint: value as never })).toMatchObject({
        option: 'areConnectionsDisjoint',
        reason: 'areConnectionsDisjoint must be a boolean'
      })
    }
  )

  it.each([[true], [false]])('accepts areConnectionsDisjoint = %s', (value) => {
    expect(() => resolveActionsOptions({ audit, areConnectionsDisjoint: value })).not.toThrow()
  })

  it.each([['unlinkBatchLimit'], ['invalidateRoundsLimit']])(
    'refuses a string for %s',
    (option) => {
      expect(detailsOf({ audit, [option]: '5' as never })).toMatchObject({ option })
    }
  )

  // A truthy non-boolean such as 'false' would register the module globally.
  it.each([['false'], ['true'], [1], [0], [null], [{}]])('refuses isGlobal = %s', (value) => {
    expect(detailsOf({ audit, isGlobal: value as never })).toMatchObject({
      option: 'isGlobal',
      reason: 'isGlobal must be a boolean'
    })
  })
})

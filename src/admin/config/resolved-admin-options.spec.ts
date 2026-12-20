/**
 * Unit tests for `resolveAdminOptions`: every default applies when only scopes are given, each
 * override is honoured, a malformed scope list or an out-of-range limit or timeout is refused with
 * the offending option named, and the resolved options are frozen.
 *
 * Layer: admin.
 */
import { CACHE_ERROR_CODES } from '../../server/errors/cache-error-codes'
import { CacheException } from '../../server/errors/cache.exception'
import {
  DEFAULT_DEGRADED_ABOVE_MS,
  DEFAULT_AUDIT_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_SCAN_LIMIT,
  DEFAULT_COMMAND_BATCH_LIMIT,
  DEFAULT_REVEAL_LIMIT,
  DEFAULT_REVEAL_STRING_LIMIT
} from '../constants/admin-defaults'
import { resolveAdminOptions } from './resolved-admin-options'

import type { CacheScope } from '../interfaces/cache-scope.interface'

/** One valid scope, enough to get past scope validation in every case. */
const SCOPES: readonly CacheScope[] = [
  { id: 'cache', label: 'Cache', pattern: 'app:*', isReadable: true, origin: 'the namespace' }
]

/**
 * Asserts a thrown CacheException carries the expected code and exact `details`.
 * Pinning `details` kills the mutants that blank a throw site's object or its
 * string literals.
 */
const expectCode = (fn: () => void, code: string, details?: Record<string, unknown>): void => {
  expect(fn).toThrow(CacheException)
  try {
    fn()
  } catch (error) {
    expect((error as CacheException).code).toBe(code)
    if (details) {
      expect((error as CacheException).details).toEqual(details)
    }
  }
}

describe('resolveAdminOptions', () => {
  // Every threshold has a documented default so a consumer can wire the module
  // with scopes alone.
  it('applies every default when only scopes are supplied', () => {
    const resolved = resolveAdminOptions({ scopes: SCOPES })
    expect(resolved.degradedAboveMs).toBe(DEFAULT_DEGRADED_ABOVE_MS)
    expect(resolved.probeTimeoutMs).toBe(DEFAULT_PROBE_TIMEOUT_MS)
    expect(resolved.auditTimeoutMs).toBe(DEFAULT_AUDIT_TIMEOUT_MS)
    expect(resolved.scanLimit).toBe(DEFAULT_SCAN_LIMIT)
    expect(resolved.commandBatchLimit).toBe(DEFAULT_COMMAND_BATCH_LIMIT)
    expect(resolved.revealLimit).toBe(DEFAULT_REVEAL_LIMIT)
    expect(resolved.revealStringLimit).toBe(DEFAULT_REVEAL_STRING_LIMIT)
    expect(resolved.isGlobal).toBe(false)
  })

  // An administration surface is wired where it is used, so global registration
  // is opt-in — the opposite of the cache module's default, and deliberately so.
  it('does not register globally by default', () => {
    expect(resolveAdminOptions({ scopes: SCOPES }).isGlobal).toBe(false)
  })

  // Every threshold must be overridable. A default that cannot be changed is a
  // hard-coded value with extra steps.
  it('honours every supplied override', () => {
    const resolved = resolveAdminOptions({
      scopes: SCOPES,
      degradedAboveMs: 10,
      probeTimeoutMs: 20,
      auditTimeoutMs: 25,
      scanLimit: 30,
      commandBatchLimit: 40,
      revealLimit: 50,
      revealStringLimit: 60,
      isGlobal: true
    })
    expect(resolved).toMatchObject({
      degradedAboveMs: 10,
      probeTimeoutMs: 20,
      auditTimeoutMs: 25,
      scanLimit: 30,
      commandBatchLimit: 40,
      revealLimit: 50,
      revealStringLimit: 60,
      isGlobal: true
    })
  })

  // Scope validation is delegated, not duplicated — a malformed scope must still
  // fail at wiring through this entry point.
  it('rejects a malformed scope list', () => {
    expect(() => resolveAdminOptions({ scopes: [] })).toThrow(CacheException)
  })

  // A non-positive threshold is not a tuning choice, it is a broken surface: a
  // zero degraded threshold marks a healthy cache degraded, and a zero probe
  // timeout reports every cache down without asking.
  it.each([
    ['degradedAboveMs', 0],
    ['degradedAboveMs', -1],
    ['probeTimeoutMs', 0],
    ['auditTimeoutMs', 0],
    ['scanLimit', 0],
    ['commandBatchLimit', 0],
    ['revealLimit', 0],
    ['revealStringLimit', 0]
  ])('rejects %s of %p', (field, value) => {
    expect(() => resolveAdminOptions({ scopes: SCOPES, [field]: value })).toThrow(CacheException)
  })

  // The scan-round cap is a loop bound: a whole number from 1 to 10 000, 100 by default.
  it('defaults scanRoundsLimit to 100', () => {
    expect(resolveAdminOptions({ scopes: SCOPES }).scanRoundsLimit).toBe(100)
  })

  it.each([1, 10_000])('accepts a scanRoundsLimit of %p', (value) => {
    expect(resolveAdminOptions({ scopes: SCOPES, scanRoundsLimit: value }).scanRoundsLimit).toBe(
      value
    )
  })

  it.each([0, -1, 1.5, NaN, Infinity])('rejects a scanRoundsLimit of %p', (value) => {
    expectCode(
      () => resolveAdminOptions({ scopes: SCOPES, scanRoundsLimit: value }),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      {
        reason: 'scanRoundsLimit must be a positive integer',
        option: 'scanRoundsLimit',
        received: Number.isFinite(value) ? value : String(value)
      }
    )
  })

  it('rejects a scanRoundsLimit above 10 000', () => {
    expectCode(
      () => resolveAdminOptions({ scopes: SCOPES, scanRoundsLimit: 10_001 }),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      {
        reason: 'scanRoundsLimit is too large',
        option: 'scanRoundsLimit',
        received: 10_001,
        max: 10_000
      }
    )
  })

  // The probe timeout feeds setTimeout, which stores a delay above 2^31-1 ms as 1 ms: the probe
  // would report the cache down before asking it anything.
  it('rejects a probe timeout above the largest delay setTimeout honours', () => {
    expectCode(
      () => resolveAdminOptions({ scopes: SCOPES, probeTimeoutMs: 2 ** 31 }),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      {
        reason: 'probeTimeoutMs is too large',
        option: 'probeTimeoutMs',
        received: 2 ** 31,
        max: 2 ** 31 - 1
      }
    )
  })

  it('accepts a probe timeout of exactly 2^31-1', () => {
    expect(
      resolveAdminOptions({ scopes: SCOPES, probeTimeoutMs: 2 ** 31 - 1 }).probeTimeoutMs
    ).toBe(2 ** 31 - 1)
  })

  // The rejection names the option and the number received, so a consumer fixes the line
  // they wrote rather than searching for it.
  it('names the offending option and value', () => {
    try {
      resolveAdminOptions({ scopes: SCOPES, scanLimit: 0 })
    } catch (error) {
      expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.INVALID_SCOPE)
      expect((error as CacheException).details).toEqual({
        reason: 'scanLimit must be a positive integer',
        option: 'scanLimit',
        received: 0
      })
    }
    expect.hasAssertions()
  })

  // Each rejection must name ITS OWN option. One shared assertion would let every
  // name but the tested one drift to something else — and the name is the whole
  // value of the message to whoever has to find the line they wrote.
  it.each([
    ['degradedAboveMs'],
    ['probeTimeoutMs'],
    ['scanLimit'],
    ['commandBatchLimit'],
    ['revealLimit'],
    ['revealStringLimit']
  ])('names %s as the offending option', (option) => {
    expectCode(
      () => resolveAdminOptions({ scopes: SCOPES, [option]: 0 }),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      { reason: `${option} must be a positive integer`, option, received: 0 }
    )
  })

  // A non-integer limit would make a cap ambiguous — 2.5 keys is not a page size.
  it('rejects a fractional limit', () => {
    expect(() => resolveAdminOptions({ scopes: SCOPES, scanLimit: 2.5 })).toThrow(CacheException)
  })

  // The resolved object is frozen: thresholds decided at wiring must not be
  // editable by anything that later holds them.
  it('freezes the resolved options', () => {
    expect(Object.isFrozen(resolveAdminOptions({ scopes: SCOPES }))).toBe(true)
  })
})

describe('resolveAdminOptions audit sink', () => {
  it('keeps no sink by default', () => {
    expect(resolveAdminOptions({ scopes: SCOPES }).audit).toBeUndefined()
  })

  it('keeps the sink it is given', () => {
    const audit = { record: jest.fn() }

    expect(resolveAdminOptions({ scopes: SCOPES, audit }).audit).toBe(audit)
  })

  it.each([
    ['a string', 'sink'],
    ['null', null],
    ['an object without record', {}],
    ['an object whose record is not a function', { record: 1 }]
  ])('refuses %s with INVALID_SCOPE naming only the option', (_name, bad) => {
    let error: unknown
    try {
      resolveAdminOptions({ scopes: SCOPES, audit: bad as never })
    } catch (caught) {
      error = caught
    }

    expect(error).toMatchObject({ code: 'cache.invalid_scope' })
    expect((error as { getResponse(): unknown }).getResponse()).toMatchObject({
      error: {
        details: { option: 'audit', reason: 'audit must be an object with a record function' }
      }
    })
  })
})

describe('auditTimeoutMs', () => {
  it('refuses a value above the largest delay setTimeout honours', () => {
    expectCode(
      () => resolveAdminOptions({ scopes: SCOPES, auditTimeoutMs: 2 ** 31 }),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      {
        reason: 'auditTimeoutMs is too large',
        option: 'auditTimeoutMs',
        received: 2 ** 31,
        max: 2 ** 31 - 1
      }
    )
  })

  it('accepts exactly 2^31-1', () => {
    expect(
      resolveAdminOptions({ scopes: SCOPES, auditTimeoutMs: 2 ** 31 - 1 }).auditTimeoutMs
    ).toBe(2 ** 31 - 1)
  })

  // Every numeric option is a loop bound or a timer: a string or NaN must stop the boot, and each
  // refusal names its own option.
  it.each([
    'degradedAboveMs',
    'probeTimeoutMs',
    'auditTimeoutMs',
    'scanLimit',
    'scanRoundsLimit',
    'commandBatchLimit',
    'revealLimit',
    'revealStringLimit'
  ])('refuses a string or NaN for %s', (field) => {
    for (const value of ['5', Number.NaN]) {
      expect(() => resolveAdminOptions({ scopes: SCOPES, [field]: value as never })).toThrow(
        expect.objectContaining({ details: expect.objectContaining({ option: field }) })
      )
    }
  })

  // A truthy non-boolean such as 'false' would register the module globally.
  it.each([['false'], ['true'], [1], [0], [null], [{}]])('refuses isGlobal = %p', (value) => {
    expect(() => resolveAdminOptions({ scopes: SCOPES, isGlobal: value as never })).toThrow(
      expect.objectContaining({
        details: expect.objectContaining({
          option: 'isGlobal',
          reason: 'isGlobal must be a boolean'
        })
      })
    )
  })

  it.each([[true], [false]])('accepts isGlobal = %p', (value) => {
    expect(resolveAdminOptions({ scopes: SCOPES, isGlobal: value }).isGlobal).toBe(value)
  })
})

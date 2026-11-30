/**
 * Unit tests for the maintenance-relaxed timeouts in {@link validateOptions}:
 * `maintRelaxedCommandTimeout` and `maintRelaxedSocketTimeout`, in the `connection` block (standalone
 * and sentinel) and in `cluster.options.redisOptions`.
 *
 * Layer: server. ioredis hands `Math.max(<timeout>, <relaxed>)` to `setTimeout` during a maintenance
 * window. `NaN`, an infinity or a delay above 2^31-1 ms makes that timer fire after 1 ms, so the
 * option meant to lengthen the timeout shortens it; those are refused. A negative value, which
 * `Math.max` discards, and a fraction, which the timer keeps, are accepted as they boot today.
 */
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { validateOptions } from './default-options'

import type { BymaxCacheModuleOptions } from '../interfaces/cache-module-options.interface'

type Spelling = 'standalone' | 'sentinel' | 'cluster'

/** Options that carry `value` in `option`, in the place a mode takes it from. */
function withOption(spelling: Spelling, option: string, value: unknown): BymaxCacheModuleOptions {
  if (spelling === 'standalone') {
    return { connection: { host: 'h', [option]: value } } as BymaxCacheModuleOptions
  }
  if (spelling === 'sentinel') {
    return {
      mode: 'sentinel',
      sentinel: { name: 'primary', sentinels: [{ host: 'h', port: 26379 }] },
      connection: { [option]: value }
    } as BymaxCacheModuleOptions
  }
  return {
    mode: 'cluster',
    cluster: { nodes: [{ host: 'h', port: 7000 }], options: { redisOptions: { [option]: value } } }
  } as BymaxCacheModuleOptions
}

/** The `details` of the exception `validateOptions` throws for `options`, or `undefined` when it does not throw. */
function refusal(options: BymaxCacheModuleOptions): Record<string, unknown> | undefined {
  try {
    validateOptions(options)
  } catch (error) {
    expect(error).toBeInstanceOf(CacheException)
    expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
    return (error as CacheException).details ?? undefined
  }
  return undefined
}

const MAX = 2 ** 31 - 1

describe.each(['standalone', 'sentinel', 'cluster'] as const)(
  'maintenance-relaxed timeouts (%s)',
  (spelling) => {
    const where = spelling === 'cluster' ? 'cluster.options.redisOptions' : 'connection'

    describe.each(['maintRelaxedCommandTimeout', 'maintRelaxedSocketTimeout'])('%s', (option) => {
      // Scenario: a value the timer would store as 1 ms, or one that is not a number at all.
      // Rule: it is refused at boot naming the option, the type of the value and the largest delay.
      it.each([NaN, Infinity, -Infinity, MAX + 1, 1e21, '10000'])('refuses %p', (value) => {
        const details = refusal(withOption(spelling, option, value))

        expect(details).toEqual({
          option: `${where}.${option}`,
          reason: `${where}.${option} not a valid timer delay`,
          received:
            typeof value === 'number'
              ? Number.isFinite(value)
                ? value
                : String(value)
              : 'a string',
          max: MAX
        })
      })

      // Scenario: a value the timer keeps as it is, or one Math.max discards in favour of the
      // ordinary timeout. Rule: it is accepted, so a configuration that boots today still boots.
      it.each([MAX, 10_000, 1.5, 1e-7, 0, -5])('accepts %p', (value) => {
        expect(refusal(withOption(spelling, option, value))).toBeUndefined()
      })

      // Scenario: the option is not set, or set to null.
      // Rule: nothing is refused; the driver's own default applies.
      it.each([undefined, null])('accepts the option as %p', (value) => {
        expect(refusal(withOption(spelling, option, value))).toBeUndefined()
      })
    })
  }
)

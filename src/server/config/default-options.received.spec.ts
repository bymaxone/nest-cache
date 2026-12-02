/**
 * Unit tests for what an `INVALID_OPTIONS` refusal in {@link validateOptions} echoes of the value it
 * refused: the option name and the value's type, a finite number as itself, and nothing else.
 *
 * Layer: server. A configured value can be a credential or a token pasted into the wrong option, and
 * a refusal reaches logs and error reporters, so it must never carry the value itself.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'

import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { validateOptions } from './default-options'

import type { BymaxCacheModuleOptions } from '../interfaces/cache-module-options.interface'

/**
 * The marker a rendering must not carry. A rendering holds the error's stack, and the stack holds the
 * checkout path, so the marker is a string no path is likely to hold: a common word such as 'SENTINEL' fails
 * the check whenever the checkout path contains it.
 */
const MARK = 'QZVKXMARK'

const SENTINEL = `${MARK}-secret-value`

/** Each validated option, with the options that carry one value of it. */
const SPELLINGS: ReadonlyArray<readonly [string, (value: unknown) => BymaxCacheModuleOptions]> = [
  [
    'connection.port',
    (v): BymaxCacheModuleOptions =>
      ({ connection: { host: 'h', port: v } }) as BymaxCacheModuleOptions
  ],
  [
    'connection.db',
    (v): BymaxCacheModuleOptions =>
      ({ connection: { host: 'h', db: v } }) as BymaxCacheModuleOptions
  ],
  [
    'connection.keepAlive',
    (v): BymaxCacheModuleOptions =>
      ({ connection: { host: 'h', keepAlive: v } }) as BymaxCacheModuleOptions
  ],
  [
    'connection.maxRetriesPerRequest',
    (v): BymaxCacheModuleOptions =>
      ({ connection: { host: 'h', maxRetriesPerRequest: v } }) as BymaxCacheModuleOptions
  ],
  [
    'connection.connectTimeout',
    (v): BymaxCacheModuleOptions =>
      ({ connection: { host: 'h', connectTimeout: v } }) as BymaxCacheModuleOptions
  ],
  [
    'connection.commandTimeout',
    (v): BymaxCacheModuleOptions =>
      ({ connection: { host: 'h', commandTimeout: v } }) as BymaxCacheModuleOptions
  ],
  [
    'shutdownTimeoutMs',
    (v): never => ({ connection: { host: 'h' }, shutdownTimeoutMs: v }) as never
  ],
  [
    'pubsubMaxConcurrentHandlers',
    (v): never => ({ connection: { host: 'h' }, pubsubMaxConcurrentHandlers: v }) as never
  ],
  [
    'pubsubMaxQueuedMessages',
    (v): never =>
      ({
        connection: { host: 'h' },
        pubsubMaxConcurrentHandlers: 1,
        pubsubMaxQueuedMessages: v
      }) as never
  ],
  ...(['password', 'username', 'tls', 'lazyConnect'] as const).map(
    (option) =>
      [
        `connection.${option} in cluster mode`,
        (v: unknown): BymaxCacheModuleOptions =>
          ({
            mode: 'cluster',
            cluster: { nodes: [{ host: 'n', port: 6379 }] },
            connection: { host: 'h', [option]: v }
          }) as BymaxCacheModuleOptions
      ] as const
  ),
  ...(['keepAlive', 'maxRetriesPerRequest', 'connectTimeout', 'commandTimeout', 'db'] as const).map(
    (option) =>
      [
        `cluster.options.redisOptions.${option}`,
        (v: unknown): BymaxCacheModuleOptions =>
          ({
            mode: 'cluster',
            cluster: {
              nodes: [{ host: 'n', port: 6379 }],
              options: { redisOptions: { [option]: v } }
            }
          }) as BymaxCacheModuleOptions
      ] as const
  )
]

/** The exception `validateOptions` throws for `options`, or `undefined` when it does not throw. */
function refusal(options: BymaxCacheModuleOptions): CacheException | undefined {
  try {
    validateOptions(options)
  } catch (error) {
    return error as CacheException
  }
  return undefined
}

const SECRETS: ReadonlyArray<readonly [string, unknown, string]> = [
  ['a string', SENTINEL, 'a string'],
  ['a symbol', Symbol(SENTINEL), 'a symbol'],
  ['a function', Object.defineProperty(() => 1, 'name', { value: SENTINEL }), 'a function'],
  ['an object', { token: SENTINEL }, 'an object'],
  ['an array', [SENTINEL], 'an array'],
  ['a boolean', true, 'a boolean'],
  ['a bigint', BigInt(7), 'a bigint'],
  ['null', null, 'null']
]

describe.each(SPELLINGS)('refusal details of %s', (name, build) => {
  // Scenario: the option holds a string, a symbol, a function or an object carrying a sentinel.
  // Rule: the refusal names the option and the type received, and no part of the value appears in the
  // details, the message or anything a logger renders from the exception.
  // `null` is an unset option everywhere but `maxRetriesPerRequest`, where it is the driver's "retry
  // forever": only there is it a value to refuse (the unset spellings are in connection.manager.unset.spec).
  it.each(
    SECRETS.filter(
      ([label]) => label !== 'null' || /maxRetriesPerRequest|password|username|tls/.test(name)
    )
  )('names %s and echoes none of it', (_label, value, received) => {
    const error = refusal(build(value))

    expect(error).toBeInstanceOf(CacheException)
    expect(error?.code).toBe(CACHE_ERROR_CODES.INVALID_OPTIONS)
    expect(error?.details).toMatchObject({ received })
    expect(error?.details).not.toHaveProperty('value')
    for (const rendered of [
      JSON.stringify(error),
      String(error?.message),
      inspect(error, { depth: 9 })
    ]) {
      expect(rendered).not.toContain(MARK)
    }
  })

  // Scenario: the option holds a finite number out of range.
  // Rule: the number is printed as it is: it is a quantity, not a secret. A credential is the exception:
  // a numeric password is still a password, so a credential is reported as the type only.
  const credential = /password|username/.test(name)
  it(
    credential
      ? 'reports a finite number out of range as the type only'
      : 'prints a finite number out of range',
    () => {
      const error = refusal(build(-3.5))

      expect(error?.details).toMatchObject({ received: credential ? 'a number' : -3.5 })
      expect(error?.details).not.toHaveProperty('value')
    }
  )

  // Scenario: the option holds NaN or an infinity.
  // Rule: they are named as what they are, not collapsed into "a number"; a credential is the type only.
  it.each([NaN, Infinity, -Infinity])(
    credential
      ? 'reports the non-finite number %p as the type only'
      : 'names the non-finite number %p',
    (value) => {
      expect(refusal(build(value))?.details).toMatchObject({
        received: credential ? 'a number' : String(value)
      })
    }
  )
})

describe('INVALID_OPTIONS sites in default-options.ts', () => {
  // Scenario: a refusal is added or changed in default-options.ts.
  // Rule: every refusal of an option value goes through refuseOption, which is the one place that
  // describes the value; the INVALID_OPTIONS thrown directly name no value at all: the queue bound without a concurrency bound, and an option that could not be read. The source
  // is read as the mutation runner instruments it, so the check counts a name and never a spelling.
  it('throws INVALID_OPTIONS directly only where no option value is involved', () => {
    const source = readFileSync(join(__dirname, 'default-options.ts'), 'utf8')

    expect(source.match(/CACHE_ERROR_CODES\.INVALID_OPTIONS/g)).toHaveLength(2)
  })
})

/** A value of each kind a host can hand over, every one carrying the sentinel where it can. */
const HOLDERS: ReadonlyArray<readonly [string, unknown, number | string]> = [
  ['a symbol', Symbol(SENTINEL), 'a symbol'],
  ['a function', Object.defineProperty(() => 1, 'name', { value: SENTINEL }), 'a function'],
  ['an object', { token: SENTINEL }, 'an object'],
  ['an array', [SENTINEL], 'an array'],
  ['a boolean', true, 'a boolean'],
  ['a number', 42, 42]
]

/** Every key and namespace option, with how to refuse it by value and by a string that carries the sentinel. */
const NAMESPACE_SPELLINGS: ReadonlyArray<
  readonly [string, (value: unknown) => BymaxCacheModuleOptions, readonly string[]]
> = [
  [
    'namespace',
    (v): never => ({ connection: { host: 'h' }, namespace: v }) as never,
    [`${SENTINEL}*`, `${SENTINEL}?`, `${SENTINEL}[`, `${SENTINEL}\\`, `${SENTINEL}:x`]
  ],
  ['keySeparator', (v): never => ({ connection: { host: 'h' }, keySeparator: v }) as never, ['']],
  [
    'keySeparator under strict',
    (v): never => ({ connection: { host: 'h' }, keyEscaping: 'strict', keySeparator: v }) as never,
    [`${SENTINEL}%`, `${SENTINEL}*`, `${SENTINEL}\ud800`, `${SENTINEL}\u{1F600}`]
  ],
  [
    'keyEscaping',
    (v): never => ({ connection: { host: 'h' }, keyEscaping: v }) as never,
    [`${SENTINEL}-mode`]
  ]
]

describe.each(NAMESPACE_SPELLINGS)(
  'INVALID_NAMESPACE refusal details of %s',
  (name, build, strings) => {
    const option = name.split(' ')[0] as string

    // Scenario: the option holds a string carrying the sentinel that the rules refuse.
    // Rule: the refusal names the option and `a string`; no part of the string appears anywhere.
    it.each(strings)('names a refused string %j and echoes none of it', (value) => {
      const error = refusal(build(value))

      expect(error).toBeInstanceOf(CacheException)
      expect(error?.code).toBe(CACHE_ERROR_CODES.INVALID_NAMESPACE)
      expect(error?.details).toMatchObject({ option, received: 'a string' })
      for (const key of ['namespace', 'separator', 'keyEscaping', 'value']) {
        expect(error?.details).not.toHaveProperty(key)
      }
      for (const rendered of [
        JSON.stringify(error),
        String(error?.message),
        inspect(error, { depth: 9 })
      ]) {
        expect(rendered).not.toContain(MARK)
      }
    })

    // Scenario: the option holds something that is not a string.
    // Rule: a refusal, never a TypeError from a string method, naming the type and echoing none of it.
    it.each(HOLDERS)(
      'refuses %s with a CacheException that names its type',
      (_label, value, received) => {
        const error = refusal(build(value))

        expect(error).toBeInstanceOf(CacheException)
        expect(error?.code).toBe(CACHE_ERROR_CODES.INVALID_NAMESPACE)
        expect(error?.details).toMatchObject({
          reason: `${option} ${option === 'keyEscaping' ? 'is unknown' : 'must be a string'}`,
          option,
          received
        })
        for (const rendered of [
          JSON.stringify(error),
          String(error?.message),
          inspect(error, { depth: 9 })
        ]) {
          expect(rendered).not.toContain(MARK)
        }
      }
    )
  }
)

describe('INVALID_NAMESPACE sites in default-options.ts', () => {
  // Scenario: a namespace or separator refusal is added to default-options.ts.
  // Rule: it goes through refuseValue, the one place that describes the value, so none builds a
  // details object that could carry it.
  it('throws INVALID_NAMESPACE only through refuseValue', () => {
    const source = readFileSync(join(__dirname, 'default-options.ts'), 'utf8')

    expect(source).not.toMatch(/new CacheException\(\s*CACHE_ERROR_CODES\.INVALID_NAMESPACE/)
  })
})

/**
 * Unit tests for the well-formed UTF-16 rule of {@link KeyBuilder}.
 *
 * Layer: server. The invariant under test is that an id, a prefix or a channel holding an unpaired
 * surrogate is refused with `INVALID_KEY` in both escaping modes: ioredis writes a key as UTF-8,
 * where every unpaired surrogate becomes U+FFFD, so the key of `u\uD800`, of `u\uDC00` and of a
 * well-formed `u�` would be one and the same. A well-formed U+FFFD and a surrogate pair stay
 * accepted, and the refusal names no part of the input.
 */
import { applyDefaults } from '../config/default-options'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { KeyBuilder } from './key-builder'

import type { BymaxCacheModuleOptions } from '../interfaces/cache-module-options.interface'

/** Builds a KeyBuilder from resolved defaults under the given escaping mode. */
const makeBuilder = (
  keyEscaping: 'legacy' | 'strict',
  overrides: Partial<BymaxCacheModuleOptions> = {}
): KeyBuilder =>
  new KeyBuilder(applyDefaults({ connection: { host: 'h' }, keyEscaping, ...overrides }))

/** Runs `call` and returns what it threw, failing the test when it returned. */
const thrownBy = (call: () => unknown): CacheException => {
  try {
    call()
  } catch (error) {
    return error as CacheException
  }
  throw new Error('expected the call to throw')
}

const MODES = ['legacy', 'strict'] as const
const LONE_HIGH = 'u\uD800'
const LONE_LOW = 'u\uDC00'
const LONE_HIGH_ONLY = '\uD83D'
const LONE_LOW_ONLY = '\uDE00'
/** A lone unit at the start, in the middle and at the end, and a high unit before a non-low unit. */
const ILL_FORMED = [
  LONE_HIGH,
  LONE_LOW,
  LONE_HIGH_ONLY,
  LONE_LOW_ONLY,
  '\uD800a',
  'a\uDC00b',
  '\u{1F600}\uD83D',
  '\uDE00\u{1F600}'
]

describe.each(MODES)('KeyBuilder well-formed UTF-16 under keyEscaping: %s', (mode) => {
  const builder = makeBuilder(mode)

  describe('build', () => {
    // Rule: an ill-formed id is refused, whatever its position, so no id can alias another.
    it.each(ILL_FORMED)('refuses the id %j', (id) => {
      const error = thrownBy(() => builder.build('users', id))

      expect(error).toBeInstanceOf(CacheException)
      expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_KEY)
      expect(error.details).toEqual({ reason: 'ill_formed_id' })
    })

    // Rule: the prefix is part of the key too.
    it.each(ILL_FORMED)('refuses the prefix %j', (prefix) => {
      const error = thrownBy(() => builder.build(prefix, 'id'))

      expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_KEY)
      expect(error.details).toEqual({ reason: 'ill_formed_prefix' })
    })

    // Rule: a refused part is named by neither its text nor its code units.
    it('echoes no part of the input in the error', () => {
      const error = thrownBy(() => builder.build('users', 'secret-token\uD800'))

      expect(JSON.stringify(error.details)).not.toContain('secret')
      expect(error.message).not.toContain('secret')
    })

    // Rule: a well-formed U+FFFD is a real character and stays accepted, and a pair is one character.
    it.each(['u�', '�', 'u\u{1F600}', '\u{10FFFF}', 'u😀x'])(
      'accepts the well-formed id %j',
      (id) => {
        expect(() => builder.build('users', id)).not.toThrow()
      }
    )

    // Rule: of the ids `u\uD800`, `u\uFFFD` and `u\uDC00`, which the server would store under one
    // key, only the well-formed `u\uFFFD` is accepted, so at most one id names that key.
    it('accepts only the well-formed id of the three that the server stores as one key', () => {
      const outcomes = ['u\uD800', 'u�', 'u\uDC00'].map((id) => {
        try {
          return builder.build('users', id)
        } catch {
          return null
        }
      })

      expect(outcomes.filter((key) => key !== null)).toHaveLength(1)
    })
  })

  describe('buildLegacy', () => {
    // Rule: the read path for an earlier release's key refuses the same input, since the key it
    // names is the same bytes.
    it.each(ILL_FORMED)('refuses the id %j', (id) => {
      expect(thrownBy(() => builder.buildLegacy('users', id)).details).toEqual({
        reason: 'ill_formed_id'
      })
    })

    it('refuses an ill-formed prefix', () => {
      expect(thrownBy(() => builder.buildLegacy(LONE_HIGH, 'id')).details).toEqual({
        reason: 'ill_formed_prefix'
      })
    })
  })

  describe('buildPattern', () => {
    // Rule: the prefix is a literal and is refused like any other prefix.
    it.each(ILL_FORMED)('refuses the prefix %j', (prefix) => {
      expect(thrownBy(() => builder.buildPattern(prefix, '*')).details).toEqual({
        reason: 'ill_formed_prefix'
      })
    })

    // Rule: a pattern is refused too. UTF-8 turns a lone surrogate into U+FFFD, so `u\uD800*` would
    // match, and let a sweep delete, the keys of an id holding a well-formed U+FFFD. Glob
    // metacharacters are ASCII, so the refusal costs a glob nothing.
    it.each(ILL_FORMED)('refuses the pattern %j', (pattern) => {
      expect(thrownBy(() => builder.buildPattern('users', `u${pattern}*`)).details).toEqual({
        reason: 'ill_formed_pattern'
      })
    })

    it('accepts a pattern holding U+FFFD or a surrogate pair', () => {
      expect(() => builder.buildPattern('users', 'u\uFFFD*')).not.toThrow()
      expect(() => builder.buildPattern('users', 'u\u{1F600}*')).not.toThrow()
    })
  })

  describe('applyNamespace', () => {
    // Rule: a channel, a channel pattern or an eval key is refused when ill-formed.
    it.each(ILL_FORMED)('refuses the key %j', (key) => {
      const error = thrownBy(() => builder.applyNamespace(key))

      expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_KEY)
      expect(error.details).toEqual({ reason: 'ill_formed_key' })
    })

    it.each(['events', 'events�', 'ev\u{1F600}', 'events.*'])(
      'accepts the well-formed key %j',
      (key) => {
        expect(builder.applyNamespace(key)).toBe(`${builder.getNamespacePrefix()}${key}`)
      }
    )

    // Rule: an empty key is refused with its own reason, before the well-formedness check.
    it('keeps the empty-key reason', () => {
      expect(thrownBy(() => builder.applyNamespace('')).details).toEqual({ reason: 'empty_key' })
    })
  })

  // Rule: escapePart is how a host makes an arbitrary string safe, so its output is accepted.
  describe('escapePart', () => {
    it.each(ILL_FORMED)('turns %j into an id that build accepts', (raw) => {
      expect(() => builder.build('users', builder.escapePart(raw))).not.toThrow()
    })
  })
})

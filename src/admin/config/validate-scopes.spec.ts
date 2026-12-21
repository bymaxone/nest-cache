/**
 * Unit tests for the scope declarations: `validateScopes` accepts well-formed scopes in order and
 * refuses duplicates and an empty list, `findScope` answers an undeclared id with SCOPE_NOT_FOUND,
 * and `readScopePattern` splits a pattern into its literal prefix.
 *
 * Layer: admin.
 */
import { CACHE_ERROR_CODES } from '../../server/errors/cache-error-codes'
import { CacheException } from '../../server/errors/cache.exception'
import { findScope, isKeyInScope, readScopePattern, validateScopes } from './validate-scopes'

import type { CacheScope } from '../interfaces/cache-scope.interface'

/** A valid scope, cloned and overridden per test so each case varies one field. */
const scope = (overrides: Partial<CacheScope> = {}): CacheScope => ({
  id: 'cache',
  label: 'Application cache',
  pattern: 'app:*',
  isReadable: true,
  origin: 'the application namespace, written through the typed API',
  ...overrides
})

/**
 * Asserts a thrown CacheException carries the expected code and, when supplied,
 * the exact `details` payload — pinning `details` kills mutants that blank the
 * throw site's object or its string literals.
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

describe('validateScopes', () => {
  // The happy path: two well-formed scopes survive validation and come back in
  // declaration order, which is the order an operator-facing surface offers.
  it('accepts well-formed scopes and preserves declaration order', () => {
    const result = validateScopes([scope(), scope({ id: 'auth', pattern: 'auth:*' })])
    expect(result.map((entry) => entry.id)).toEqual(['cache', 'auth'])
  })

  // A pattern must be a literal prefix with at most a single trailing `*`.
  // Anything else — a leading metacharacter, a mid-pattern one, a character
  // class — is refused at wiring, because membership of a caller-supplied key
  // could then only be decided by reimplementing Redis's matcher, and a matcher
  // that is more permissive than the server's leaks across scopes.
  it.each([['*'], ['*:*'], ['?x'], ['[a]b'], ['\\a'], ['a*b'], ['a?'], ['a[bc]'], ['a**']])(
    'rejects the pattern %s',
    (pattern) => {
      expectCode(() => validateScopes([scope({ pattern })]), CACHE_ERROR_CODES.INVALID_SCOPE, {
        reason: 'scopes[0].pattern must be a literal prefix optionally followed by *',
        option: 'scopes[0].pattern',
        received: 'a string'
      })
    }
  )

  // A pattern holding an unpaired surrogate, for an allow scope and for a deny scope.
  // Rule: refused at boot with INVALID_SCOPE. Redis reads the surrogate as U+FFFD, so the pattern
  // would name a different region than the string comparison does; for a deny scope that is
  // wider access. The details give the option and the type, never the pattern.
  it.each([
    ['an allow scope', true, 'app:u\uD800*'],
    ['an allow scope, exact key', true, 'app:\uDC00'],
    ['a deny scope', false, 'auth:u\uD800*'],
    ['a deny scope, exact key', false, 'auth:\uDC00']
  ])('rejects an unpaired surrogate in %s', (_name, isReadable, pattern) => {
    expectCode(
      () => validateScopes([scope({ isReadable, pattern })]),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      {
        reason: 'scopes[0].pattern must be well-formed UTF-16',
        option: 'scopes[0].pattern',
        received: 'a string'
      }
    )
  })

  // Rule: U+FFFD itself and a surrogate pair are well-formed, so they stay accepted.
  it.each([['app:u\uFFFD*'], ['app:\uD83D\uDE00*']])(
    'accepts the well-formed pattern %j',
    (pattern) => {
      expect(() => validateScopes([scope({ pattern })])).not.toThrow()
    }
  )

  // One literal character before the `*` is enough. The library cannot judge
  // whether a prefix is narrow ENOUGH for a deployment, only that the pattern
  // resolves to a decidable region.
  it('accepts a pattern anchored by a single literal character', () => {
    expect(() => validateScopes([scope({ pattern: 'a*' })])).not.toThrow()
  })

  // A pattern with no `*` at all is an exact key, which is decidable by
  // definition and must not be mistaken for a malformed one.
  it('accepts a pattern with no trailing star at all', () => {
    expect(() => validateScopes([scope({ pattern: 'app:config' })])).not.toThrow()
  })

  // Both scopes this design was drawn from must pass, or the rule is too narrow
  // to ship.
  it.each([['community-core:*'], ['auth:*']])('accepts the real-world pattern %s', (pattern) => {
    expect(() => validateScopes([scope({ pattern })])).not.toThrow()
  })

  // Duplicate ids make lookup ambiguous: one declaration would silently shadow
  // the other, and which one wins is an ordering accident.
  it('rejects duplicate scope ids', () => {
    expectCode(
      () => validateScopes([scope(), scope({ pattern: 'other:*' })]),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      {
        reason: 'scopes[1].id duplicates scopes[0].id',
        option: 'scopes[1].id',
        received: 'a string'
      }
    )
  })

  // Every text field is required. `origin` included: it exists to be shown to an
  // operator, and an empty one produces a surface that names a keyspace it cannot
  // explain.
  it.each([['id'], ['label'], ['pattern'], ['origin']])('rejects an empty %s', (field) => {
    expectCode(
      () => validateScopes([scope({ [field]: '' } as Partial<CacheScope>)]),
      CACHE_ERROR_CODES.INVALID_SCOPE,
      { reason: `scopes[0].${field} is empty`, option: `scopes[0].${field}`, received: 'a string' }
    )
  })

  // An admin module wired with nothing to read is a misconfiguration, and failing
  // at boot beats serving a surface whose picker is empty for a reason nobody can
  // see from the payload.
  it('rejects an empty scope list', () => {
    expectCode(() => validateScopes([]), CACHE_ERROR_CODES.INVALID_SCOPE, {
      reason: 'scopes is empty',
      option: 'scopes',
      received: 'an array'
    })
  })

  // The returned list and each scope in it are frozen: the allowlist is decided
  // at wiring and must not be reachable for mutation afterwards, or the
  // authorisation rule becomes editable at runtime by anything holding it.
  it('freezes the returned list and every scope in it', () => {
    const result = validateScopes([scope()])
    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result[0])).toBe(true)
  })

  // Validation must copy rather than freeze the caller's own objects in place —
  // freezing a consumer-owned array is a side effect on their data.
  it('does not freeze the array the caller passed in', () => {
    const input = [scope()]
    validateScopes(input)
    expect(Object.isFrozen(input)).toBe(false)
  })
})

describe('findScope', () => {
  // Lookup is exact string equality against the frozen list. The caller's input
  // selects a declaration; it never contributes to one.
  it('returns the declaration whose id matches exactly', () => {
    const scopes = validateScopes([scope(), scope({ id: 'auth', pattern: 'auth:*' })])
    expect(findScope(scopes, 'auth').pattern).toBe('auth:*')
  })

  // An unknown id must throw rather than fall back to a default scope: silently
  // serving the first declaration would answer a question nobody asked, against a
  // keyspace the caller did not name.
  it('throws SCOPE_NOT_FOUND for an id no declaration carries', () => {
    const scopes = validateScopes([scope()])
    expectCode(() => findScope(scopes, 'nope'), CACHE_ERROR_CODES.SCOPE_NOT_FOUND, {
      scopeId: 'nope'
    })
  })

  // A near-miss must not resolve — prefix or case variations are different ids,
  // and a lookup that tolerated them would let a caller reach a scope by guessing.
  it.each([['Cache'], ['cach'], ['cache ']])('does not resolve the near-miss id %s', (id) => {
    const scopes = validateScopes([scope()])
    expect(() => findScope(scopes, id)).toThrow(CacheException)
  })
})

describe('readScopePattern', () => {
  // A trailing star means the prefix may be extended; the star itself is not
  // part of what a key must carry.
  it('strips the trailing star from the prefix', () => {
    expect(readScopePattern('auth:*')).toEqual({ prefix: 'auth:', isPrefixMatch: true })
  })

  // Without a star the pattern is the whole key.
  it('keeps an exact pattern whole', () => {
    expect(readScopePattern('app:config')).toEqual({
      prefix: 'app:config',
      isPrefixMatch: false
    })
  })
})

describe('isKeyInScope', () => {
  // The property the whole pattern restriction exists to make decidable: a key
  // from the credential-bearing keyspace must not be readable by naming the
  // application scope.
  it('refuses a key belonging to a different keyspace', () => {
    expect(isKeyInScope('community-core:*', 'auth:sess:1')).toBe(false)
  })

  // The positive half of the membership rule: a key genuinely under the prefix
  // must resolve, or the check would be safe by refusing everything.
  it('accepts a key under the declared prefix', () => {
    expect(isKeyInScope('community-core:*', 'community-core:users:u1')).toBe(true)
  })

  // The prefix itself, with nothing after it, is inside the region — `auth:*`
  // matches `auth:` in Redis too.
  it('accepts the bare prefix', () => {
    expect(isKeyInScope('auth:*', 'auth:')).toBe(true)
  })

  // A key that merely CONTAINS the prefix is not under it. Anchoring at the
  // start is the whole guarantee.
  it('refuses a key that only contains the prefix', () => {
    expect(isKeyInScope('auth:*', 'shadow-auth:sess:1')).toBe(false)
  })

  // A neighbouring keyspace whose name extends the prefix without the separator
  // is a real confusion — `auth:` and `authority:` — and the prefix carries the
  // separator precisely so it cannot happen.
  it('refuses a neighbouring keyspace that extends the prefix text', () => {
    expect(isKeyInScope('auth:*', 'authority:sess:1')).toBe(false)
  })

  // An exact pattern admits exactly one key.
  it('accepts only the exact key for a starless pattern', () => {
    expect(isKeyInScope('app:config', 'app:config')).toBe(true)
    expect(isKeyInScope('app:config', 'app:config:v2')).toBe(false)
  })
})

describe('validateScopes isWritable', () => {
  const base = { id: 'a', label: 'A', pattern: 'a:*', isReadable: true, origin: 'o' }

  const refusal = (scopes: unknown): { option: string } => {
    try {
      validateScopes(scopes as never)
    } catch (error) {
      return (error as { getResponse(): { error: { details: { option: string } } } }).getResponse()
        .error.details
    }
    throw new Error('expected a refusal')
  }

  it.each([true, false])('keeps isWritable %s apart from isReadable', (isWritable) => {
    const [kept] = validateScopes([{ ...base, isReadable: !isWritable, isWritable }])

    expect(kept).toMatchObject({ isReadable: !isWritable, isWritable })
  })

  it('leaves isWritable absent when the scope does not declare it', () => {
    const [kept] = validateScopes([base])

    expect('isWritable' in kept!).toBe(false)
  })

  it.each([
    ['a string', 'yes'],
    ['a number', 1],
    ['null', null]
  ])('refuses %s as isWritable', (_name, isWritable) => {
    expect(refusal([{ ...base, isWritable }])).toMatchObject({
      option: 'scopes[0].isWritable',
      reason: 'scopes[0].isWritable must be a boolean'
    })
  })
})

describe('validateScopes connection', () => {
  const base = { id: 'a', label: 'A', pattern: 'a:*', isReadable: true, origin: 'o' }
  const TOKEN = Symbol('conn')

  const refusal = (scopes: unknown): { option: string } => {
    try {
      validateScopes(scopes as never)
    } catch (error) {
      return (error as { getResponse(): { error: { details: { option: string } } } }).getResponse()
        .error.details
    }
    throw new Error('expected a refusal')
  }

  it('keeps a connection and its label', () => {
    const [scope] = validateScopes([{ ...base, connection: TOKEN, connectionLabel: 'billing' }])

    expect(scope).toMatchObject({ connection: TOKEN, connectionLabel: 'billing' })
    expect(Object.isFrozen(scope)).toBe(true)
  })

  it('keeps neither field when the scope names no connection', () => {
    const [scope] = validateScopes([base])

    expect(Object.keys(scope!).sort()).toEqual(['id', 'isReadable', 'label', 'origin', 'pattern'])
  })

  it.each([
    ['a string token', 'BILLING_REDIS'],
    ['a class token', class Billing {}]
  ])('accepts %s', (_name, connection) => {
    expect(() => validateScopes([{ ...base, connection, connectionLabel: 'x' }])).not.toThrow()
  })

  it.each([
    ['an empty string', ''],
    ['a number', 3],
    ['null', null],
    ['an object', {}]
  ])('refuses %s as a token', (_name, connection) => {
    expect(refusal([{ ...base, connection, connectionLabel: 'x' }])).toMatchObject({
      option: 'scopes[0].connection',
      reason: 'scopes[0].connection must be a provider token'
    })
  })

  it.each([
    ['missing', undefined],
    ['a number', 1]
  ])('refuses a label that is %s', (_name, connectionLabel) => {
    expect(refusal([{ ...base, connection: TOKEN, connectionLabel }])).toMatchObject({
      option: 'scopes[0].connectionLabel',
      reason: 'scopes[0].connectionLabel is required with a connection'
    })
  })

  it.each([
    ['empty', '', 0],
    ['65 characters', 'x'.repeat(65), 65]
  ])('refuses a label that is %s and reports the bound', (_name, connectionLabel, length) => {
    expect(refusal([{ ...base, connection: TOKEN, connectionLabel }])).toEqual({
      reason: 'scopes[0].connectionLabel must be 1 to 64 characters',
      option: 'scopes[0].connectionLabel',
      received: length,
      max: 64
    })
  })

  it('refuses the label that names the cache module own connection', () => {
    expect(refusal([{ ...base, connection: TOKEN, connectionLabel: 'default' }])).toEqual({
      reason: 'scopes[0].connectionLabel is the default connection',
      option: 'scopes[0].connectionLabel',
      received: 7
    })
  })

  it('accepts a label of 64 characters', () => {
    expect(() =>
      validateScopes([{ ...base, connection: TOKEN, connectionLabel: 'x'.repeat(64) }])
    ).not.toThrow()
  })

  it('refuses a label without a connection', () => {
    expect(refusal([{ ...base, connectionLabel: 'x' }])).toMatchObject({
      option: 'scopes[0].connectionLabel',
      reason: 'scopes[0].connectionLabel needs a connection'
    })
  })

  it('refuses one label used by two different tokens, and allows it on the same token', () => {
    const other = Symbol('other')
    const second = { ...base, id: 'b', pattern: 'b:*' }

    expect(
      refusal([
        { ...base, connection: TOKEN, connectionLabel: 'x' },
        { ...second, connection: other, connectionLabel: 'x' }
      ])
    ).toMatchObject({
      option: 'scopes[1].connectionLabel',
      reason: 'scopes[1].connectionLabel is used by another connection'
    })
    expect(() =>
      validateScopes([
        { ...base, connection: TOKEN, connectionLabel: 'x' },
        { ...second, connection: TOKEN, connectionLabel: 'x' }
      ])
    ).not.toThrow()
  })

  it('allows two different labels on two different tokens', () => {
    const second = { ...base, id: 'b', pattern: 'b:*' }

    expect(() =>
      validateScopes([
        { ...base, connection: TOKEN, connectionLabel: 'x' },
        { ...second, connection: Symbol('other'), connectionLabel: 'y' }
      ])
    ).not.toThrow()
  })

  it('never echoes the token or the label in the refusal', () => {
    let body = ''
    try {
      validateScopes([{ ...base, connection: 'SECRET-TOKEN', connectionLabel: 'x'.repeat(70) }])
    } catch (error) {
      body = JSON.stringify((error as { getResponse(): unknown }).getResponse())
    }

    expect(body).not.toContain('SECRET-TOKEN')
    expect(body).not.toContain('xxxxxxxx')
  })
})

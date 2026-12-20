/**
 * Validation of the administration scope allowlist.
 *
 * Layer: admin. The application declares which keyspaces exist; this module
 * decides whether those declarations are safe to serve reads against, and it
 * runs once at module wiring rather than per request — a rule evaluated at boot
 * cannot be widened by anything that arrives later.
 */
import type { InjectionToken } from '@nestjs/common'

import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import type { CacheScope } from '../interfaces/cache-scope.interface'
import { DEFAULT_CONNECTION_ID } from '../services/admin-connection-registry'
import { refuseAdminOption } from './refuse-scope-option'

/**
 * The only shape a scope pattern may take: one or more literal characters,
 * optionally followed by a single trailing `*`.
 *
 * **Deliberately narrower than Redis's glob syntax, and the reason is a security
 * property rather than simplicity.** A caller names a scope and a key, so the
 * library must decide whether that key really belongs to that scope — otherwise
 * a caller names the readable scope and passes a key from the credential-bearing
 * one. Deciding it for arbitrary globs means reimplementing Redis's
 * `stringmatchlen` (greedy `*` with backtracking, `[a-z]` classes, `^`
 * negation, `\` escapes, and the unterminated-class case where `ten[ant` matches
 * nothing at all), and a matcher that is even slightly MORE permissive than the
 * server's is a leak that no test of the happy path would show.
 *
 * With this shape, membership is exact and needs no matcher: a trailing `*`
 * means `startsWith(prefix)`, and its absence means the key equals the pattern.
 *
 * The cost is real — a deployment wanting `app:*:v1` cannot express it — but it
 * is a boot-time refusal with a message that says what is allowed, not a silent
 * disagreement with the server. The rule can widen compatibly later; a leak
 * cannot be un-shipped.
 */
const SCOPE_PATTERN_SHAPE = /^[^*?[\\]+\*?$/

/** Matches an unpaired UTF-16 surrogate and nothing else: a pair and U+FFFD do not match. */
const UNPAIRED_SURROGATE = /\p{Cs}/u

/** The scope fields that must carry text, checked in a stable order. */
const REQUIRED_FIELDS = ['id', 'label', 'pattern', 'origin']

/** The longest `connectionLabel` a scope may carry. */
const MAX_CONNECTION_LABEL_LENGTH = 64

/** Whether a value can name a provider: a non-empty string, a symbol or a class/function. */
function isInjectionToken(value: unknown): boolean {
  return (
    (typeof value === 'string' && value !== '') ||
    typeof value === 'symbol' ||
    typeof value === 'function'
  )
}

/**
 * Validates the optional connection pair of one scope.
 *
 * @param at - The scope's position, `scopes[n]`.
 * @param scope - The scope as the host wrote it.
 * @param labels - Label and token pairs of the scopes already seen; this scope's pair is added.
 * @returns The fields to keep: none, or both.
 * @throws {CacheException} `INVALID_SCOPE` for a token that cannot name a provider, a label that is
 *   missing, empty, too long, reserved for the default connection or without a token, or one already used by a different token.
 */
function readConnection(
  at: string,
  scope: CacheScope,
  labels: { label: string; token: unknown }[]
): Pick<CacheScope, 'connection' | 'connectionLabel'> {
  const connection: unknown = scope.connection
  const label: unknown = scope.connectionLabel
  if (connection === undefined) {
    if (label !== undefined) {
      refuseAdminOption(`${at}.connectionLabel`, 'needs a connection', label)
    }
    return {}
  }
  if (!isInjectionToken(connection)) {
    refuseAdminOption(`${at}.connection`, 'must be a provider token', connection)
  }
  if (typeof label !== 'string') {
    refuseAdminOption(`${at}.connectionLabel`, 'is required with a connection', label)
  }
  if (label === '' || label.length > MAX_CONNECTION_LABEL_LENGTH) {
    refuseAdminOption(`${at}.connectionLabel`, 'must be 1 to 64 characters', label.length, {
      max: MAX_CONNECTION_LABEL_LENGTH
    })
  }
  if (label === DEFAULT_CONNECTION_ID) {
    refuseAdminOption(`${at}.connectionLabel`, 'is the default connection', label.length)
  }
  if (labels.some((seen) => seen.label === label && seen.token !== connection)) {
    refuseAdminOption(`${at}.connectionLabel`, 'is used by another connection', label.length)
  }
  labels.push({ label, token: connection })
  return { connection: connection as InjectionToken, connectionLabel: label }
}

/**
 * Splits a validated pattern into the literal prefix a key must carry and
 * whether that prefix may be extended.
 *
 * @param pattern - A pattern that already satisfies {@link SCOPE_PATTERN_SHAPE}.
 * @returns The literal prefix, and whether a trailing `*` allows a suffix.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export function readScopePattern(pattern: string): {
  readonly prefix: string
  readonly isPrefixMatch: boolean
} {
  const isPrefixMatch = pattern.endsWith('*')
  return { prefix: isPrefixMatch ? pattern.slice(0, -1) : pattern, isPrefixMatch }
}

/**
 * Reports whether a key falls inside a scope's declared region.
 *
 * Exact by construction rather than by matching — see {@link SCOPE_PATTERN_SHAPE}
 * for why the pattern shape is restricted to make this possible.
 *
 * @param pattern - The scope's validated match pattern.
 * @param key - The key a caller named.
 * @returns `true` when the key belongs to the scope.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export function isKeyInScope(pattern: string, key: string): boolean {
  const { prefix, isPrefixMatch } = readScopePattern(pattern)
  return isPrefixMatch ? key.startsWith(prefix) : key === pattern
}

/**
 * Reads a scope's required text field without a dynamic index lookup.
 *
 * Switching over the literal names keeps the field name out of a computed member
 * access, which would be an object-injection sink (`security/detect-object-injection`)
 * on a value that ultimately comes from a consumer's configuration.
 *
 * @param scope - The declared scope.
 * @param field - Which required field to read.
 * @returns The field's value.
 */
function readField(scope: CacheScope, field: (typeof REQUIRED_FIELDS)[number]): string {
  switch (field) {
    case 'id':
      return scope.id
    case 'label':
      return scope.label
    case 'pattern':
      return scope.pattern
    default:
      return scope.origin
  }
}

/**
 * Refuses a scope pattern that is not a literal prefix, or that holds an unpaired surrogate.
 *
 * Redis reads an unpaired surrogate as U+FFFD, so such a pattern would name another region than the
 * string comparison does; for a deny scope that is wider access.
 *
 * @param at - The scope's position, as the host writes it (`scopes[1]`).
 * @param pattern - The declared pattern.
 * @throws {CacheException} `INVALID_SCOPE`.
 */
function assertPattern(at: string, pattern: string): void {
  if (!SCOPE_PATTERN_SHAPE.test(pattern)) {
    refuseAdminOption(`${at}.pattern`, 'must be a literal prefix optionally followed by *', pattern)
  }
  if (UNPAIRED_SURROGATE.test(pattern)) {
    refuseAdminOption(`${at}.pattern`, 'must be well-formed UTF-16', pattern)
  }
}

/**
 * Refuses an `isWritable` that is declared and is not a boolean.
 *
 * @param at - The scope's position, as the host writes it (`scopes[1]`).
 * @param isWritable - The declared value, as the host wrote it.
 * @throws {CacheException} `INVALID_SCOPE`.
 */
function assertWritable(at: string, isWritable: unknown): void {
  if (isWritable !== undefined && typeof isWritable !== 'boolean') {
    refuseAdminOption(`${at}.isWritable`, 'must be a boolean', isWritable)
  }
}

/**
 * Validates an administration scope allowlist and returns a frozen copy.
 *
 * Every rule here closes a way the allowlist could authorise more than it
 * appears to: an unanchored pattern reaches the whole instance, a duplicate id
 * makes one declaration silently shadow another, and an empty field produces a
 * scope a surface can name but not explain. Freezing the result keeps the
 * decision made at wiring from being edited by anything that later holds it.
 *
 * @param scopes - The scopes the application declares.
 * @returns A frozen list of frozen scopes, in declaration order.
 * @throws {CacheException} `INVALID_SCOPE` when the list is not a non-empty array, a scope is not an
 *   object, a required field is not a non-empty string, an id repeats, or a pattern has no literal
 *   prefix or holds an unpaired surrogate. The details name the option by its position and the type received, never the value.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export function validateScopes(scopes: readonly CacheScope[]): readonly CacheScope[] {
  if (!Array.isArray(scopes as unknown)) {
    refuseAdminOption('scopes', 'must be an array', scopes)
  }
  if (scopes.length === 0) {
    refuseAdminOption('scopes', 'is empty', scopes)
  }

  const seen: string[] = []
  const labels: { label: string; token: unknown }[] = []
  const validated: CacheScope[] = []

  for (const [index, scope] of scopes.entries()) {
    const at = `scopes[${index}]`
    if (typeof scope !== 'object' || scope === null) {
      refuseAdminOption(at, 'must be an object', scope)
    }
    for (const field of REQUIRED_FIELDS) {
      const value: unknown = readField(scope, field)
      if (typeof value !== 'string') {
        refuseAdminOption(`${at}.${field}`, 'must be a string', value)
      }
      if (value === '') {
        refuseAdminOption(`${at}.${field}`, 'is empty', value)
      }
    }
    const first = seen.indexOf(scope.id)
    if (first !== -1) {
      refuseAdminOption(`${at}.id`, `duplicates scopes[${first}].id`, scope.id)
    }
    assertPattern(at, scope.pattern)
    seen.push(scope.id)
    assertWritable(at, scope.isWritable)
    validated.push(
      Object.freeze({
        id: scope.id,
        label: scope.label,
        pattern: scope.pattern,
        isReadable: scope.isReadable,
        origin: scope.origin,
        ...(scope.isWritable === undefined ? {} : { isWritable: scope.isWritable }),
        ...readConnection(at, scope, labels)
      })
    )
  }

  return Object.freeze(validated)
}

/**
 * Finds a declared scope by the identifier a caller named.
 *
 * Exact string equality against the frozen list, never interpolation — the
 * caller's input selects a declaration, it never contributes to one.
 *
 * @param scopes - The validated allowlist.
 * @param id - The identifier from the request.
 * @returns The scope.
 * @throws {CacheException} `SCOPE_NOT_FOUND` when no declaration has that id.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export function findScope(scopes: readonly CacheScope[], id: string): CacheScope {
  const found = scopes.find((scope) => scope.id === id)
  if (!found) {
    throw new CacheException(CACHE_ERROR_CODES.SCOPE_NOT_FOUND, { scopeId: id })
  }
  return found
}

/**
 * Unit tests for the `MATCH` escaping: every glob metacharacter of a scope prefix or a `subPrefix`
 * is matched literally, so neither can widen a removal.
 *
 * Layer: admin-actions.
 */
import { escapeGlob } from './escape-glob'

/**
 * Reads a `MATCH` pattern the way Redis does for the constructs escaped here: a backslash makes the
 * next character literal, every other character is itself.
 */
const literalOf = (pattern: string): string => pattern.replace(/\\(.)/gu, '$1')

describe('escapeGlob', () => {
  it.each([
    ['a*b:', 'a\\*b:'],
    ['a?b:', 'a\\?b:'],
    ['a[b]:', 'a\\[b\\]:'],
    ['a\\b:', 'a\\\\b:'],
    ['a^b-c:', 'a\\^b\\-c:'],
    ['plain:prefix:', 'plain:prefix:']
  ])('turns %s into %s', (text, expected) => {
    expect(escapeGlob(text)).toBe(expected)
  })

  it.each(['a*b:', 'a?b:', 'a[b]:', 'a\\b:', '[a-z]*', '\\*', '**'])(
    'matches %s literally, so reading the pattern back gives the text',
    (text) => {
      expect(literalOf(escapeGlob(text))).toBe(text)
    }
  )

  it('leaves no unescaped metacharacter behind', () => {
    const escaped = escapeGlob('*?[]\\^-')

    expect(escaped.replace(/\\./gu, '')).toBe('')
  })
})

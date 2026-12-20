/**
 * Escaping of text placed in a `SCAN` `MATCH` pattern.
 *
 * Layer: admin-actions. A removal builds its pattern from a scope's prefix and a caller's
 * `subPrefix`; neither may widen it, so every glob metacharacter is escaped rather than refused.
 */

/** The characters Redis `MATCH` treats as pattern syntax, plus the escape itself. */
const GLOB_METACHARACTERS = /[*?[\]\\^-]/g

/**
 * Escapes text so a `MATCH` pattern matches it literally.
 *
 * @param text - Literal text.
 * @returns The text with each of `* ? [ ] \ ^ -` preceded by a backslash.
 */
export function escapeGlob(text: string): string {
  return text.replace(GLOB_METACHARACTERS, '\\$&')
}

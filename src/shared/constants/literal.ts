/**
 * Identity helper that gives a constant its literal, read-only type.
 *
 * Layer: shared — zero-dependency, internal (not exported from any subpath).
 */

/**
 * Returns `value` unchanged, typed as an `as const` assertion would type it: a string as its
 * literal, an object with each value's literal type and every key read-only. Stryker does not mutate
 * an expression under a type assertion, so the constants call this instead, which leaves their
 * values open to mutation.
 *
 * @param value - The constant.
 * @returns The same value.
 */
export function literal<const T>(value: T): T {
  return value
}

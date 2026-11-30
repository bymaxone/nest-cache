/**
 * Describes a refused option value without echoing it.
 *
 * Layer: server. A refusal reaches logs and error reporters, and a configured value can be a
 * credential pasted into the wrong option, so a refusal names the value's type and, for a number, the
 * number: a quantity is not a secret.
 */

/** Every result of the `typeof` operator. */
type TypeofResult =
  'string' | 'number' | 'bigint' | 'boolean' | 'symbol' | 'undefined' | 'object' | 'function'

/** What a value of each `typeof` is called in a refusal. */
const TYPE_NAMES: Readonly<Record<TypeofResult, string>> = {
  string: 'a string',
  number: 'a number',
  symbol: 'a symbol',
  function: 'a function',
  boolean: 'a boolean',
  bigint: 'a bigint',
  object: 'an object',
  undefined: 'undefined'
}

/**
 * The value's type, or the number itself when it is finite.
 *
 * @param value - The refused option value.
 * @param credential - Whether the option holds a credential: a number is then reported as the type only,
 *   because a numeric password is still a password.
 * @returns A finite number as itself; `NaN` and an infinity as their names; anything else as a
 *   phrase such as `a string`, `an array` or `null`. No part of a non-number value appears in it.
 */
export function describeReceived(value: unknown, credential = false): number | string {
  if (credential && typeof value === 'number') {
    return TYPE_NAMES.number
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value)
  }
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'an array'
  }
  return TYPE_NAMES[typeof value]
}

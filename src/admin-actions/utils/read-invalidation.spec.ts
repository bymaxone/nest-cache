/**
 * Unit tests for the validation of an `invalidatePrefix` request: the fixed reason of each refusal,
 * the cursor shape and the pattern the accepted request resolves to.
 *
 * Layer: admin-actions.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { readInvalidation } from './read-invalidation'

import type { CacheScope } from '@bymax-one/nest-cache/admin'

const PREFIX: CacheScope = {
  id: 'app',
  label: 'App',
  pattern: 'app:*',
  isReadable: true,
  isWritable: true,
  origin: 'o'
}
const EXACT: CacheScope = { ...PREFIX, id: 'exact', pattern: 'flag:on' }

/** The exception a request is refused with. */
function refusal(scope: CacheScope, request: Record<string, unknown>): CacheException {
  try {
    readInvalidation(scope, request as never)
  } catch (error) {
    return error as CacheException
  }
  throw new Error('the request was accepted')
}

describe('readInvalidation refusals', () => {
  it.each([
    ['a sub-prefix that is not a string', PREFIX, { subPrefix: 1 }, 'sub_prefix_not_a_string'],
    [
      'a sub-prefix on an exact scope',
      EXACT,
      { subPrefix: 'a' },
      'sub_prefix_needs_a_prefix_scope'
    ],
    ['an empty sub-prefix', PREFIX, { subPrefix: '' }, 'sub_prefix_length'],
    ['a sub-prefix that is too long', PREFIX, { subPrefix: 'a'.repeat(257) }, 'sub_prefix_length'],
    ['a glob character', PREFIX, { subPrefix: 'a*' }, 'sub_prefix_characters'],
    ['an unpaired surrogate', PREFIX, { subPrefix: 'a\ud800' }, 'sub_prefix_characters'],
    ['a cursor that is not a string', PREFIX, { cursor: 5 }, 'cursor_shape'],
    ['a signed cursor', PREFIX, { cursor: '-1' }, 'cursor_shape'],
    ['a dry run that is not a boolean', PREFIX, { isDryRun: 'false' }, 'dry_run_not_a_boolean']
  ])('refuses %s with a fixed reason', (_name, scope, request, reason) => {
    const error = refusal(scope, request)

    expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_QUERY)
    expect(error.details).toEqual({ reason })
  })
})

describe('readInvalidation', () => {
  it('starts at cursor 0 and escapes the prefix it matches', () => {
    expect(readInvalidation(PREFIX, { subPrefix: 'a.b:' })).toEqual({
      prefix: 'app:a.b:',
      pattern: 'app:a.b:*',
      cursor: '0',
      isDryRun: false
    })
  })

  it('takes a cursor of up to twenty digits and the dry-run flag as sent', () => {
    expect(readInvalidation(PREFIX, { cursor: '9'.repeat(20), isDryRun: true })).toMatchObject({
      cursor: '9'.repeat(20),
      isDryRun: true
    })
  })

  it('matches the one literal of an exact scope', () => {
    expect(readInvalidation(EXACT, {})).toMatchObject({ prefix: 'flag:on', pattern: 'flag:on' })
  })
})

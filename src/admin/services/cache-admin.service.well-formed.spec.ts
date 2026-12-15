/**
 * Unit tests for the well-formed UTF-16 boundary of the admin key surface.
 *
 * Layer: admin. A key a caller names reaches Redis as UTF-8, where each unpaired surrogate becomes
 * U+FFFD, so it could be read as a key a deny scope written with a literal U+FFFD withholds. The
 * key is refused before any scope test and before any Redis command.
 */
import { CACHE_ERROR_CODES } from '@bymax-one/nest-cache'

import { resolveAdminOptions } from '../config/resolved-admin-options'
import { CacheAdminService } from './cache-admin.service'
import { FakeReader, SCOPES } from './__tests__/cache-admin.fixtures'

const LONE_HIGH = '\uD800'
const LONE_LOW = '\uDC00'
const PAIR = '😀'

const build = (reader: FakeReader): CacheAdminService =>
  new CacheAdminService({ getClient: () => reader }, resolveAdminOptions({ scopes: SCOPES }))

describe('CacheAdminService refuses ill-formed UTF-16 keys', () => {
  // Scenario: a key holding an unpaired surrogate inside a scope's prefix.
  // Rule: describeKey and revealValue throw INVALID_KEY with a fixed reason that never echoes the
  // key, and neither sends a Redis command.
  it.each([
    ['describeKey', LONE_HIGH],
    ['describeKey', LONE_LOW],
    ['revealValue', LONE_HIGH],
    ['revealValue', LONE_LOW]
  ] as const)('%s refuses %j', async (method, lone) => {
    const reader = new FakeReader()
    const key = `app:u${lone}`

    const error: unknown = await build(reader)
      [method]('cache', key)
      .then(
        () => undefined,
        (caught: unknown) => caught
      )

    expect(error).toMatchObject({
      code: CACHE_ERROR_CODES.INVALID_KEY,
      details: { reason: 'ill_formed_key' }
    })
    expect(JSON.stringify(error)).not.toContain('u\\ud800')
    expect(reader.calls).toEqual([])
  })

  // Scenario: well-formed text next to the refused input.
  // Rule: U+FFFD itself and a surrogate pair are well-formed and are described as before.
  it.each([
    ['U+FFFD', 'app:u�'],
    ['a surrogate pair', `app:u${PAIR}`]
  ])('still describes a key holding %s', async (_name, key) => {
    const detail = await build(new FakeReader()).describeKey('cache', key)

    expect(detail).toMatchObject({ key, scopeId: 'cache' })
  })
})

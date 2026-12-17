/**
 * Unit tests for {@link AdminConnectionRegistry}: tokens resolved once, at init, and a label that
 * selects only what a scope declared.
 *
 * Layer: admin.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { resolveAdminOptions } from '../config/resolved-admin-options'
import {
  AdminConnectionRegistry,
  DEFAULT_CONNECTION_ID,
  isClusterClient
} from './admin-connection-registry'
import { FakeReader, SCOPES } from './__tests__/cache-admin.fixtures'

import type { CacheScope } from '../interfaces/cache-scope.interface'

const TOKEN = Symbol('billing')
const BILLING: CacheScope = {
  id: 'billing',
  label: 'Billing',
  pattern: 'bill:*',
  isReadable: true,
  origin: 'o',
  connection: TOKEN,
  connectionLabel: 'billing-redis'
}

/** Builds the registry over a `get` that answers from `table`. */
function build(
  table: Map<unknown, unknown>,
  scopes: readonly CacheScope[] = [...SCOPES, BILLING]
): { registry: AdminConnectionRegistry; get: jest.Mock; own: { getClient: () => FakeReader } } {
  const own = { getClient: (): FakeReader => new FakeReader() }
  const get = jest.fn((token: unknown) => {
    if (!table.has(token)) throw new Error('not found')
    return table.get(token)
  })
  const registry = new AdminConnectionRegistry(
    { get } as never,
    own,
    resolveAdminOptions({ scopes })
  )
  return { registry, get, own }
}

describe('AdminConnectionRegistry', () => {
  it('resolves each distinct token once, non-strict, at init', () => {
    const source = { getClient: (): FakeReader => new FakeReader() }
    const twin: CacheScope = { ...BILLING, id: 'billing2', pattern: 'bill2:*' }
    const { registry, get } = build(new Map([[TOKEN, source]]), [...SCOPES, BILLING, twin])

    registry.onModuleInit()

    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith(TOKEN, { strict: false })
    expect(registry.connectionOf(BILLING)).toEqual({ id: 'billing-redis', source })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('gives the cache module its own connection for a scope that names none', () => {
    const { registry, get, own } = build(new Map(), SCOPES)

    registry.onModuleInit()

    expect(registry.connectionOf(SCOPES[0]!)).toEqual({ id: DEFAULT_CONNECTION_ID, source: own })
    expect(get).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing', new Map()],
    ['a value without getClient', new Map([[TOKEN, {}]])],
    ['null', new Map([[TOKEN, null]])],
    ['a getClient that is not a function', new Map([[TOKEN, { getClient: 1 }]])],
    ['a string', new Map([[TOKEN, 'x']])]
  ])('fails the boot when the token resolves to %s, naming the position only', (_name, table) => {
    const { registry } = build(table)
    let error: CacheException | undefined
    try {
      registry.onModuleInit()
    } catch (caught) {
      error = caught as CacheException
    }

    expect(error?.code).toBe(CACHE_ERROR_CODES.INVALID_SCOPE)
    expect(error?.details).toEqual({
      reason: 'scopes[2].connection does not resolve to a provider with getClient()',
      option: 'scopes[2].connection'
    })
    expect(JSON.stringify(error?.getResponse())).not.toContain('billing')
  })

  it('keeps the lookup failure as the cause and never in the body', () => {
    const { registry } = build(new Map())
    let error: CacheException | undefined
    try {
      registry.onModuleInit()
    } catch (caught) {
      error = caught as CacheException
    }

    expect(error?.cause).toEqual(new Error('not found'))
    expect(JSON.stringify(error?.getResponse())).not.toContain('not found')
  })

  it('accepts a source that is a function with getClient', () => {
    const source = Object.assign(() => undefined, { getClient: (): FakeReader => new FakeReader() })
    const { registry } = build(new Map([[TOKEN, source]]))

    expect(() => registry.onModuleInit()).not.toThrow()
  })

  it('refuses a scope whose connection was never resolved instead of using the default', () => {
    const { registry } = build(
      new Map([[TOKEN, { getClient: (): FakeReader => new FakeReader() }]])
    )
    let error: CacheException | undefined
    try {
      registry.connectionOf(BILLING)
    } catch (caught) {
      error = caught as CacheException
    }

    expect(error?.code).toBe(CACHE_ERROR_CODES.INVALID_SCOPE)
    expect(error?.details).toEqual({ reason: 'connection_unresolved' })
  })

  it('gives each token its own source, not the first one resolved', () => {
    const first = { getClient: (): FakeReader => new FakeReader() }
    const second = { getClient: (): FakeReader => new FakeReader() }
    const other = Symbol('other')
    const twin: CacheScope = { ...BILLING, id: 'b2', connection: other, connectionLabel: 'other' }
    const { registry } = build(
      new Map<unknown, unknown>([
        [TOKEN, first],
        [other, second]
      ]),
      [BILLING, twin]
    )
    registry.onModuleInit()

    expect(registry.connectionOf(twin).source).toBe(second)
    expect(registry.connectionOf(BILLING).source).toBe(first)
  })

  it('gives the default for no label even when every scope names a connection', () => {
    const { registry, own } = build(
      new Map([[TOKEN, { getClient: (): FakeReader => new FakeReader() }]]),
      [BILLING]
    )
    registry.onModuleInit()

    expect(registry.connectionByLabel(undefined)).toEqual({ id: 'default', source: own })
  })

  it('selects a connection by label, and the default for none or "default"', () => {
    const source = { getClient: (): FakeReader => new FakeReader() }
    const { registry, own } = build(new Map([[TOKEN, source]]))
    registry.onModuleInit()

    expect(registry.connectionByLabel('billing-redis')).toEqual({ id: 'billing-redis', source })
    expect(registry.connectionByLabel(undefined)).toEqual({ id: 'default', source: own })
    expect(registry.connectionByLabel('default')).toEqual({ id: 'default', source: own })
  })

  it('refuses a label no scope declared with SCOPE_NOT_FOUND and no detail of the label', () => {
    const { registry } = build(
      new Map([[TOKEN, { getClient: (): FakeReader => new FakeReader() }]])
    )
    registry.onModuleInit()
    let error: CacheException | undefined
    try {
      registry.connectionByLabel('SECRET-LABEL')
    } catch (caught) {
      error = caught as CacheException
    }

    expect(error?.code).toBe(CACHE_ERROR_CODES.SCOPE_NOT_FOUND)
    expect(error?.details).toEqual({ reason: 'unknown_connection' })
    expect(JSON.stringify(error?.getResponse())).not.toContain('SECRET-LABEL')
  })
})

describe('isClusterClient', () => {
  it('reads the flag the driver sets, and only when it is true', () => {
    expect(isClusterClient(Object.assign(new FakeReader(), { isCluster: true }))).toBe(true)
    expect(isClusterClient(Object.assign(new FakeReader(), { isCluster: false }))).toBe(false)
    expect(isClusterClient(Object.assign(new FakeReader(), { isCluster: 'yes' }))).toBe(false)
    expect(isClusterClient(new FakeReader())).toBe(false)
  })
})

describe('AdminConnectionRegistry.connectionOf without a label', () => {
  it('names the connection after the scope', () => {
    const source = { getClient: (): FakeReader => new FakeReader() }
    const { registry } = build(new Map([[TOKEN, source]]))
    registry.onModuleInit()
    const { connectionLabel: _label, ...unlabelled } = BILLING

    expect(registry.connectionOf(unlabelled).id).toBe('billing')
  })
})

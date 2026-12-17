/**
 * Scopes on a dedicated connection: reads go to that connection's client, a deny on one connection
 * never shadows a key on another, and a connection that is a cluster is refused for scans.
 *
 * Layer: admin.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { resolveAdminOptions } from '../config/resolved-admin-options'
import { AdminConnectionRegistry } from './admin-connection-registry'
import { CacheAdminService } from './cache-admin.service'
import { FakeReader } from './__tests__/cache-admin.fixtures'

import type { CacheScope } from '../interfaces/cache-scope.interface'

const TOKEN = Symbol('billing')
const OWN: CacheScope = {
  id: 'own',
  label: 'Own',
  pattern: 'app:*',
  isReadable: true,
  origin: 'o'
}
const DENIED_OWN: CacheScope = {
  ...OWN,
  id: 'denied-own',
  pattern: 'app:secret:*',
  isReadable: false
}
const BILLING: CacheScope = {
  id: 'billing',
  label: 'Billing',
  pattern: 'app:*',
  isReadable: true,
  origin: 'o',
  connection: TOKEN,
  connectionLabel: 'billing-redis'
}

interface World {
  service: CacheAdminService
  own: FakeReader
  billing: FakeReader
}

/** Two connections: the cache module's and a dedicated one, with the registry initialised. */
function world(
  scopes: readonly CacheScope[],
  billing = new FakeReader(),
  withRegistry = true
): World {
  const own = new FakeReader([['0', ['own:key']]])
  const options = resolveAdminOptions({ scopes })
  const registry = new AdminConnectionRegistry(
    { get: (): unknown => ({ getClient: (): FakeReader => billing }) } as never,
    { getClient: (): FakeReader => own },
    options
  )
  registry.onModuleInit()
  const service = new CacheAdminService(
    { getClient: (): FakeReader => own },
    options,
    withRegistry ? registry : undefined
  )
  return { service, own, billing }
}

/** The error a promise rejects with. */
async function rejection(promise: Promise<unknown>): Promise<CacheException> {
  try {
    await promise
  } catch (error) {
    return error as CacheException
  }
  throw new Error('expected a rejection')
}

/**
 * One cache module and a registry whose tokens resolve to the providers the test names, so two
 * declarations can reach the same provider and the service can compare what they resolve to.
 */
function sharedWorld(
  scopes: readonly CacheScope[],
  providers: (cache: { getClient: () => FakeReader }) => ReadonlyMap<symbol, unknown>,
  withRegistry = true
): { service: CacheAdminService; own: FakeReader } {
  const own = new FakeReader([['0', ['own:key']]], { type: 'string', call: 'v' })
  const cache = { getClient: (): FakeReader => own }
  const table = providers(cache)
  const options = resolveAdminOptions({ scopes })
  const registry = new AdminConnectionRegistry(
    { get: (token: symbol): unknown => table.get(token) } as never,
    cache,
    options
  )
  registry.onModuleInit()
  return {
    service: new CacheAdminService(cache, options, withRegistry ? registry : undefined),
    own
  }
}

describe('CacheAdminService on a dedicated connection', () => {
  it('lists the scope through its own client and not the cache module’s', async () => {
    const billing = new FakeReader([['0', ['app:invoice']]])
    const { service, own } = world([BILLING], billing)

    const page = await service.listKeys('billing')

    expect(page.entries.map((entry) => entry.key)).toEqual(['app:invoice'])
    expect(billing.scanCursors).toHaveLength(1)
    expect(own.scanCursors).toHaveLength(0)
  })

  it('counts, describes and reveals through the scope’s client', async () => {
    const billing = new FakeReader([['0', ['app:a']]], { type: 'string', call: 'v' })
    const { service, own } = world([BILLING], billing)

    await service.countKeys('billing')
    await service.describeKey('billing', 'app:a')
    await service.revealValue('billing', 'app:a')

    expect(billing.scanCursors.length).toBeGreaterThan(0)
    expect(billing.calls.length).toBeGreaterThan(0)
    expect(own.scanCursors).toHaveLength(0)
    expect(own.calls).toHaveLength(0)
  })

  it('still reads a scope with no connection through the cache module’s client', async () => {
    const { service, own, billing } = world([OWN, BILLING])

    await service.listKeys('own')

    expect(own.scanCursors).toHaveLength(1)
    expect(billing.scanCursors).toHaveLength(0)
  })

  it('does not let a deny on the cache module’s connection withhold a key on another', async () => {
    const billing = new FakeReader([['0', []]], { type: 'string', call: 'v' })
    const { service } = world([DENIED_OWN, BILLING], billing)

    const result = await service.revealValue('billing', 'app:secret:x')

    expect(result.status).toBe('revealed')
  })

  it('still withholds a key denied on the same connection', async () => {
    const denied: CacheScope = {
      ...BILLING,
      id: 'denied',
      pattern: 'app:secret:*',
      isReadable: false
    }
    const { service, billing } = world([BILLING, denied])

    const result = await service.revealValue('billing', 'app:secret:x')

    expect(result.status).toBe('withheld')
    expect(billing.calls).toHaveLength(0)
  })

  it('withholds a key denied on the module’s connection when a token resolves to that same provider', async () => {
    const ALIAS = Symbol('alias')
    const aliased: CacheScope = {
      ...OWN,
      id: 'aliased',
      connection: ALIAS,
      connectionLabel: 'alias'
    }
    const { service } = sharedWorld([DENIED_OWN, aliased], (cache) => new Map([[ALIAS, cache]]))

    const result = await service.revealValue('aliased', 'app:secret:x')

    expect(result.status).toBe('withheld')
  })

  it('withholds a key denied through one token when another token resolves to the same provider', async () => {
    const FIRST = Symbol('first')
    const SECOND = Symbol('second')
    const shared = { getClient: (): FakeReader => new FakeReader([['0', []]]) }
    const denied: CacheScope = {
      ...DENIED_OWN,
      id: 'denied-first',
      connection: FIRST,
      connectionLabel: 'first'
    }
    const readable: CacheScope = {
      ...OWN,
      id: 'readable-second',
      connection: SECOND,
      connectionLabel: 'second'
    }
    const { service } = sharedWorld(
      [denied, readable],
      () =>
        new Map([
          [FIRST, shared],
          [SECOND, shared]
        ])
    )

    const result = await service.revealValue('readable-second', 'app:secret:x')

    expect(result.status).toBe('withheld')
  })

  it('keeps a deny on a dedicated connection from withholding the module’s own key', async () => {
    const deniedBilling: CacheScope = {
      ...BILLING,
      id: 'denied-billing',
      pattern: 'app:secret:*',
      isReadable: false
    }
    const { service } = sharedWorld(
      [OWN, deniedBilling],
      () => new Map([[TOKEN, { getClient: (): FakeReader => new FakeReader() }]])
    )

    const result = await service.revealValue('own', 'app:secret:x')

    expect(result.status).not.toBe('withheld')
  })

  it('refuses a scan on a connection that is a cluster', async () => {
    const cluster = Object.assign(new FakeReader(), { isCluster: true })
    const { service } = world([BILLING], cluster)

    const error = await rejection(service.listKeys('billing'))

    expect(error.code).toBe(CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER)
    expect(error.details).toEqual({ operation: 'scan' })
    expect(cluster.scanCursors).toHaveLength(0)
    expect((await rejection(service.countKeys('billing'))).code).toBe(
      CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER
    )
  })

  it('fails closed when the scope names a connection and no registry was given', async () => {
    const { service, own } = world([BILLING], new FakeReader(), false)

    const error = await rejection(service.listKeys('billing'))

    expect(error.code).toBe(CACHE_ERROR_CODES.INVALID_SCOPE)
    expect(error.details).toEqual({ reason: 'connection_unresolved' })
    expect(own.scanCursors).toHaveLength(0)
  })

  it('does not apply the dedicated-connection cluster refusal to the cache module’s own client', async () => {
    const { service, own } = world([OWN])
    Object.assign(own, { isCluster: true })

    const page = await service.listKeys('own')

    expect(page.entries.map((entry) => entry.key)).toEqual(['own:key'])
  })

  it('reports each scope with its connection and never the provider token', () => {
    const { service } = world([OWN, BILLING])

    const scopes = service.listScopes()

    expect(scopes.map((scope) => scope.connectionId)).toEqual(['default', 'billing-redis'])
    expect(scopes).toStrictEqual([
      { ...OWN, connectionId: 'default' },
      {
        id: 'billing',
        label: 'Billing',
        pattern: 'app:*',
        isReadable: true,
        origin: 'o',
        connectionLabel: 'billing-redis',
        connectionId: 'billing-redis'
      }
    ])
    expect(JSON.stringify(scopes)).not.toContain('Symbol')
  })
})

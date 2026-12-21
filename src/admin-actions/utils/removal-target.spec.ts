/**
 * Unit tests for the removal target: which connection a removal runs on, and which scopes that are
 * not writable still veto a key there, however the providers are wired.
 *
 * Layer: admin-actions.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'
import type { AdminConnectionRegistry, CacheScope } from '@bymax-one/nest-cache/admin'

import { FakeStore } from '../services/__tests__/actions.fixtures'

import { resolveTarget } from './removal-target'

const WRITABLE: CacheScope = {
  id: 'app',
  label: 'App',
  pattern: 'app:*',
  isReadable: true,
  isWritable: true,
  origin: 'o'
}
const PROTECTED: CacheScope = {
  id: 'secrets',
  label: 'Secrets',
  pattern: 'app:secret:*',
  isReadable: false,
  origin: 'o'
}

/** A registry that gives each scope the provider a test names, by scope id. */
function registryOf(
  providers: Record<string, { getClient: () => FakeStore }>
): Pick<AdminConnectionRegistry, 'connectionOf'> {
  return Object.assign(Object.create(null) as AdminConnectionRegistry, {
    connectionOf: (scope: CacheScope): { id: string; source: { getClient: () => FakeStore } } => ({
      id: scope.id,
      source: providers[scope.id]!
    })
  })
}

describe('resolveTarget vetoes', () => {
  it('vetoes a protected scope behind another provider of the same client', () => {
    const client = new FakeStore()
    const registry = registryOf({
      app: { getClient: (): FakeStore => client },
      secrets: { getClient: (): FakeStore => client }
    })

    const target = resolveTarget(registry, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', false)

    expect(target.isVetoed('app:secret:token')).toBe(true)
    expect(target.isVetoed('app:other')).toBe(false)
  })

  it('vetoes a protected scope on a separate client object by default', () => {
    // Two clients can reach one server and database, which object identity cannot show.
    const registry = registryOf({
      app: { getClient: (): FakeStore => new FakeStore() },
      secrets: { getClient: (): FakeStore => new FakeStore() }
    })

    const target = resolveTarget(registry, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', false)

    expect(target.isVetoed('app:secret:token')).toBe(true)
    expect(target.isVetoed('app:other')).toBe(false)
  })

  it('leaves a key alone when the host declares the connections disjoint', () => {
    const registry = registryOf({
      app: { getClient: (): FakeStore => new FakeStore() },
      secrets: { getClient: (): FakeStore => new FakeStore() }
    })

    const target = resolveTarget(registry, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', true)

    expect(target.isVetoed('app:secret:token')).toBe(false)
  })

  it('still vetoes the same provider and the same client when connections are declared disjoint', () => {
    const store = new FakeStore()
    const same = { getClient: (): FakeStore => store }
    const sameProvider = registryOf({ app: same, secrets: same })
    const sameClient = registryOf({
      app: { getClient: (): FakeStore => store },
      secrets: { getClient: (): FakeStore => store }
    })

    const byProvider = resolveTarget(
      sameProvider,
      [WRITABLE, PROTECTED],
      WRITABLE,
      'deleteKey',
      true
    )
    const byClient = resolveTarget(sameClient, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', true)

    expect(byProvider.isVetoed('app:secret:token')).toBe(true)
    expect(byClient.isVetoed('app:secret:token')).toBe(true)
  })
})

describe('resolveTarget vetoes by writability', () => {
  const NESTED_WRITABLE: CacheScope = { ...WRITABLE, id: 'nested', pattern: 'app:cache:*' }
  const OMITTING: CacheScope = {
    id: 'omits',
    label: 'Omits',
    pattern: 'app:omit:*',
    isReadable: true,
    origin: 'o'
  }
  const FALSE: CacheScope = { ...PROTECTED, id: 'false', pattern: 'app:false:*', isWritable: false }

  const registry = (): ReturnType<typeof registryOf> => {
    const client = new FakeStore()
    const provider = { getClient: (): FakeStore => client }
    return registryOf({
      app: provider,
      nested: provider,
      omits: provider,
      false: provider,
      secrets: provider
    })
  }

  it('does not veto a key under another writable scope', () => {
    const target = resolveTarget(
      registry(),
      [WRITABLE, NESTED_WRITABLE, PROTECTED],
      WRITABLE,
      'deleteKey',
      false
    )

    expect(target.isVetoed('app:cache:a')).toBe(false)
    expect(target.isVetoed('app:secret:a')).toBe(true)
  })

  it('never vetoes the scope it was named for, whether or not it is writable', () => {
    const target = resolveTarget(registry(), [PROTECTED, WRITABLE], PROTECTED, 'deleteKey', false)

    expect(target.isVetoed('app:secret:a')).toBe(false)
    expect(target.isVetoed('app:other')).toBe(false)
  })

  it('vetoes a scope that omits isWritable and one that sets it to false', () => {
    const target = resolveTarget(
      registry(),
      [WRITABLE, OMITTING, FALSE],
      WRITABLE,
      'deleteKey',
      false
    )

    expect(target.isVetoed('app:omit:a')).toBe(true)
    expect(target.isVetoed('app:false:a')).toBe(true)
    expect(target.isVetoed('app:free')).toBe(false)
  })

  it('vetoes through a shared provider whose client differs, when declared disjoint', () => {
    // One provider that hands out a new client on every call: the provider is all they share.
    const shared = { getClient: (): FakeStore => new FakeStore() }
    const [appClient, secretsClient] = [new FakeStore(), new FakeStore()]
    const sameProviderOnly = registryOf({ app: shared, secrets: shared })
    const differentClients = registryOf({
      app: { getClient: (): FakeStore => appClient },
      secrets: { getClient: (): FakeStore => secretsClient }
    })

    const byProvider = resolveTarget(
      sameProviderOnly,
      [WRITABLE, PROTECTED],
      WRITABLE,
      'deleteKey',
      true
    )
    const byNeither = resolveTarget(
      differentClients,
      [WRITABLE, PROTECTED],
      WRITABLE,
      'deleteKey',
      true
    )

    expect(byProvider.isVetoed('app:secret:a')).toBe(true)
    expect(byNeither.isVetoed('app:secret:a')).toBe(false)
  })
})

describe('resolveTarget on a client that prefixes its keys', () => {
  const withOptions = (options: unknown): FakeStore => Object.assign(new FakeStore(), { options })
  const refusal = (client: FakeStore): unknown => {
    const registry = registryOf({ app: { getClient: (): FakeStore => client } })
    try {
      resolveTarget(registry, [WRITABLE], WRITABLE, 'deleteKey', false)
    } catch (error) {
      return (error as { details?: unknown }).details
    }
    return undefined
  }

  it('refuses a client whose keyPrefix is not empty', () => {
    expect(refusal(withOptions({ keyPrefix: 'P:' }))).toEqual({
      reason: 'connection_has_key_prefix'
    })
  })

  it('refuses a keyPrefix that is not a string, whatever it holds', () => {
    expect(refusal(withOptions({ keyPrefix: 5 }))).toEqual({ reason: 'connection_has_key_prefix' })
    expect(refusal(withOptions({ keyPrefix: null }))).toEqual({
      reason: 'connection_has_key_prefix'
    })
  })

  it('accepts an empty keyPrefix, a missing one and options that are not an object', () => {
    expect(refusal(withOptions({ keyPrefix: '' }))).toBeUndefined()
    expect(refusal(withOptions({}))).toBeUndefined()
    expect(refusal(withOptions(null))).toBeUndefined()
    expect(refusal(withOptions('P:'))).toBeUndefined()
  })
})

describe('resolveTarget with a protected scope on a connection that refuses its client', () => {
  /** What `CacheService.getClient()` does under Redis Cluster. */
  const clusterMain = (): FakeStore => {
    throw new CacheException(CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER, { operation: 'getClient' })
  }
  const registry = (secrets: () => FakeStore): Pick<AdminConnectionRegistry, 'connectionOf'> =>
    registryOf({
      app: { getClient: (): FakeStore => new FakeStore() },
      secrets: { getClient: secrets }
    })

  it('still vetoes the key by default, without asking the refusing connection for a client', () => {
    const target = resolveTarget(
      registry(clusterMain),
      [WRITABLE, PROTECTED],
      WRITABLE,
      'deleteKey',
      false
    )

    expect(target.isVetoed('app:secret:token')).toBe(true)
  })

  it("leaves the key alone when declared disjoint, since a cluster is no other scope's client", () => {
    const target = resolveTarget(
      registry(clusterMain),
      [WRITABLE, PROTECTED],
      WRITABLE,
      'deleteKey',
      true
    )

    expect(target.isVetoed('app:secret:token')).toBe(false)
  })

  it('removes nothing when the named scope sits on the refusing connection too', () => {
    // The refusal is the only way a veto's connection is read as "not the same client", and the
    // named scope's own connection is refused first, so no removal runs on a cluster at all.
    const both = registryOf({
      app: { getClient: clusterMain },
      secrets: { getClient: clusterMain }
    })

    for (const isDisjoint of [false, true]) {
      expect(() =>
        resolveTarget(both, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', isDisjoint)
      ).toThrow(expect.objectContaining({ code: CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER }))
    }
  })

  it('refuses a named client that is itself a cluster, whatever the veto provider does', () => {
    const cluster = Object.assign(new FakeStore(), { isCluster: true })
    const named = registryOf({
      app: { getClient: (): FakeStore => cluster },
      secrets: { getClient: clusterMain }
    })

    expect(() => resolveTarget(named, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', true)).toThrow(
      expect.objectContaining({ code: CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER })
    )
  })

  it('does not hide any other failure of that connection', () => {
    const broken = (): FakeStore => {
      throw new Error('unrelated')
    }

    expect(() =>
      resolveTarget(registry(broken), [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', true)
    ).toThrow('unrelated')
  })

  it('does not hide a cache failure of another code either', () => {
    const refused = (): FakeStore => {
      throw new CacheException(CACHE_ERROR_CODES.INVALID_SCOPE, { reason: 'other' })
    }

    expect(() =>
      resolveTarget(registry(refused), [WRITABLE, PROTECTED], WRITABLE, 'deleteKey', true)
    ).toThrow(expect.objectContaining({ code: CACHE_ERROR_CODES.INVALID_SCOPE }))
  })
})

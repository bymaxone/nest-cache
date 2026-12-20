/**
 * Unit tests for the removal target: which connection a removal runs on, and which scopes that are
 * not writable still veto a key there, however the providers are wired.
 *
 * Layer: admin-actions.
 */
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

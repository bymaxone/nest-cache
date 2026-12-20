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
  it('vetoes a protected scope that lives behind a different provider of the same client', () => {
    const client = new FakeStore()
    const registry = registryOf({
      app: { getClient: (): FakeStore => client },
      secrets: { getClient: (): FakeStore => client }
    })

    const target = resolveTarget(registry, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey')

    expect(target.isVetoed('app:secret:token')).toBe(true)
    expect(target.isVetoed('app:other')).toBe(false)
  })

  it('does not veto a protected scope that lives on another client', () => {
    const registry = registryOf({
      app: { getClient: (): FakeStore => new FakeStore() },
      secrets: { getClient: (): FakeStore => new FakeStore() }
    })

    const target = resolveTarget(registry, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey')

    expect(target.isVetoed('app:secret:token')).toBe(false)
  })

  it('vetoes a protected scope that shares the very same provider', () => {
    const store = new FakeStore()
    const provider = { getClient: (): FakeStore => store }
    const registry = registryOf({ app: provider, secrets: provider })

    const target = resolveTarget(registry, [WRITABLE, PROTECTED], WRITABLE, 'deleteKey')

    expect(target.isVetoed('app:secret:token')).toBe(true)
  })
})

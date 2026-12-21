/**
 * Unit tests for what the removal service reports and sends when it refuses, batches or closes a
 * call: the fixed details of each refusal, the cursor it starts from, the keys of each `UNLINK`,
 * the sink shape it accepts and the line it logs when the closing event is lost.
 *
 * Layer: admin-actions.
 */
import { Logger } from '@nestjs/common'

import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { resolveTarget } from '../utils/removal-target'
import { FakeStore, SCOPES, world } from './__tests__/actions.fixtures'

import type { AdminConnectionRegistry } from '@bymax-one/nest-cache/admin'

const CONTEXT = { actor: { id: 'op-1', tenantId: 't-1' } }

/** Runs a call and returns the exception it was refused with. */
async function refusal(call: () => Promise<unknown>): Promise<CacheException> {
  try {
    await call()
  } catch (error) {
    return error as CacheException
  }
  throw new Error('the call was not refused')
}

describe('the details of a refusal', () => {
  it.each([
    [
      'an ill-formed key',
      'app',
      'app:\ud800',
      CACHE_ERROR_CODES.INVALID_KEY,
      { reason: 'ill_formed_key' }
    ],
    [
      'a key outside the scope',
      'app',
      'other:a',
      CACHE_ERROR_CODES.KEY_NOT_IN_SCOPE,
      { scopeId: 'app', key: 'other:a' }
    ],
    [
      'a key a protected scope covers',
      'app',
      'app:secret:token',
      CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE,
      { scopeId: 'app', key: 'app:secret:token' }
    ],
    [
      'a scope that is not writable',
      'app-secrets',
      'app:secret:a',
      CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE,
      { scopeId: 'app-secrets' }
    ]
  ])('names what refused %s', async (_name, scopeId, key, code, details) => {
    const { service } = world(['app:a', 'app:secret:token'])

    const error = await refusal(() => service.deleteKey(scopeId, key, CONTEXT))

    expect(error.code).toBe(code)
    expect(error.details).toEqual(details)
  })

  it('names the operation when a cluster is refused', async () => {
    const make = (): ReturnType<typeof world> =>
      world(['app:a'], {}, SCOPES, new FakeStore(['app:a'], 2, true))

    const deleted = await refusal(() => make().service.deleteKey('app', 'app:a', CONTEXT))
    const invalidated = await refusal(() => make().service.invalidatePrefix('app', {}, CONTEXT))

    expect(deleted.details).toEqual({ operation: 'deleteKey' })
    expect(invalidated.details).toEqual({ operation: 'invalidatePrefix' })
  })

  it('names why a client that cannot unlink is refused', async () => {
    const store = new FakeStore(['app:a'])
    Object.defineProperty(store, 'unlink', { value: undefined })
    const { service } = world(['app:a'], {}, SCOPES, store)

    const error = await refusal(() => service.deleteKey('app', 'app:a', CONTEXT))

    expect(error.details).toEqual({ reason: 'connection_cannot_unlink' })
  })
})

describe('the sink shape', () => {
  it.each([
    ['an object without record', {}],
    ['a record that is not a function', { record: 1 }]
  ])('refuses %s before any work', async (_name, audit) => {
    const { service, store } = world(['app:a'])
    Object.defineProperty(service, 'options', {
      value: { unlinkBatchLimit: 1, invalidateRoundsLimit: 1, audit }
    })

    const error = await refusal(() => service.deleteKey('app', 'app:a', CONTEXT))

    expect(error.code).toBe(CACHE_ERROR_CODES.AUDIT_UNAVAILABLE)
    expect(store.commands).toEqual([])
  })
})

describe('a sink that does not answer in time', () => {
  it('ends the call with the library own audit failure, with no cause wrapped around it', async () => {
    const { service, sink } = world(['app:a'])
    sink.hangs = true

    const error = await refusal(() => service.deleteKey('app', 'app:a', CONTEXT))

    expect(error.code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
    expect(error.cause).toBeUndefined()
  })

  it('wraps what the sink threw as the cause of the audit failure', async () => {
    const { service, sink } = world(['app:a'])
    sink.failOn = 0

    const error = await refusal(() => service.deleteKey('app', 'app:a', CONTEXT))

    expect(error.code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
    expect(error.cause).toBeInstanceOf(Error)
  })
})

describe('the closing event', () => {
  it('logs a fixed line, with nothing of the failure, when it is lost', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const { service, sink } = world(['app:a'])
    sink.failOn = 1

    await service.deleteKey('app', 'app:a', CONTEXT)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      'The audit sink did not record the outcome of a removal that already ran.'
    )
    warn.mockRestore()
  })
})

describe('what is sent to the store', () => {
  it('starts a walk at cursor 0', async () => {
    const { service, store } = world(['app:a'])

    await service.invalidatePrefix('app', {}, CONTEXT)

    expect(store.cursors[0]).toBe('0')
  })

  it('accepts a cursor of twenty digits and refuses one of twenty-one or with a trailing letter', async () => {
    const { service, store } = world(['app:a'])

    await service.invalidatePrefix('app', { cursor: '1'.repeat(20) }, CONTEXT)
    const long = await refusal(() =>
      service.invalidatePrefix('app', { cursor: '1'.repeat(21) }, CONTEXT)
    )
    const trailing = await refusal(() =>
      service.invalidatePrefix('app', { cursor: '12a' }, CONTEXT)
    )

    expect(store.cursors).toEqual(['1'.repeat(20)])
    expect(long.details).toEqual({ reason: 'cursor_shape' })
    expect(trailing.details).toEqual({ reason: 'cursor_shape' })
  })

  it('sends each UNLINK with at most the batch limit of keys, and never an empty one', async () => {
    const { service, store } = world(
      ['app:a', 'app:b', 'app:c', 'app:d'],
      { unlinkBatchLimit: 2 },
      SCOPES,
      // A server may return more keys than the COUNT hint it was given.
      new FakeStore(['app:a', 'app:b', 'app:c', 'app:d'], 4)
    )

    await service.invalidatePrefix('app', {}, CONTEXT)

    expect(store.unlinks.map((keys) => keys.length)).toEqual([2, 2])
    expect(store.unlinks.flat().sort()).toEqual(['app:a', 'app:b', 'app:c', 'app:d'])
  })

  it('sends one UNLINK, with the one key, when the batch limit equals the count', async () => {
    const { service, store } = world(['app:a'], { unlinkBatchLimit: 1 })

    await service.deleteKey('app', 'app:a', CONTEXT)

    expect(store.unlinks).toEqual([['app:a']])
  })

  it('removes only keys under the sub-prefix when the server ignores MATCH', async () => {
    const { service, store } = world(['app:a:1', 'app:b:1'])
    store.isIgnoringMatch = true

    const page = await service.invalidatePrefix('app', { subPrefix: 'a:' }, CONTEXT)

    expect(page).toMatchObject({ removedCount: 1, skippedCount: 0 })
    expect([...store.keys]).toEqual(['app:b:1'])
  })
})

describe('which keys a removal covers', () => {
  const store = new FakeStore()
  const registry = Object.assign(Object.create(null) as AdminConnectionRegistry, {
    connectionOf: (): { id: string; source: { getClient: () => FakeStore } } => ({
      id: 'c',
      source: { getClient: (): FakeStore => store }
    })
  })
  const target = resolveTarget(registry, [], SCOPES[0]!, 'deleteKey', false)
  const actor = CONTEXT.actor
  const scopeOf = (id: string): (typeof SCOPES)[number] => SCOPES.find((scope) => scope.id === id)!

  it('covers an exact scope key only when the prefix is that very key', () => {
    const { service } = world([])
    const plan = { actor, scope: scopeOf('exact'), target }

    expect(service['isUnder'](plan, 'flag:on', 'flag:on')).toBe(true)
    expect(service['isUnder'](plan, 'flag:other', 'flag:on')).toBe(false)
    expect(service['isUnder'](plan, 'flag:on', 'flag:on:x')).toBe(false)
  })

  it('covers a prefix scope key only when it is in scope and under the prefix', () => {
    const { service } = world([])
    const plan = { actor, scope: scopeOf('app'), target }

    expect(service['isUnder'](plan, 'app:a:', 'app:a:1')).toBe(true)
    expect(service['isUnder'](plan, 'app:a:', 'app:b:1')).toBe(false)
    expect(service['isUnder'](plan, 'zz:', 'zz:1')).toBe(false)
  })
})

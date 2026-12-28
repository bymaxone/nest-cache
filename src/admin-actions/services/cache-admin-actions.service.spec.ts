/**
 * Unit tests for the removal service: what it refuses before it writes, what it audits and when,
 * how a prefix is walked in bounded pages, and how a protected scope nested in a writable one wins.
 *
 * Layer: admin-actions.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { FakeStore, SCOPES, world } from './__tests__/actions.fixtures'

const CONTEXT = { actor: { id: 'op-1', tenantId: 't-1' } }

/** Who asked and on which scope: every audit event of a prefix removal must carry both. */
const WHO_AND_WHERE = { scopeId: 'app', actor: CONTEXT.actor }

/** Runs a call and returns the code it was refused with, or `undefined` when it succeeded. */
async function refusedWith(call: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await call()
  } catch (error) {
    return (error as CacheException).code
  }
  return undefined
}

describe('deleteKey', () => {
  it('removes the key, audits before the write and again after it', async () => {
    const { service, store, sink, trace } = world(['app:a', 'app:b'])

    const result = await service.deleteKey('app', 'app:a', CONTEXT)

    expect(trace).toEqual(['audit:requested', 'UNLINK', 'audit:completed'])
    expect(result).toEqual({ status: 'deleted', scopeId: 'app', key: 'app:a' })
    expect([...store.keys]).toEqual(['app:b'])
    expect(store.commands).toEqual(['UNLINK'])
    expect(sink.events.map((event) => [event.action, 'phase' in event && event.phase])).toEqual([
      ['delete_key', 'requested'],
      ['delete_key', 'completed']
    ])
    expect(sink.events[0]).toMatchObject({
      scopeId: 'app',
      key: 'app:a',
      actor: CONTEXT.actor,
      isDryRun: false
    })
    expect(sink.events[1]).toMatchObject({ removedCount: 1 })
  })

  it('answers missing for a key that is not there, and audits it all the same', async () => {
    const { service, sink } = world([])

    const result = await service.deleteKey('app', 'app:gone', CONTEXT)

    expect(result.status).toBe('missing')
    expect(sink.events).toHaveLength(2)
  })

  it('removes nothing when the sink fails on the request event', async () => {
    const { service, store, sink } = world(['app:a'])
    sink.failOn = 0

    const code = await refusedWith(() => service.deleteKey('app', 'app:a', CONTEXT))

    expect(code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
    expect([...store.keys]).toEqual(['app:a'])
    expect(store.commands).toEqual([])
  })

  it('removes nothing when the sink does not answer in time', async () => {
    const { service, store, sink } = world(['app:a'])
    sink.hangs = true

    const code = await refusedWith(() => service.deleteKey('app', 'app:a', CONTEXT))

    expect(code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
    expect([...store.keys]).toEqual(['app:a'])
  })

  it('keeps the removal when only the closing event fails', async () => {
    const { service, store, sink } = world(['app:a'])
    sink.failOn = 1

    const result = await service.deleteKey('app', 'app:a', CONTEXT)

    expect(result.status).toBe('deleted')
    expect(store.keys.size).toBe(0)
  })

  it.each([
    ['an unknown scope', 'nope', 'app:a', CACHE_ERROR_CODES.SCOPE_NOT_FOUND],
    [
      'a scope that is not writable',
      'app-secrets',
      'app:secret:a',
      CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE
    ],
    ['a key outside the scope', 'app', 'other:a', CACHE_ERROR_CODES.KEY_NOT_IN_SCOPE],
    ['an ill-formed key', 'app', 'app:\ud800', CACHE_ERROR_CODES.INVALID_KEY],
    // The cast feeds a value the type forbids on purpose: the service must refuse it at run time.
    ['a key that is not a string', 'app', 5 as unknown as string, CACHE_ERROR_CODES.INVALID_KEY]
  ])('refuses %s before it writes or audits', async (_name, scopeId, key, code) => {
    const { service, store, sink } = world(['app:a', 'app:secret:a'])

    expect(await refusedWith(() => service.deleteKey(scopeId, key, CONTEXT))).toBe(code)
    expect(store.commands).toEqual([])
    expect(sink.events).toEqual([])
  })

  it('lets a protected scope nested in the named one win, even through the broad scope', async () => {
    const { service, store, sink } = world(['app:secret:token'])

    const code = await refusedWith(() => service.deleteKey('app', 'app:secret:token', CONTEXT))

    expect(code).toBe(CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE)
    expect(store.keys.has('app:secret:token')).toBe(true)
    expect(sink.events).toEqual([])
  })

  it('lets a protected scope on another client win unless the connections are declared disjoint', async () => {
    const apart = new Map([['app-secrets', new FakeStore()]])
    const shared = world(['app:secret:token'], {}, SCOPES, undefined, apart)
    const disjoint = world(
      ['app:secret:token'],
      { areConnectionsDisjoint: true },
      SCOPES,
      undefined,
      apart
    )

    const refused = await refusedWith(() =>
      shared.service.deleteKey('app', 'app:secret:token', CONTEXT)
    )
    const removed = await disjoint.service.deleteKey('app', 'app:secret:token', CONTEXT)

    expect(refused).toBe(CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE)
    expect(shared.store.keys.has('app:secret:token')).toBe(true)
    expect(removed).toMatchObject({ status: 'deleted' })
    expect(disjoint.store.keys.has('app:secret:token')).toBe(false)
  })

  it('treats a scope that omits isWritable as not writable', async () => {
    const scopes = [{ ...SCOPES[0]!, isWritable: undefined }] as never
    const { service } = world(['app:a'], {}, scopes)

    expect(await refusedWith(() => service.deleteKey('app', 'app:a', CONTEXT))).toBe(
      CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE
    )
  })

  it.each([
    undefined,
    {},
    { actor: {} },
    { actor: { id: '' } },
    { actor: { id: 'a', tenantId: 3 } }
  ])('refuses a call without a usable actor (%j)', async (context) => {
    const { service, store, sink } = world(['app:a'])

    const code = await refusedWith(() => service.deleteKey('app', 'app:a', context as never))

    expect(code).toBe(CACHE_ERROR_CODES.AUDIT_ACTOR_REQUIRED)
    expect(store.commands).toEqual([])
    expect(sink.events).toEqual([])
  })

  it('refuses a cluster connection', async () => {
    const { service, store } = world(['app:a'], {}, SCOPES, new FakeStore(['app:a'], 2, true))

    expect(await refusedWith(() => service.deleteKey('app', 'app:a', CONTEXT))).toBe(
      CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER
    )
    expect(store.commands).toEqual([])
  })
})

describe('a connection that answers oddly', () => {
  it('refuses a client that cannot unlink before sending anything', async () => {
    const store = new FakeStore(['app:a'])
    Object.defineProperty(store, 'unlink', { value: undefined })
    const { service } = world(['app:a'], {}, SCOPES, store)

    expect(await refusedWith(() => service.deleteKey('app', 'app:a', CONTEXT))).toBe(
      CACHE_ERROR_CODES.INVALID_SCOPE
    )
    expect(store.commands).toEqual([])
  })

  it.each([['2'], [1.5], [undefined]])(
    'counts nothing removed for an UNLINK reply that is not an integer (%j)',
    async (reply) => {
      const store = new FakeStore(['app:a'])
      store.unlink = async (): Promise<number> => reply as never
      const { service } = world(['app:a'], {}, SCOPES, store)

      const result = await service.deleteKey('app', 'app:a', CONTEXT)

      expect(result.status).toBe('missing')
    }
  )
})

describe('invalidatePrefix', () => {
  const KEYS = ['app:a:1', 'app:a:2', 'app:a:3', 'app:b:1', 'app:b:2', 'other:x']

  it('removes everything under the scope, a bounded page at a time', async () => {
    const { service, store } = world(KEYS, { invalidateRoundsLimit: 1 })

    const first = await service.invalidatePrefix('app', {}, CONTEXT)

    expect(first).toMatchObject({
      prefix: 'app:',
      removedCount: 2,
      isComplete: false,
      isDryRun: false
    })
    expect(first.cursor).not.toBeNull()

    const rest = await service.invalidatePrefix('app', { cursor: first.cursor! }, CONTEXT)

    expect(rest.removedCount).toBeGreaterThan(0)
    expect([...store.keys].filter((key) => key.startsWith('app:'))).toHaveLength(
      KEYS.filter((key) => key.startsWith('app:')).length - first.removedCount - rest.removedCount
    )
  })

  it('walks to the end across rounds and reports a null cursor', async () => {
    const { service, store } = world(KEYS)

    const page = await service.invalidatePrefix('app', {}, CONTEXT)

    expect(page).toMatchObject({ removedCount: 5, skippedCount: 0, isComplete: true, cursor: null })
    expect([...store.keys]).toEqual(['other:x'])
  })

  it('narrows to a subPrefix and escapes it in the pattern', async () => {
    const { service, store } = world(KEYS)

    const page = await service.invalidatePrefix('app', { subPrefix: 'a:' }, CONTEXT)

    expect(page).toMatchObject({ prefix: 'app:a:', removedCount: 3 })
    expect(store.patterns.every((pattern) => pattern === 'app:a:*')).toBe(true)
    expect(store.keys.has('app:b:1')).toBe(true)
  })

  it('matches a scope prefix holding glob characters literally, never widening it', async () => {
    const scope = {
      id: 'odd',
      label: 'Odd',
      pattern: 'a]b^c-d:*',
      isReadable: true,
      isWritable: true,
      origin: 'o'
    }
    const { service, store } = world(['a]b^c-d:1', 'a]bXc-d:2', 'aXb^c-d:3'], {}, [scope])

    const page = await service.invalidatePrefix('odd', {}, CONTEXT)

    expect(page).toMatchObject({ removedCount: 1 })
    expect(store.patterns.every((pattern) => pattern === 'a\\]b\\^c\\-d:*')).toBe(true)
    expect([...store.keys].sort()).toEqual(['aXb^c-d:3', 'a]bXc-d:2'])
  })

  it('skips keys a protected scope also covers, and counts them', async () => {
    const { service, store } = world(['app:a', 'app:secret:t1', 'app:secret:t2'])

    const page = await service.invalidatePrefix('app', {}, CONTEXT)

    expect(page).toMatchObject({ removedCount: 1, skippedCount: 2 })
    expect([...store.keys].sort()).toEqual(['app:secret:t1', 'app:secret:t2'])
  })

  it('reports the same counts in a dry run and sends no write', async () => {
    const { service, store, sink } = world(['app:a', 'app:secret:t1', 'app:b'])

    const page = await service.invalidatePrefix('app', { isDryRun: true }, CONTEXT)

    expect(page).toMatchObject({ removedCount: 2, skippedCount: 1, isDryRun: true })
    expect(store.commands).not.toContain('UNLINK')
    expect(store.keys.size).toBe(3)
    expect(sink.events).toHaveLength(1)
    expect(sink.events[0]).toMatchObject({ ...WHO_AND_WHERE, isDryRun: true, prefix: 'app:' })
  })

  it('audits the request before the first command and the counts after the run', async () => {
    const { service, sink, trace } = world(['app:a', 'app:secret:t1'])

    await service.invalidatePrefix('app', {}, CONTEXT)

    expect(trace).toEqual(['audit:requested', 'SCAN', 'UNLINK', 'audit:completed'])
    expect(sink.events).toHaveLength(2)
    expect(sink.events[0]).toMatchObject({
      ...WHO_AND_WHERE,
      action: 'invalidate_prefix',
      phase: 'requested',
      prefix: 'app:',
      isDryRun: false
    })
    expect(sink.events[1]).toMatchObject({
      ...WHO_AND_WHERE,
      phase: 'completed',
      removedCount: 1,
      skippedCount: 1
    })
  })

  it('touches nothing when the sink fails on the request event', async () => {
    const { service, store, sink } = world(KEYS)
    sink.failOn = 0

    expect(await refusedWith(() => service.invalidatePrefix('app', {}, CONTEXT))).toBe(
      CACHE_ERROR_CODES.AUDIT_FAILED
    )
    expect(store.commands).toEqual([])
  })

  it('sends UNLINK in batches of at most unlinkBatchLimit keys', async () => {
    const many = Array.from({ length: 7 }, (_value, index) => `app:k${index}`)
    const { service, store } = world(many, { unlinkBatchLimit: 3 })
    const sizes: number[] = []
    const original = store.unlink.bind(store)
    store.unlink = async (...keys: string[]): Promise<number> => {
      sizes.push(keys.length)
      return await original(...keys)
    }

    const page = await service.invalidatePrefix('app', {}, CONTEXT)

    expect(page.removedCount).toBe(7)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(3)
  })

  it('counts a key once however many times a scan returns it', async () => {
    const { service, store } = world(['app:a'])
    store.scan = async (cursor: string): Promise<[string, string[]]> =>
      cursor === '0' ? ['1', ['app:a']] : ['0', ['app:a']]

    const page = await service.invalidatePrefix('app', { isDryRun: true }, CONTEXT)

    expect(page.removedCount).toBe(1)
  })

  it('ignores a key the server returns that is not under the prefix', async () => {
    const { service, store } = world([])
    store.scan = async (): Promise<[string, string[]]> => ['0', ['other:x', 'app:ok']]

    const page = await service.invalidatePrefix('app', { isDryRun: true }, CONTEXT)

    expect(page.removedCount).toBe(1)
  })

  it('removes the one key an exact scope names', async () => {
    const { service, store } = world(['flag:on', 'flag:on:x'])

    const page = await service.invalidatePrefix('exact', {}, CONTEXT)

    expect(page).toMatchObject({ prefix: 'flag:on', removedCount: 1 })
    expect([...store.keys]).toEqual(['flag:on:x'])
  })

  it.each([
    ['a subPrefix on an exact scope', 'exact', { subPrefix: 'x' }],
    ['an empty subPrefix', 'app', { subPrefix: '' }],
    ['a subPrefix over 256 characters', 'app', { subPrefix: 'a'.repeat(257) }],
    ['a star', 'app', { subPrefix: 'a*' }],
    ['a question mark', 'app', { subPrefix: 'a?' }],
    ['an opening bracket', 'app', { subPrefix: 'a[' }],
    ['a closing bracket', 'app', { subPrefix: 'a]' }],
    ['a backslash', 'app', { subPrefix: 'a\\' }],
    ['an unpaired surrogate', 'app', { subPrefix: 'a\ud800' }],
    ['a subPrefix that is not a string', 'app', { subPrefix: 4 }],
    ['a cursor that is not a number', 'app', { cursor: 'abc' }],
    ['a negative cursor', 'app', { cursor: '-1' }],
    ['a cursor that is not a string', 'app', { cursor: 5 }],
    ['an isDryRun that is not a boolean', 'app', { isDryRun: 'true' }]
  ])(
    'refuses %s as an invalid query without a command or an audit',
    async (_name, scopeId, bad) => {
      const { service, store, sink } = world(['app:a'])

      expect(
        await refusedWith(() => service.invalidatePrefix(scopeId, bad as never, CONTEXT))
      ).toBe(CACHE_ERROR_CODES.INVALID_QUERY)
      expect(store.commands).toEqual([])
      expect(sink.events).toEqual([])
    }
  )

  it('accepts a subPrefix of exactly 256 characters', async () => {
    const { service } = world([])

    const page = await service.invalidatePrefix('app', { subPrefix: 'a'.repeat(256) }, CONTEXT)

    expect(page.isComplete).toBe(true)
  })

  it('refuses a scope that is not writable and an unknown one', async () => {
    const { service } = world([])

    expect(await refusedWith(() => service.invalidatePrefix('app-secrets', {}, CONTEXT))).toBe(
      CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE
    )
    expect(await refusedWith(() => service.invalidatePrefix('nope', {}, CONTEXT))).toBe(
      CACHE_ERROR_CODES.SCOPE_NOT_FOUND
    )
  })
})

describe('describeConfig', () => {
  it('reports the limits and only the writable scopes', () => {
    const { service } = world([], { unlinkBatchLimit: 5, invalidateRoundsLimit: 6 })

    expect(service.describeConfig()).toEqual({
      unlinkBatchLimit: 5,
      invalidateRoundsLimit: 6,
      writableScopeIds: ['app', 'other', 'exact']
    })
  })
})

describe('without an audit sink', () => {
  it('answers AUDIT_UNAVAILABLE before any work, for both actions', async () => {
    const { service, store } = world(['app:a'])
    Object.defineProperty(service, 'options', {
      value: { unlinkBatchLimit: 1, invalidateRoundsLimit: 1, audit: undefined }
    })

    expect(await refusedWith(() => service.deleteKey('app', 'app:a', CONTEXT))).toBe(
      CACHE_ERROR_CODES.AUDIT_UNAVAILABLE
    )
    expect(await refusedWith(() => service.invalidatePrefix('app', {}, CONTEXT))).toBe(
      CACHE_ERROR_CODES.AUDIT_UNAVAILABLE
    )
    expect(store.commands).toEqual([])
  })
})

describe('a removal that fails after it was requested', () => {
  /** Makes the second `UNLINK` reject, so the first batch is already gone. */
  function failSecondBatch(store: FakeStore): void {
    const original = store.unlink.bind(store)
    let calls = 0
    store.unlink = async (...keys: string[]): Promise<number> => {
      calls += 1
      if (calls === 2) {
        throw new Error('connection lost: 10.0.0.5:6379')
      }
      return await original(...keys)
    }
  }

  it('records one failed event with the count removed so far and rethrows the original error', async () => {
    const { service, store, sink } = world(['app:a', 'app:b', 'app:c', 'app:d', 'app:e', 'app:f'])
    failSecondBatch(store)

    const error = await service
      .invalidatePrefix('app', {}, CONTEXT)
      .catch((cause: unknown) => cause)

    expect((error as Error).message).toBe('connection lost: 10.0.0.5:6379')
    expect(sink.events.map((event) => ('phase' in event ? event.phase : event.action))).toEqual([
      'requested',
      'failed'
    ])
    expect(sink.events[0]).toMatchObject({ ...WHO_AND_WHERE, phase: 'requested' })
    expect(sink.events[1]).toMatchObject({
      ...WHO_AND_WHERE,
      action: 'invalidate_prefix',
      phase: 'failed',
      removedCount: 2,
      reason: 'removal_failed',
      isDryRun: false
    })
    expect(JSON.stringify(sink.events[1])).not.toContain('10.0.0.5')
  })

  it('records a failed event for a key whose single UNLINK rejects', async () => {
    const { service, store, sink } = world(['app:a'])
    store.unlink = async (): Promise<number> => {
      throw new Error('down')
    }

    await expect(service.deleteKey('app', 'app:a', CONTEXT)).rejects.toThrow('down')

    expect(sink.events[1]).toMatchObject({
      action: 'delete_key',
      key: 'app:a',
      phase: 'failed',
      removedCount: 0,
      reason: 'removal_failed'
    })
  })

  it('still rethrows the original error when the sink fails on the failed event', async () => {
    const { service, store, sink } = world(['app:a'])
    store.unlink = async (): Promise<number> => {
      throw new Error('down')
    }
    sink.failOn = 1

    await expect(service.deleteKey('app', 'app:a', CONTEXT)).rejects.toThrow('down')
  })

  it('records nothing for a dry run, which sends no write', async () => {
    const { service, store, sink } = world(['app:a'])
    store.scan = async (): Promise<[string, string[]]> => {
      throw new Error('down')
    }

    await expect(service.invalidatePrefix('app', { isDryRun: true }, CONTEXT)).rejects.toThrow(
      'down'
    )

    expect(sink.events.map((event) => ('phase' in event ? event.phase : event.action))).toEqual([
      'requested'
    ])
  })

  it('records a failed event when the scan of a real run fails after a batch was removed', async () => {
    const { service, store, sink } = world(['app:a', 'app:b', 'app:c', 'app:d'])
    const original = store.scan.bind(store)
    let calls = 0
    store.scan = async (...args: Parameters<FakeStore['scan']>): Promise<[string, string[]]> => {
      calls += 1
      if (calls === 2) {
        throw new Error('down')
      }
      return await original(...args)
    }

    await expect(service.invalidatePrefix('app', {}, CONTEXT)).rejects.toThrow('down')

    expect(sink.events[1]).toMatchObject({ phase: 'failed', removedCount: 2 })
  })
})

describe('a client the driver guard refuses', () => {
  it('sends no UNLINK while a key is planted on Object.prototype, and records the failure', async () => {
    const { service, store, sink } = world(['app:a'])
    Object.defineProperty(Object.prototype, 'plantedForTest', {
      value: 1,
      configurable: true,
      enumerable: false
    })
    try {
      expect(await refusedWith(async () => await service.deleteKey('app', 'app:a', CONTEXT))).toBe(
        CACHE_ERROR_CODES.INVALID_OPTIONS
      )
    } finally {
      Reflect.deleteProperty(Object.prototype, 'plantedForTest')
    }

    expect(store.commands).toEqual([])
    expect([...store.keys]).toEqual(['app:a'])
    expect(sink.events.map((event) => ('phase' in event ? event.phase : event.action))).toEqual([
      'requested',
      'failed'
    ])
    expect(sink.events[1]).toMatchObject({ removedCount: 0 })
  })
})

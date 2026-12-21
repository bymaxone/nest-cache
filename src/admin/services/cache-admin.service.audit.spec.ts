/**
 * Audited reveals of {@link CacheAdminService}: with a sink configured, a value leaves the store
 * only after the record of it was accepted.
 *
 * Layer: admin.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { FakeReader, build } from './__tests__/cache-admin.fixtures'

import type { CacheAdminAuditEvent, ICacheAdminAuditSink } from '../interfaces/audit.interface'

const ACTOR = { id: 'op-1', tenantId: 't-9' }

/** A reader holding one string value; counts every command so a refused call can be shown to read nothing. */
function holding(value: string | null = 'SECRET-VALUE'): FakeReader {
  return new FakeReader([['0', []]], {
    type: value === null ? 'none' : 'string',
    call: value ?? ''
  })
}

/** A sink that keeps what it was given. */
function recording(): { sink: ICacheAdminAuditSink; events: CacheAdminAuditEvent[] } {
  const events: CacheAdminAuditEvent[] = []
  return {
    events,
    sink: {
      record: (event): void => {
        events.push(event)
      }
    }
  }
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

describe('CacheAdminService.revealValue without a sink', () => {
  it('behaves as before and ignores the context', async () => {
    const result = await build(holding()).revealValue('cache', 'app:k', { actor: { id: '' } })

    expect(result).toMatchObject({
      status: 'revealed',
      value: { kind: 'string', value: 'SECRET-VALUE' }
    })
  })

  it('does not require a context at all', async () => {
    const result = await build(holding()).revealValue('cache', 'app:k')

    expect(result.status).toBe('revealed')
  })
})

describe('CacheAdminService.revealValue with a sink', () => {
  it('records a revealed value, then returns it, without the value in the event', async () => {
    const { sink, events } = recording()

    const result = await build(holding(), { audit: sink }).revealValue('cache', 'app:k', {
      actor: ACTOR
    })

    expect(result).toMatchObject({
      status: 'revealed',
      value: { kind: 'string', value: 'SECRET-VALUE' }
    })
    expect(events).toEqual([
      {
        action: 'reveal',
        scopeId: 'cache',
        key: 'app:k',
        actor: ACTOR,
        at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
        outcome: 'revealed'
      }
    ])
    expect(JSON.stringify(events)).not.toContain('SECRET-VALUE')
    expect(Object.keys(events[0]!).sort()).toEqual([
      'action',
      'actor',
      'at',
      'key',
      'outcome',
      'scopeId'
    ])
  })

  it('awaits the sink before the value is released', async () => {
    const order: string[] = []
    const sink: ICacheAdminAuditSink = {
      record: async () => {
        await Promise.resolve()
        order.push('recorded')
      }
    }

    const result = await build(holding(), { audit: sink }).revealValue('cache', 'app:k', {
      actor: ACTOR
    })
    order.push('returned')

    expect(result.status).toBe('revealed')
    expect(order).toEqual(['recorded', 'returned'])
  })

  it('copies the actor and leaves out a field the caller added', async () => {
    const { sink, events } = recording()
    const actor = { id: 'op-2', email: 'a@b.c' }

    await build(holding(), { audit: sink }).revealValue('cache', 'app:k', { actor })

    expect(events[0]!.actor).toEqual({ id: 'op-2' })
    expect(events[0]!.actor).not.toBe(actor)
  })

  it.each([
    ['no context', undefined],
    ['no actor', {}],
    ['a null actor', { actor: null }],
    ['a non-object actor', { actor: 'op-1' }],
    ['an empty id', { actor: { id: '' } }],
    ['a numeric id', { actor: { id: 7 } }],
    ['a non-string tenant', { actor: { id: 'op', tenantId: 3 } }]
  ])('refuses %s with AUDIT_ACTOR_REQUIRED and reads nothing', async (_name, context) => {
    const reader = holding()
    const { sink, events } = recording()

    const error = await rejection(
      build(reader, { audit: sink }).revealValue('cache', 'app:k', context as never)
    )

    expect(error.code).toBe(CACHE_ERROR_CODES.AUDIT_ACTOR_REQUIRED)
    expect(events).toEqual([])
    expect(reader.calls).toEqual([])
  })

  it('discards the value and chains the cause when the sink throws', async () => {
    const failure = new Error('sink down: SECRET-VALUE')
    const sink: ICacheAdminAuditSink = {
      record: () => {
        throw failure
      }
    }

    const error = await rejection(
      build(holding(), { audit: sink }).revealValue('cache', 'app:k', { actor: ACTOR })
    )

    expect(error.code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
    expect(error.getStatus()).toBe(503)
    expect(error.cause).toBe(failure)
    expect(JSON.stringify(error.getResponse())).not.toContain('SECRET-VALUE')
    expect(JSON.stringify(error.getResponse())).not.toContain('sink down')
  })

  it('discards the value when the sink rejects, even with a falsy reason', async () => {
    const sink: ICacheAdminAuditSink = { record: () => Promise.reject(0) }

    const error = await rejection(
      build(holding(), { audit: sink }).revealValue('cache', 'app:k', { actor: ACTOR })
    )

    expect(error.code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
    expect(error.cause).toBe(0)
  })

  it('records a withheld reveal and returns the refusal even if the sink fails', async () => {
    const reader = holding()
    const events: CacheAdminAuditEvent[] = []
    const sink: ICacheAdminAuditSink = {
      record: (event) => {
        events.push(event)
        throw new Error('down')
      }
    }

    const result = await build(reader, { audit: sink }).revealValue('auth', 'auth:1', {
      actor: ACTOR
    })

    expect(result.status).toBe('withheld')
    expect(events).toMatchObject([{ scopeId: 'auth', key: 'auth:1', outcome: 'withheld' }])
    expect(reader.calls).toEqual([])
  })

  it('records a missing key and returns it even if the sink rejects', async () => {
    const events: CacheAdminAuditEvent[] = []
    const sink: ICacheAdminAuditSink = {
      record: async (event) => {
        events.push(event)
        throw new Error('down')
      }
    }

    const result = await build(holding(null), { audit: sink }).revealValue('cache', 'app:gone', {
      actor: ACTOR
    })

    expect(result).toEqual({ status: 'missing', key: 'app:gone' })
    expect(events).toMatchObject([{ outcome: 'missing' }])
  })

  it('does not record a call refused for its scope or key', async () => {
    const { sink, events } = recording()
    const service = build(holding(), { audit: sink })

    const unknown = await rejection(service.revealValue('nope', 'app:k', { actor: ACTOR }))
    const outside = await rejection(service.revealValue('cache', 'other:k', { actor: ACTOR }))

    expect(unknown.code).toBe(CACHE_ERROR_CODES.SCOPE_NOT_FOUND)
    expect(outside.code).toBe(CACHE_ERROR_CODES.KEY_NOT_IN_SCOPE)
    expect(events).toEqual([])
  })
})

// A sink that never answers must not hold the call: the bound is the `auditTimeoutMs` option.
describe('CacheAdminService.revealValue with a sink that never answers', () => {
  const hanging: ICacheAdminAuditSink = {
    record: async (): Promise<void> => await new Promise<void>(() => undefined)
  }

  it('discards a revealed value and ends with AUDIT_FAILED once the timeout passes', async () => {
    const error = await rejection(
      build(holding(), { audit: hanging, auditTimeoutMs: 20 }).revealValue('cache', 'app:k', {
        actor: ACTOR
      })
    )

    expect(error.code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
    expect(JSON.stringify(error)).not.toContain('SECRET-VALUE')
  })

  it('still answers a missing key, which moved no value', async () => {
    const result = await build(holding(null), { audit: hanging, auditTimeoutMs: 20 }).revealValue(
      'cache',
      'app:k',
      { actor: ACTOR }
    )

    expect(result.status).toBe('missing')
  })
})

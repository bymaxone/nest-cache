/**
 * Unit tests for the bounded audit record: a sink that never answers must not hold an operation.
 *
 * Layer: admin.
 */
import { CACHE_ERROR_CODES, CacheException } from '@bymax-one/nest-cache'

import { recordBounded } from './audit-record'

import type { CacheAdminAuditEvent, ICacheAdminAuditSink } from '../interfaces/audit.interface'

const EVENT: CacheAdminAuditEvent = {
  action: 'reveal',
  scopeId: 'cache',
  key: 'app:k',
  actor: { id: 'op-1' },
  at: '2026-12-20T00:00:00.000Z',
  outcome: 'revealed'
}

/** The error a promise rejects with. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected a rejection')
}

describe('recordBounded', () => {
  it('hands the sink the event and resolves once a synchronous sink returns', async () => {
    const seen: CacheAdminAuditEvent[] = []
    const sink: ICacheAdminAuditSink = { record: (event): void => void seen.push(event) }

    await expect(recordBounded(sink, EVENT, 50)).resolves.toBeUndefined()
    expect(seen).toEqual([EVENT])
  })

  it('waits for an asynchronous sink', async () => {
    const order: string[] = []
    const sink: ICacheAdminAuditSink = {
      record: async (): Promise<void> => {
        await Promise.resolve()
        order.push('recorded')
      }
    }

    await recordBounded(sink, EVENT, 50)
    order.push('returned')

    expect(order).toEqual(['recorded', 'returned'])
  })

  it('rethrows what a sink that throws synchronously threw', async () => {
    const failure = new Error('sink down')
    const sink: ICacheAdminAuditSink = {
      record: (): void => {
        throw failure
      }
    }

    expect(await rejection(recordBounded(sink, EVENT, 50))).toBe(failure)
  })

  it('rethrows what a sink that rejects rejected with', async () => {
    const failure = new Error('sink down')
    const sink: ICacheAdminAuditSink = {
      record: async (): Promise<void> => await Promise.reject(failure)
    }

    expect(await rejection(recordBounded(sink, EVENT, 50))).toBe(failure)
  })

  // A sink that never answers is the failure this exists for: without the bound the call hangs.
  it('ends a sink that never answers with AUDIT_FAILED once the timeout passes', async () => {
    const sink: ICacheAdminAuditSink = {
      record: async (): Promise<void> => await new Promise<void>(() => undefined)
    }

    const error = await rejection(recordBounded(sink, EVENT, 20))

    expect(error).toBeInstanceOf(CacheException)
    expect((error as CacheException).code).toBe(CACHE_ERROR_CODES.AUDIT_FAILED)
  })

  it('does not echo the event in the timeout error', async () => {
    const sink: ICacheAdminAuditSink = {
      record: async (): Promise<void> => await new Promise<void>(() => undefined)
    }

    const error = (await rejection(recordBounded(sink, EVENT, 20))) as CacheException

    expect(JSON.stringify(error.details ?? {})).not.toContain('app:k')
  })

  it('handles a rejection that arrives after the timeout', async () => {
    let fail: (reason: Error) => void = () => undefined
    const sink: ICacheAdminAuditSink = {
      record: async (): Promise<void> =>
        await new Promise<void>((_resolve, reject) => {
          fail = reject
        })
    }
    const unhandled: unknown[] = []
    const listener = (reason: unknown): void => void unhandled.push(reason)
    process.on('unhandledRejection', listener)
    try {
      await rejection(recordBounded(sink, EVENT, 10))
      fail(new Error('late'))
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', listener)
    }

    expect(unhandled).toEqual([])
  })
})

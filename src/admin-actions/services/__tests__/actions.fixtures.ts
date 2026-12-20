/**
 * Fixtures for the removal specs: an in-memory store that scans and unlinks, a registry standing in
 * for `./admin`'s, and a builder for the service.
 *
 * Layer: admin-actions.
 */
import { setTimeout as sleep } from 'node:timers/promises'

import { resolveAdminOptions } from '@bymax-one/nest-cache/admin'
import type {
  AdminConnectionRegistry,
  CacheAdminAuditEvent,
  CacheScope,
  ICacheAdminAuditSink
} from '@bymax-one/nest-cache/admin'

import { resolveActionsOptions } from '../../config/resolve-actions-options'
import { CacheAdminActionsService } from '../cache-admin-actions.service'

import type { BymaxCacheAdminActionsModuleOptions } from '../../interfaces/actions-options.interface'

/** The longest delay a timer accepts, in milliseconds. */
const MAX_TIMER_MS = 2 ** 31 - 1

/** Turns a `MATCH` pattern into a test: `*` is any run, a backslash makes the next character literal. */
function globToRegExp(pattern: string): RegExp {
  let source = ''
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern.charAt(index)
    if (char === '\\') {
      index += 1
      source += (pattern.charAt(index) || '\\').replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    } else if (char === '*') {
      source += '[\\s\\S]*'
    } else {
      source += char.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    }
  }
  return new RegExp(`^${source}$`, 'u')
}

/** An in-memory store: `SCAN` pages `pageSize` keys at a time, `UNLINK` removes. */
export class FakeStore {
  readonly keys = new Set<string>()
  /** Every command sent, in order. */
  readonly commands: string[] = []
  /** One trace shared with the sink, so the order across both can be read. Set by `world`. */
  trace: string[] = []
  readonly isCluster: boolean | undefined
  private readonly order: string[]
  /** The pattern of each `SCAN`. */
  readonly patterns: string[] = []
  /** The cursor of each `SCAN`. */
  readonly cursors: string[] = []
  /** The keys of each `UNLINK`. */
  readonly unlinks: string[][] = []
  /** When set, `SCAN` returns every key whatever the pattern, as a server that ignored `MATCH`. */
  isIgnoringMatch = false

  constructor(
    keys: readonly string[] = [],
    private readonly pageSize = 2,
    isCluster?: boolean
  ) {
    keys.forEach((key) => this.keys.add(key))
    this.order = [...keys].sort()
    this.isCluster = isCluster
  }

  async scan(
    cursor: string,
    _match: 'MATCH',
    pattern: string,
    ..._rest: (string | number)[]
  ): Promise<[string, string[]]> {
    this.commands.push('SCAN')
    this.trace.push('SCAN')
    this.patterns.push(pattern)
    this.cursors.push(cursor)
    const matcher = this.isIgnoringMatch ? /^/u : globToRegExp(pattern)
    // The cursor indexes a frozen order, as a real one stays valid while keys are removed.
    const start = Number(cursor)
    const slice = this.order.slice(start, start + this.pageSize)
    const page = slice.filter((key) => this.keys.has(key) && matcher.test(key))
    const next = start + this.pageSize
    return [next >= this.order.length ? '0' : String(next), page]
  }

  async unlink(...keys: string[]): Promise<number> {
    this.commands.push('UNLINK')
    this.unlinks.push(keys)
    this.trace.push('UNLINK')
    return keys.filter((key) => this.keys.delete(key)).length
  }
}

/** A sink that records what it is given, or fails the way a test says. */
export class FakeSink implements ICacheAdminAuditSink {
  readonly events: CacheAdminAuditEvent[] = []
  /** One trace shared with the store, so the order across both can be read. Set by `world`. */
  trace: string[] = []
  /** Throws on the call with this index (0-based), or on every call when `true`. */
  failOn: number | true | undefined
  /** Never answers on every call, when set. */
  hangs = false

  record(event: CacheAdminAuditEvent): void | Promise<void> {
    const index = this.events.length
    this.events.push(event)
    this.trace.push(`audit:${'phase' in event ? event.phase : event.action}`)
    if (this.hangs) {
      // A promise that outlives every test deadline and holds no handle open: the sink that does
      // not answer, built without `new Promise`, which the promise-statics scan forbids.
      return sleep(MAX_TIMER_MS, undefined, { ref: false })
    }
    if (this.failOn === true || this.failOn === index) {
      throw new Error('sink down: 10.0.0.5:6379')
    }
    return undefined
  }
}

/** The scopes: a writable one, a protected one nested inside it, and an unrelated writable one. */
export const SCOPES: readonly CacheScope[] = [
  { id: 'app', label: 'App', pattern: 'app:*', isReadable: true, isWritable: true, origin: 'o' },
  {
    id: 'app-secrets',
    label: 'Secrets',
    pattern: 'app:secret:*',
    isReadable: false,
    origin: 'o'
  },
  {
    id: 'other',
    label: 'Other',
    pattern: 'other:*',
    isReadable: true,
    isWritable: true,
    origin: 'o'
  },
  {
    id: 'exact',
    label: 'Exact',
    pattern: 'flag:on',
    isReadable: true,
    isWritable: true,
    origin: 'o'
  }
]

/** The pieces of a built service. */
export interface World {
  service: CacheAdminActionsService
  store: FakeStore
  sink: FakeSink
  /** Every store command and sink event, in the order they happened. */
  trace: readonly string[]
}

/**
 * Builds the service over one store, with every scope on the cache module's own connection unless
 * `apart` gives a scope a store of its own.
 */
export function world(
  keys: readonly string[],
  actions: Partial<BymaxCacheAdminActionsModuleOptions> = {},
  scopes: readonly CacheScope[] = SCOPES,
  store = new FakeStore(keys),
  apart: ReadonlyMap<string, FakeStore> = new Map()
): World {
  const sink = new FakeSink()
  const trace: string[] = []
  store.trace = trace
  sink.trace = trace
  const admin = resolveAdminOptions({ scopes, auditTimeoutMs: 50 })
  const sourceOf = (scope: CacheScope): { getClient: () => FakeStore } => {
    const own = apart.get(scope.id) ?? store
    return { getClient: (): FakeStore => own }
  }
  const connections = Object.assign(Object.create(null) as AdminConnectionRegistry, {
    connectionOf: (scope: CacheScope): { id: string; source: { getClient: () => FakeStore } } => ({
      id: 'default',
      source: sourceOf(scope)
    })
  })
  const options = resolveActionsOptions({ audit: sink, ...actions })
  return { service: new CacheAdminActionsService(admin, options, connections), store, sink, trace }
}

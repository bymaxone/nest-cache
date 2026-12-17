/**
 * Reports whether the cache is answering, what it is doing, and how it is wired.
 *
 * Layer: admin. Three read-only questions an operator asks during an incident,
 * answered without touching a single key.
 */
import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  BYMAX_CACHE_OPTIONS,
  BYMAX_CACHE_SERIALIZER,
  CACHE_ERROR_CODES,
  CacheException,
  CacheService,
  DEFAULT_REDIS_PORT,
  guardClient,
  settleWithin,
  pinned
} from '@bymax-one/nest-cache'
import type { ISerializer, ResolvedOptions } from '@bymax-one/nest-cache'

import { BYMAX_CACHE_ADMIN_OPTIONS } from '../bymax-cache-admin.constants'
import type { ResolvedAdminOptions } from '../config/resolved-admin-options'
import type { IRedisReader } from '../interfaces/redis-reader.interface'
import type { CacheConfig, CacheHealth, CacheMode, CacheProbe } from '../types/cache-health.types'
import type { RedisStats } from '../types/redis-stats.types'
import { readRedisStats } from '../utils/parse-info'
import {
  AdminConnectionRegistry,
  DEFAULT_CONNECTION_ID,
  isClusterClient
} from './admin-connection-registry'

/**
 * The cache capabilities this service reads through.
 *
 * A `Pick` of the real facade rather than the class itself: Nest still injects
 * the concrete `CacheService`, while a test supplies a plain object with two
 * methods and no cast. A cast would be a blocking finding under this
 * repository's suppression policy, so the narrow type is not a convenience.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export type ICacheProbe = Pick<CacheService, 'ping' | 'info'>

/** The reply a healthy Redis sends to `PING`. */
const PONG = 'PONG'

/** The one mode in which the library refuses `SCAN`. */
const SCAN_UNSUPPORTED_MODE: CacheMode = 'cluster'

/** The URL scheme that means the transport is encrypted. */
const TLS_PROTOCOL = 'rediss:'

/** Resolves when the probe's deadline passes, distinguishable from any reply. */
const PROBE_TIMEOUT = Symbol('probe-timeout')

/**
 * Waits for a probe, at most `timeoutMs`.
 *
 * Resolves to {@link PROBE_TIMEOUT} rather than rejecting, so a deadline is not
 * signalled through the same channel as a connection failure: the two produce
 * different `reason`s and must not be recovered by inspecting an error. The wait
 * goes through the library's guarded settlement, never `Promise.race`, so a
 * replaced built-in cannot turn a failed or late probe into a reply.
 *
 * @param work - The in-flight probe.
 * @param timeoutMs - How long to wait.
 * @returns The probe's value, or the timeout marker.
 * @throws The probe's own rejection, or the refusal of the promise guard.
 */
async function raceDeadline<T>(
  work: Promise<T>,
  timeoutMs: number
): Promise<T | typeof PROBE_TIMEOUT> {
  const settlement = await pinned(settleWithin(work, timeoutMs))
  if (settlement.kind === 'error') throw settlement.error
  // `settleWithin` asserts the intrinsics last, and only microtasks run between that check and this return.
  return settlement.kind === 'timeout' ? PROBE_TIMEOUT : (settlement.value as T)
}

/**
 * Reads a driver's syscall code from a thrown value.
 *
 * Only the code, never the message: an error message is free-form and may carry
 * connection detail the library is careful never to echo (CLAUDE.md §4), while a
 * syscall code is a bounded token an operator acts on.
 *
 * @param error - Whatever was thrown.
 * @returns The code, or `null` when the thrown value carries none.
 */
function readErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) {
    return null
  }
  const code: unknown = Reflect.get(error, 'code')
  return typeof code === 'string' ? code : null
}

/** The database Redis selects when nothing names one. */
const DEFAULT_DATABASE = 0

/**
 * Reads the database a URL selects, the way the connection builder does: a numeric first path
 * segment wins over `connection.db`, anything else leaves `connection.db` or the default.
 *
 * @param pathname - The URL's path, `''` or starting with `/`.
 * @param fallback - `connection.db`, used when the path names none.
 * @returns The database index.
 */
function readUrlDatabase(pathname: string, fallback: number | undefined): number {
  const segment = pathname.slice(1)
  return /^\d+$/.test(segment) ? Number.parseInt(segment, 10) : (fallback ?? DEFAULT_DATABASE)
}

/**
 * Reads a connection's endpoint without letting its credentials reach a caller.
 *
 * A URL that will not parse yields nulls rather than throwing: a config route
 * that refuses because one field is malformed denies an operator the screen they
 * opened precisely to find out that the field is malformed.
 *
 * @param options - The resolved module options.
 * @returns Host, port and whether the transport is encrypted.
 */
function describeEndpoint(options: ResolvedOptions): CacheConfig['connection'] {
  const withheld = { host: null, port: null, isTls: false, db: null }
  // Cluster has a single database, so none is named; sentinel has no single endpoint but does select one.
  if (options.mode === 'cluster') {
    return withheld
  }
  const connection = options.connection
  if (options.mode !== 'standalone') {
    return { ...withheld, db: connection?.db ?? DEFAULT_DATABASE }
  }
  if (!connection) {
    return withheld
  }
  if (connection.url !== undefined) {
    try {
      // Read the URL directly rather than through `parseRedisUrl`, which decodes
      // the password into a local as part of building connect options. Nothing
      // in this module should ever hold the credential, not even briefly — the
      // three fields below are the whole of what an operator surface needs.
      const parsed = new URL(connection.url)
      return {
        // No empty-host branch: a `redis:`/`rediss:` URL without a host is a
        // parse error (measured — `new URL('redis://:6379')` throws), so it is
        // caught below rather than reaching here as a blank hostname.
        host: parsed.hostname,
        // A URL that names no port still connects, on the default — reporting
        // null here would hide the endpoint rather than describe it.
        port: parsed.port === '' ? DEFAULT_REDIS_PORT : Number.parseInt(parsed.port, 10),
        isTls: parsed.protocol === TLS_PROTOCOL,
        db: readUrlDatabase(parsed.pathname, connection.db)
      }
    } catch {
      return withheld
    }
  }
  return {
    host: connection.host ?? null,
    port: connection.port ?? null,
    isTls: connection.tls !== undefined,
    db: connection.db ?? DEFAULT_DATABASE
  }
}

/**
 * Reads the endpoint, withholding it when a getter or a proxy of the host's throws while the
 * connection block is read: the status screen still answers, with no endpoint named.
 *
 * @param options - The resolved module options.
 * @returns Host, port and whether the transport is encrypted.
 */
function readEndpoint(options: ResolvedOptions): CacheConfig['connection'] {
  try {
    return describeEndpoint(options)
  } catch {
    return { host: null, port: null, isTls: false, db: null }
  }
}

/**
 * Reads the names of the registered scripts, none when a getter or a proxy of the host's throws while
 * its definitions are read: the status screen still answers.
 *
 * @param options - The resolved module options.
 * @returns The script names.
 */
function readScriptNames(options: ResolvedOptions): string[] {
  try {
    return (options.scripts ?? []).map((script) => script.name)
  } catch {
    return []
  }
}

/** Reports whether the cache is answering, what it is doing, and how it is wired. */
@Injectable()
export class CacheStatusService {
  /**
   * @param cache - The cache facade this service probes through.
   * @param options - The resolved cache module options.
   * @param adminOptions - The resolved administration options.
   * @param serializer - The wired serializer, named on the config payload.
   * @param connections - Resolves a labelled connection. Absent only when built by hand, where
   *   every label is unknown.
   */
  constructor(
    @Inject(CacheService) private readonly cache: ICacheProbe,
    @Inject(BYMAX_CACHE_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(BYMAX_CACHE_ADMIN_OPTIONS) private readonly adminOptions: ResolvedAdminOptions,
    @Inject(BYMAX_CACHE_SERIALIZER) private readonly serializer: ISerializer,
    @Optional()
    @Inject(AdminConnectionRegistry)
    private readonly connections?: AdminConnectionRegistry
  ) {}

  /**
   * Pings Redis and reports the result in three states.
   *
   * @param connectionLabel - A `connectionLabel` a scope declared, to probe that connection instead
   *   of the cache module's own. `mode` stays the cache module's.
   * @returns The probe outcome, plus the mode facts that hold whether or not it
   *   answered.
   * @throws {CacheException} `SCOPE_NOT_FOUND` for a label no scope declared, before any command.
   */
  async health(connectionLabel?: string): Promise<CacheHealth> {
    const target = this.targetOf(connectionLabel)
    return {
      ...(await pinned(this.probe(target.probe))),
      mode: this.options.mode,
      isScanSupported: target.isScanSupported(),
      degradedAboveMs: this.adminOptions.degradedAboveMs
    }
  }

  /**
   * Reads Redis `INFO` into a typed reading.
   *
   * @param connectionLabel - A `connectionLabel` a scope declared, or `undefined` for the cache
   *   module's own connection.
   * @returns The parsed statistics, stamped with the reading host's clock.
   * @throws {CacheException} `SCOPE_NOT_FOUND` for a label no scope declared, before any command.
   */
  async stats(connectionLabel?: string): Promise<RedisStats> {
    return readRedisStats(await pinned(this.targetOf(connectionLabel).probe.info()), new Date())
  }

  /**
   * Reports how this deployment is wired, with every credential withheld.
   *
   * @param connectionLabel - A `connectionLabel` a scope declared. The endpoint of a dedicated
   *   connection is the host's own and is not known here, so it is reported withheld.
   * @returns The resolved configuration, safe to serve to an operator surface.
   * @throws {CacheException} `SCOPE_NOT_FOUND` for a label no scope declared.
   */
  config(connectionLabel?: string): CacheConfig {
    const target = this.targetOf(connectionLabel)
    return {
      mode: this.options.mode,
      namespace: this.options.namespace,
      keySeparator: this.options.keySeparator,
      keyEscaping: this.options.keyEscaping,
      shutdownTimeoutMs: this.options.shutdownTimeoutMs,
      isFlushAllowedInProduction: this.options.allowFlushInProduction,
      serializer: this.serializer.constructor.name,
      // Names only. A Lua body is deployment logic and has no business on an
      // operator-facing payload.
      scripts: readScriptNames(this.options),
      connection: target.isDefault
        ? readEndpoint(this.options)
        : { host: null, port: null, isTls: false, db: null },
      admin: {
        scanLimit: this.adminOptions.scanLimit,
        scanRoundsLimit: this.adminOptions.scanRoundsLimit,
        commandBatchLimit: this.adminOptions.commandBatchLimit,
        revealLimit: this.adminOptions.revealLimit,
        revealStringLimit: this.adminOptions.revealStringLimit,
        degradedAboveMs: this.adminOptions.degradedAboveMs,
        probeTimeoutMs: this.adminOptions.probeTimeoutMs,
        isRevealAudited: this.adminOptions.audit !== undefined
      }
    }
  }

  /**
   * Chooses the connection a call reads: the cache module's own, or the one a scope labelled.
   *
   * Nothing is sent here, so an unknown label is refused before any command. The client of a
   * labelled connection is asked for lazily, inside the probe, so a connection that cannot hand one
   * out reads as `down` rather than failing the call.
   *
   * @param label - A `connectionLabel`, or `undefined` for the cache module's own connection.
   * @returns The probe, whether it is the default connection, and whether it can be scanned.
   * @throws {CacheException} `SCOPE_NOT_FOUND` for a label no scope declared.
   */
  private targetOf(label: string | undefined): {
    probe: ICacheProbe
    isDefault: boolean
    isScanSupported: () => boolean
  } {
    const defaultTarget = {
      probe: this.cache,
      isDefault: true,
      isScanSupported: (): boolean => this.options.mode !== SCAN_UNSUPPORTED_MODE
    }
    if (label === undefined) {
      return defaultTarget
    }
    if (this.connections === undefined) {
      throw new CacheException(CACHE_ERROR_CODES.SCOPE_NOT_FOUND, { reason: 'unknown_connection' })
    }
    const { id, source } = this.connections.connectionByLabel(label)
    if (id === DEFAULT_CONNECTION_ID) {
      return defaultTarget
    }
    const client = (): IRedisReader => guardClient(source.getClient())
    return {
      probe: {
        ping: async () => await pinned(client().ping()),
        // No section argument: the status service only ever reads the whole `INFO`, and an
        // undefined argument would be sent to the server as the text "undefined".
        info: async () => await pinned(client().info())
      },
      isDefault: false,
      isScanSupported: (): boolean => {
        try {
          return !isClusterClient(client())
        } catch {
          return false
        }
      }
    }
  }

  /**
   * Measures one `PING`.
   *
   * `latencyMs` is produced on exactly one path — a reply that arrived. Every
   * other outcome returns the `down` branch, which has no latency field to fill
   * in, so a confident status without a measurement cannot be constructed here.
   *
   * @returns The probe outcome.
   */
  private async probe(target: ICacheProbe): Promise<CacheProbe> {
    const started = performance.now()
    let reply: string | typeof PROBE_TIMEOUT
    try {
      reply = await pinned(raceDeadline(target.ping(), this.adminOptions.probeTimeoutMs))
    } catch (error) {
      return { status: 'down', reason: 'error', code: readErrorCode(error) }
    }
    if (reply === PROBE_TIMEOUT) {
      return { status: 'down', reason: 'timeout', code: null }
    }
    if (reply !== PONG) {
      // Answering, but not as this cache. A fast wrong answer is not health.
      return { status: 'down', reason: 'error', code: null }
    }
    const latencyMs = Math.round(performance.now() - started)
    return latencyMs > this.adminOptions.degradedAboveMs
      ? { status: 'degraded', latencyMs }
      : { status: 'up', latencyMs }
  }
}

/**
 * Singleton Redis connection lifecycle manager.
 *
 * Layer: server. Owns the underlying ioredis client(s): builds `RedisOptions`
 * from the resolved module options (URL parse + defaults), opens the main client
 * on `OnModuleInit`, hands out lazy subscriber clients, forwards lifecycle events
 * to the optional `ICacheEvents.onEvent` callback (swallowing consumer errors),
 * and quits gracefully on `OnApplicationShutdown` with a `disconnect()` fallback.
 *
 * @see `docs/technical_specification.md` §11 — Connection Strategy
 */
import type { ConnectionOptions as TlsConnectionOptions } from 'node:tls'

import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common'
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common'
import { Cluster, Redis } from 'ioredis'
import type { ClusterOptions, RedisOptions } from 'ioredis'

import type { CacheEventName } from '../../shared/types/cache-event.types'
import { BYMAX_CACHE_EVENTS, BYMAX_CACHE_OPTIONS } from '../bymax-cache.constants'
import { readingOptions } from '../config/default-options'
import { isUnset } from '../config/is-unset'
import { shallowBare } from '../config/read-key'
import type { ResolvedOptions } from '../config/resolved-options'
import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DEFAULT_KEEP_ALIVE_MS,
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_MAX_RETRIES_PER_REQUEST,
  DEFAULT_RETRY_BASE_MS,
  DEFAULT_RETRY_MAX_MS,
  DISCONNECT_TIMEOUT_MS
} from '../constants/default-timeouts'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import type { ICacheEvents } from '../interfaces/cache-events.interface'
import { fireEvent } from '../utils/call-hook'
import { closeClient, raisedByClose } from '../utils/close-client'
import { parseRedisUrl } from '../utils/parse-redis-url'
import { redactDriverError } from '../utils/redact-driver-error'
import { releaseClient } from '../utils/release-client'
import { assertPromiseIntrinsics, IntrinsicPromise, ignoreRejection, pinned } from '../utils/settle'
import { copyClusterOptions } from './copy-cluster-options'
import { assertDriverUnshadowed, withOwnKeys } from './driver-option-names'
import {
  bindSentinelEmitter,
  GuardedConnector,
  GuardedSentinelConnector
} from './guarded-connector'
import { sealDelayQueue } from './sealed-delay-queue'

/** The two client flavors this manager can produce. */
type AnyRedis = Redis | Cluster

/**
 * The exact options shape ioredis 6's `Redis` constructor accepts.
 *
 * `RedisOptions` declares `replyMapping?: ReplyMappingMode | undefined`, but the
 * constructor overloads intersect it with `{ replyMapping?: ReplyMappingMode }`
 * (no `undefined`) to infer the reply-mapping generic. Under
 * `exactOptionalPropertyTypes` a plain `RedisOptions` value is therefore not
 * assignable to the constructor, so the options object built here is narrowed to
 * this shape before it is handed over. `NonNullable` reconstructs the
 * constructor's requirement from the exported type alone, without reaching for
 * an unexported internal one.
 */
type OwnedRedisOptions = Omit<RedisOptions, 'replyMapping'> & {
  replyMapping?: NonNullable<RedisOptions['replyMapping']>
}

/**
 * The `ClusterOptions` shape ioredis 6's `Cluster` constructor accepts. The
 * constructor narrows the nested `redisOptions.replyMapping` the same way the
 * `Redis` constructor narrows its top-level one, so `ClusterOptions` — whose
 * `redisOptions` carries the `| undefined` of {@link OwnedRedisOptions}'s source
 * — is likewise unassignable under `exactOptionalPropertyTypes`. The runtime
 * object is untouched; only the declared type of `redisOptions` is narrowed.
 */
type OwnedClusterOptions = Omit<ClusterOptions, 'redisOptions'> & {
  redisOptions?: OwnedRedisOptions
}

/**
 * The data nodes' `tls` as `sentinelTLS` takes it. `tls` also accepts a profile name where `sentinelTLS`
 * takes an object only, so a name travels as `{ profile }`, which the driver resolves the same way.
 *
 * @param tls - The resolved `tls` of the data nodes.
 * @returns An object for a profile name, otherwise the value as given.
 */
function sentinelTlsOf(
  tls: NonNullable<RedisOptions['tls']>
): NonNullable<RedisOptions['sentinelTLS']> {
  if (typeof tls !== 'string') {
    return tls
  }
  // The annotation keeps this checking under 6.0.x, whose `tls` has no string form.
  const named: TlsConnectionOptions & { profile: string } = { profile: tls }
  return named
}

/**
 * Builds a cluster client so that an option the driver refuses ends as `INVALID_OPTIONS`. ioredis throws
 * an error of its own for one it cannot use, and the message of `scaleReads` prints the value the host
 * gave. The values the host wrote are read and copied before this call, so a getter or a proxy of the
 * host's that holds them is not read inside the driver's constructor; a function the host gave (a
 * `dnsLookup`, a retry strategy) is still called by the driver, and a list kept as an entry is not
 * copied. Whatever the constructor throws is dropped without being inspected, with no `cause` (the
 * exception the library makes for an error that echoes the host's value): only the library's code and
 * a fixed reason remain.
 *
 * @typeParam T - The client built.
 * @param build - The construction.
 * @returns What the construction returns.
 * @throws {CacheException} `INVALID_OPTIONS` when the construction throws.
 */
function refusingDriverOptions<T>(build: () => T): T {
  try {
    return build()
  } catch {
    throw new CacheException(CACHE_ERROR_CODES.INVALID_OPTIONS, {
      reason: 'the driver refused an option of the cluster'
    })
  }
}

/**
 * The two halves of a close handed to a manager, so that two clients close within one
 * `shutdownTimeoutMs`. Nest 12 awaits the shutdown hooks one dependency level at a time, so a
 * provider that depends on the manager and awaited its own close would delay the main client's by
 * as long. {@link openHandover} is called when the application begins to shut down; a close given to
 * {@link handOverClose} afterwards is awaited by the manager's shutdown hook together with its own.
 * Neither is part of the package's API.
 */
export let openHandover: (manager: ConnectionManager) => void

/**
 * @returns `false` when the manager cannot take the close (no shutdown announced, its hook already
 *   begun, or one already held): the caller then awaits it.
 */
export let handOverClose: (manager: ConnectionManager, closing: Promise<void>) => boolean

/** The roles a managed client can play, surfaced in event payloads. */
type ClientRole = 'main' | 'subscriber'

@Injectable()
export class ConnectionManager implements OnModuleInit, OnApplicationShutdown {
  /**
   * The live Redis client.
   *
   * An ECMAScript private field rather than a TypeScript `private` one, which is
   * erased at runtime: an ioredis instance carries `options.password` as a plain
   * field, so leaving it enumerable puts the credentials one `JSON.stringify`
   * away from any service that holds this manager.
   */
  #client: AnyRedis | null = null

  /**
   * Set once shutdown begins. A client opened after the shutdown hook ran would be one nothing
   * closes: it keeps reconnecting and keeps the process alive.
   */
  #shutDown = false

  /** Whether the application is shutting down and the shutdown hook, which awaits a handed close, is to run. */
  #takesClose = false

  /** The close of a client another provider owns, which the shutdown hook awaits with its own. */
  #handedClose: Promise<void> | null = null

  static {
    openHandover = (manager): void => {
      // The token may hold an application's substitute, which has no such field to write.
      if (#takesClose in manager) manager.#takesClose = true
    }
    handOverClose = (manager, closing): boolean => {
      if (!(#takesClose in manager) || !manager.#takesClose) return false
      manager.#takesClose = false
      ignoreRejection(closing)
      manager.#handedClose = closing
      return true
    }
  }

  /**
   * The error the boot wait failed with. That failure disconnected the client on purpose, and a
   * client opened later would be one nothing waited for: it would reconnect behind a boot that
   * reported the connection as failed, so every later attempt to open one is refused, with this
   * error as the cause.
   */
  #bootError: unknown = null

  /** The driver options built from the connection config; they carry the password. */
  readonly #redisOptionsResolved: RedisOptions & { connectTimeout: number }

  /** How long the boot waits for the client to be ready, in milliseconds. */
  readonly #connectDeadline: number

  /** Default backoff: grow 50 ms per attempt, capped at 2 s. */
  private readonly defaultRetryStrategy = (times: number): number =>
    Math.min(times * DEFAULT_RETRY_BASE_MS, DEFAULT_RETRY_MAX_MS)

  /** Default reconnect policy: reconnect only on a `READONLY` replica failover. */
  private readonly defaultReconnectOnError = (err: Error): boolean =>
    err.message.includes('READONLY')

  /**
   * @param options - Resolved module options (frozen).
   * @param events - Optional consumer event callbacks; `@Optional()` so the
   *   module can provide `null` when the consumer omits `events`.
   */
  constructor(
    @Inject(BYMAX_CACHE_OPTIONS) private readonly options: ResolvedOptions,
    @Optional() @Inject(BYMAX_CACHE_EVENTS) private readonly events?: ICacheEvents
  ) {
    assertDriverUnshadowed()
    this.#redisOptionsResolved = readingOptions(() => this.buildRedisOptions(options))
    // Read here, once, with the client options: a cluster takes its timers from
    // `cluster.options.redisOptions`, every other mode from `connection`.
    this.#connectDeadline = readingOptions(() =>
      options.mode === 'cluster'
        ? (options.cluster?.options?.redisOptions?.connectTimeout ?? DEFAULT_CONNECT_TIMEOUT_MS)
        : this.#redisOptionsResolved.connectTimeout
    )
  }

  /**
   * Opens the main client and waits for readiness unless `lazyConnect`.
   *
   * Adopts a client {@link getClient} already opened rather than replacing it:
   * NestJS orders `onModuleInit` by module depth, and `app.get()` works before
   * `app.init()`, so a consumer can reach the cache first. Overwriting here
   * would strand that socket with no reference left to close it — teardown
   * quits only the current client.
   */
  async onModuleInit(): Promise<void> {
    const client = this.ensureClient()
    const lazy = readingOptions(() =>
      this.options.mode === 'cluster'
        ? this.options.cluster?.options?.lazyConnect
        : this.options.connection?.lazyConnect
    )
    if (!lazy) {
      const ready = this.waitUntilReady(client)
      ignoreRejection(ready)
      // Immediately before the await whose outcome is the init's own.
      assertPromiseIntrinsics()
      await pinned(ready)
    }
  }

  /**
   * Returns the singleton main client, creating it on first access if the
   * module init has not run yet.
   *
   * @returns The shared main client.
   * @throws CacheException `CONNECTION_LOST` (`details.reason` `'shutdown'`) when called after
   *   shutdown has begun, instead of opening a client nothing would close;
   *   `CONNECTION_FAILED` (`details.reason` `'boot_failed'`, 503, the boot's error on `cause`) when
   *   the boot wait failed and closed the client.
   */
  getClient(): AnyRedis {
    return this.ensureClient()
  }

  /**
   * Creates a brand-new dedicated connection for subscriber mode (a subscriber
   * connection cannot run normal commands), inheriting the main options.
   *
   * Ownership of the returned client transfers to the caller: `onApplicationShutdown`
   * quits only the main client, so a subscriber client must be quit/disconnected
   * by its owner (the Pub/Sub service).
   *
   * The subscriber is a control-plane connection (only SUBSCRIBE / UNSUBSCRIBE),
   * so its offline queue is enabled — a subscribe issued before the socket is
   * ready buffers until connected instead of failing fast like the data-plane
   * main client (whose offline queue stays disabled to avoid silent buffering).
   * In cluster mode the override sets the cluster client's own offline queue.
   *
   * @returns A fresh client wired with `subscriber`-role event listeners.
   * @throws CacheException `CONNECTION_LOST` once shutdown has begun;
   *   `CONNECTION_FAILED` (`boot_failed`) after a failed boot wait.
   */
  createSubscriberClient(): AnyRedis {
    this.assertCanOpen()
    const client = this.createClient({ enableOfflineQueue: true })
    this.registerListeners(client, 'subscriber')
    return client
  }

  /**
   * Quits the main client gracefully, forcing `disconnect()` on timeout.
   *
   * Runs on `onApplicationShutdown`, after Nest has stopped the HTTP server: the destroy
   * hooks run first, while requests are still in flight, and a client closed there fails
   * every one of them. A close the Pub/Sub service hands over runs meanwhile, and the
   * hook ends when both have: it rejects when that one did.
   */
  async onApplicationShutdown(): Promise<void> {
    this.#shutDown = true
    this.#takesClose = false
    const client = this.#client
    try {
      if (client) {
        await pinned(
          closeClient(client, this.options.shutdownTimeoutMs, () =>
            // Graceful quit timed out or rejected: signal the forced teardown to the
            // observability sink before severing the socket. Reuses the 'error' event
            // (the CacheEventName union has no shutdown member) with a distinguishing
            // `reason: 'forced_disconnect'` and no `error` string, so consumers can tell
            // it apart from an ioredis socket error.
            this.emit('error', {
              role: 'main',
              reason: 'forced_disconnect',
              shutdownTimeoutMs: this.options.shutdownTimeoutMs
            })
          )
        )
      }
    } finally {
      this.#client = null
      await pinned(this.#handedClose)
    }
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  /**
   * Returns the main client, opening and wiring it on the first call. The only
   * place a live client is assigned, so no caller can replace one; teardown
   * only clears the field back to `null`.
   *
   * @returns The shared main client.
   */
  private ensureClient(): AnyRedis {
    if (!this.#client) {
      this.assertCanOpen()
      this.#client = this.createClient()
      this.registerListeners(this.#client, 'main')
    }
    return this.#client
  }

  /**
   * Refuses to open a client once shutdown has begun (see {@link ConnectionManager.#shutDown}) or
   * after the boot wait failed (see {@link ConnectionManager.#bootError}).
   */
  private assertCanOpen(): void {
    if (this.#shutDown) {
      throw new CacheException(CACHE_ERROR_CODES.CONNECTION_LOST, { reason: 'shutdown' })
    }
    if (this.#bootError) {
      // Fixed text only: `details` reaches the HTTP body and the boot's own message can name a host.
      throw new CacheException(
        CACHE_ERROR_CODES.CONNECTION_FAILED,
        { reason: 'boot_failed' },
        HttpStatus.SERVICE_UNAVAILABLE,
        this.#bootError
      )
    }
  }

  /**
   * Instantiates the client matching the configured mode.
   *
   * @param overrides - Extra `RedisOptions` merged over the resolved defaults
   *   (used to enable the subscriber's offline queue). In cluster mode only its
   *   `enableOfflineQueue` applies, at the cluster level.
   */
  private createClient(overrides?: Partial<RedisOptions>): AnyRedis {
    // Again here: a name can be planted between the construction of the manager and the build of a client.
    assertDriverUnshadowed()
    if (this.options.mode === 'sentinel') {
      const sentinel = this.options.sentinel
      if (!sentinel) {
        throw new CacheException(CACHE_ERROR_CODES.SENTINEL_MISCONFIGURED, { mode: 'sentinel' })
      }
      return this.createSentinelClient(sentinel, overrides)
    }
    if (this.options.mode === 'cluster') {
      const cluster = this.options.cluster
      if (!cluster) {
        throw new CacheException(CACHE_ERROR_CODES.CLUSTER_MISCONFIGURED, { mode: 'cluster' })
      }
      // Copied by property access from a typed key list, unset keys dropped: the spreads below can then
      // neither lose a value a class instance keeps behind a getter nor let an explicit `undefined`
      // replace a default with "no bound".
      const supplied = readingOptions(() => copyClusterOptions(cluster.options))
      const nodes = readingOptions(() => cluster.nodes)
      const driverOptions: ClusterOptions = {
        // Fail-fast defaults, as the other modes get: without them a cluster that goes
        // down after boot queues every command for as long as it stays down.
        enableOfflineQueue: false,
        ...supplied,
        ...(overrides?.enableOfflineQueue !== undefined && {
          enableOfflineQueue: overrides.enableOfflineQueue
        }),
        redisOptions: withOwnKeys({
          Connector: GuardedConnector as RedisOptions['Connector'],
          connectTimeout: DEFAULT_CONNECT_TIMEOUT_MS,
          commandTimeout: DEFAULT_COMMAND_TIMEOUT_MS,
          maxRetriesPerRequest: DEFAULT_MAX_RETRIES_PER_REQUEST,
          disconnectTimeout: DISCONNECT_TIMEOUT_MS,
          ...supplied.redisOptions
        })
      }
      // The casts sit on the results, not on the literals: the instrumenter skips what is under `as`.
      return refusingDriverOptions(() =>
        sealDelayQueue(new Cluster(nodes, withOwnKeys(driverOptions) as OwnedClusterOptions))
      )
    }
    const options: RedisOptions = {
      Connector: GuardedConnector as RedisOptions['Connector'],
      ...this.#redisOptionsResolved,
      ...overrides
    }
    return new Redis(withOwnKeys(options) as OwnedRedisOptions)
  }

  /**
   * Builds a sentinel-mode client on the connector of the library, which runs the guard in every connect,
   * the first one included (ioredis starts it inside its constructor), and on its probe clients too.
   *
   * @param sentinel - The resolved sentinel block.
   * @param overrides - Extra `RedisOptions` merged over the resolved defaults.
   * @returns The client.
   */
  private createSentinelClient(
    sentinel: NonNullable<ResolvedOptions['sentinel']>,
    overrides?: Partial<RedisOptions>
  ): Redis {
    const options: RedisOptions = {
      Connector: GuardedSentinelConnector as RedisOptions['Connector'],
      ...readingOptions(() => this.sentinelOptions(sentinel, overrides))
    }
    return bindSentinelEmitter(new Redis(withOwnKeys(options) as OwnedRedisOptions))
  }

  /**
   * Builds the options of a sentinel-mode client.
   *
   * @param sentinel - The resolved sentinel block.
   * @param overrides - Extra `RedisOptions` merged over the resolved defaults.
   * @returns The options handed to `ioredis`.
   */
  private sentinelOptions(
    sentinel: NonNullable<ResolvedOptions['sentinel']>,
    overrides?: Partial<RedisOptions>
  ): OwnedRedisOptions {
    const options: RedisOptions = {
      ...this.#redisOptionsResolved,
      ...overrides,
      sentinels: sentinel.sentinels,
      name: sentinel.name,
      ...(!isUnset(sentinel.sentinelPassword) && {
        sentinelPassword: sentinel.sentinelPassword
      }),
      ...(!isUnset(sentinel.password) && { password: sentinel.password }),
      // Normalize 'replica' → 'slave' — ioredis only accepts 'slave' at the
      // wire level; our public interface accepts 'replica' per Redis 7 naming.
      ...(!isUnset(sentinel.role) && {
        role: sentinel.role === 'replica' ? 'slave' : sentinel.role
      }),
      ...(!isUnset(sentinel.natMap) && { natMap: sentinel.natMap }),
      // TLS configured for the data nodes (`connection.tls` or a `rediss://` url) covers the sentinels
      // too: without these two options ioredis talks to them in cleartext, `sentinelPassword` and
      // discovery included.
      ...(this.#redisOptionsResolved.tls !== undefined && {
        enableTLSForSentinelMode: true,
        sentinelTLS: sentinelTlsOf(this.#redisOptionsResolved.tls)
      })
    }
    // The cast sits on the result, not on the literal above: the instrumenter skips what is under `as`.
    return shallowBare(options) as OwnedRedisOptions
  }

  /** Merges connection options with defaults; URL fields take precedence. */
  private buildRedisOptions(opts: ResolvedOptions): RedisOptions & { connectTimeout: number } {
    const c: NonNullable<ResolvedOptions['connection']> =
      opts.connection ?? shallowBare<NonNullable<ResolvedOptions['connection']>>({})
    const fromUrl = c.url ? parseRedisUrl(c.url) : {}
    return shallowBare({
      lazyConnect: c.lazyConnect ?? false,
      commandTimeout: c.commandTimeout ?? DEFAULT_COMMAND_TIMEOUT_MS,
      maxRetriesPerRequest: c.maxRetriesPerRequest ?? DEFAULT_MAX_RETRIES_PER_REQUEST,
      disconnectTimeout: DISCONNECT_TIMEOUT_MS,
      enableReadyCheck: c.enableReadyCheck ?? true,
      enableOfflineQueue: c.enableOfflineQueue ?? false,
      retryStrategy: c.retryStrategy ?? this.defaultRetryStrategy,
      reconnectOnError: c.reconnectOnError ?? this.defaultReconnectOnError,
      keepAlive: c.keepAlive ?? DEFAULT_KEEP_ALIVE_MS,
      noDelay: c.noDelay ?? true,
      family: c.family ?? 4,
      ...(!isUnset(c.host) && { host: c.host }),
      ...(!isUnset(c.port) && { port: c.port }),
      ...(!isUnset(c.password) && { password: c.password }),
      ...(!isUnset(c.db) && { db: c.db }),
      ...(!isUnset(c.username) && { username: c.username }),
      ...(!isUnset(c.tls) && { tls: c.tls }),
      ...(!isUnset(c.maintNotifications) && { maintNotifications: c.maintNotifications }),
      ...(!isUnset(c.maintRelaxedCommandTimeout) && {
        maintRelaxedCommandTimeout: c.maintRelaxedCommandTimeout
      }),
      ...(!isUnset(c.maintRelaxedSocketTimeout) && {
        maintRelaxedSocketTimeout: c.maintRelaxedSocketTimeout
      }),
      ...fromUrl,
      // After the URL, which names no timer, so the type says what is true: a number, always.
      connectTimeout: c.connectTimeout ?? DEFAULT_CONNECT_TIMEOUT_MS
    })
  }

  /** Forwards a lifecycle event to `events.onEvent`, swallowing consumer throws. */
  private emit(event: CacheEventName, data: Record<string, unknown>): void {
    fireEvent(this.events, event, data)
  }

  /** Wires lifecycle listeners that forward to `events.onEvent`, swallowing throws. */
  private registerListeners(client: AnyRedis, role: ClientRole): void {
    client.on('connect', () => this.emit('connect', { role }))
    client.on('ready', () => this.emit('ready', { role }))
    // Registered before every other listener, so no hook, logger or `cause` sees the arguments.
    client.on('error', (err: Error) => {
      redactDriverError(err)
      // Raised by the close itself: not an error to report.
      if (raisedByClose(client, err)) return
      this.emit('error', { role, error: err.message, err })
    })
    client.on('close', () => this.emit('close', { role }))
    client.on('reconnecting', (delay: number) => this.emit('reconnecting', { role, delay }))
    client.on('end', () => this.emit('end', { role }))
  }

  /**
   * Resolves once the client is ready.
   *
   * Rejects with `CONNECTION_FAILED` on a connection error, when the client ends (no more
   * reconnection), or when it is not ready within `connectTimeout`, and disconnects the client so a
   * failed boot leaves nothing reconnecting. An error the close itself raises, in a shutdown during
   * boot, counts as the connection ending.
   */
  private async waitUntilReady(client: AnyRedis): Promise<void> {
    if (client.status === 'ready') {
      return
    }
    const deadline = this.#connectDeadline
    try {
      const ready = new IntrinsicPromise<void>((resolve, reject) => {
        const settle = (outcome: () => void): void => {
          clearTimeout(timer)
          client.off('ready', onReady)
          client.off('error', onError)
          client.off('end', onEnd)
          outcome()
        }
        // `details` is serialised into the HTTP body and the driver's message can name a host and a
        // port, so it holds fixed text and the driver's error stays on `cause`.
        const refuse = (error: string, cause?: unknown): void =>
          settle(() =>
            reject(
              new CacheException(
                CACHE_ERROR_CODES.CONNECTION_FAILED,
                { error },
                HttpStatus.SERVICE_UNAVAILABLE,
                cause
              )
            )
          )
        const onReady = (): void => settle(resolve)
        const onEnd = (): void => refuse('connection ended before ready')
        const onError = (err: Error): void =>
          raisedByClose(client, err) ? onEnd() : refuse('connection error before ready', err)
        const timer = setTimeout(() => refuse('not ready within connectTimeout'), deadline)
        client.once('ready', onReady)
        client.once('error', onError)
        client.once('end', onEnd)
      })
      // Handled before the check, so a refusal cannot leave a later rejection of `ready` unhandled.
      ignoreRejection(ready)
      // Immediately before the await the verdict is read from.
      assertPromiseIntrinsics()
      await pinned(ready)
    } catch (error) {
      // A failed boot must not leave a client that keeps reconnecting, nor one the shutdown that
      // follows would try to quit.
      releaseClient(client)
      this.#client = null
      this.#bootError = error
      throw error
    }
  }
}

<p align="center">
  <img src="https://img.shields.io/badge/%40bymax--one-nest--cache-000000?style=for-the-badge&logo=nestjs&logoColor=E0234E" alt="@bymax-one/nest-cache" />
</p>

<h1 align="center">@bymax-one/nest-cache</h1>

<p align="center">
  <strong>Typed Redis cache for NestJS</strong><br />
  <sub>ioredis 6 · Namespacing · Pub/Sub · Lua Scripts · Multi-Tenant · Zero Runtime Dependencies</sub>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bymax-one/nest-cache"><img src="https://img.shields.io/npm/v/@bymax-one/nest-cache?style=flat-square&colorA=000000&colorB=000000" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@bymax-one/nest-cache"><img src="https://img.shields.io/npm/dm/@bymax-one/nest-cache?style=flat-square&colorA=000000&colorB=000000" alt="npm downloads" /></a>
  <a href="https://github.com/bymaxone/nest-cache/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/bymaxone/nest-cache/ci.yml?branch=main&style=flat-square&colorA=000000&label=CI" alt="CI status" /></a>
  <a href="https://github.com/bymaxone/nest-cache/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-100%25-brightgreen?style=flat-square&colorA=000000" alt="coverage" /></a>
  <a href="https://github.com/bymaxone/nest-cache/blob/main/docs/mutation_testing_results.md"><img src="https://img.shields.io/badge/mutation-100%25-brightgreen?style=flat-square&colorA=000000" alt="mutation score" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/bymaxone/nest-cache"><img src="https://api.scorecard.dev/projects/github.com/bymaxone/nest-cache/badge?style=flat-square" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.bestpractices.dev/projects/17666"><img src="https://www.bestpractices.dev/projects/17666/badge" alt="OpenSSF Best Practices" /></a>
  <a href="https://github.com/bymaxone/nest-cache/blob/main/LICENSE"><img src="https://img.shields.io/github/license/bymaxone/nest-cache?style=flat-square&colorA=000000&colorB=000000" alt="license" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-26%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" /></a>
</p>

<p align="center">
  <a href="https://github.com/bymaxone/nest-cache">GitHub</a> ·
  <a href="https://github.com/bymaxone/nest-cache/issues">Issues</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-api-reference">API Reference</a> ·
  <a href="https://github.com/bymaxone/nest-cache-example">Example App</a>
</p>

---

## ✨ Overview

`@bymax-one/nest-cache` wraps a single, correctly-managed `ioredis` connection behind a typed
NestJS module. Instead of scattering raw Redis calls across your services, you get a namespaced,
serializer-backed API with first-class Pub/Sub and atomic Lua scripting — and a connection whose
lifecycle, reconnection, and graceful shutdown are handled for you.

The library has **zero direct dependencies** — `ioredis` and NestJS arrive as peer dependencies,
so you control exact versions and the supply-chain surface stays minimal.

---

## 🔥 Features

### 🧬 Typed Cache API

- ✅ **Typed get/set** — `get<T>` / `set<T>` / `setNx<T>` / `mget<T>` / `mset<T>` through a pluggable serializer
- ✅ **Full command surface** — strings, numbers (`incr`/`decr`), hashes, sets, TTL (`expire`/`ttl`/`persist`), iteration (`scan`)
- ✅ **Pluggable serialization** — `ISerializer` contract; swap JSON for MessagePack, CBOR, or your own codec
- ✅ **Raw string access** — `getRaw` / `setRaw` skip the serializer while keeping namespacing; `pipeline` / `getClient` are the documented escape hatches

### 🔑 Isolation & Namespacing

- ✅ **Automatic namespacing** — the key builder enforces tenant/feature isolation; no manual string concatenation
- ✅ **Namespaced channels** — Pub/Sub channels are composed through the same builder as keys
- ✅ **Surgical flush** — `flushNamespace()` scans only `{namespace}:*`, never another namespace's keys
- ✅ **Validated at bootstrap** — an empty namespace, an empty key separator, or a namespace containing the key separator or a Redis glob metacharacter (`*`, `?`, `[`, `\`) fails module initialization

### ⚙️ Reliability & Topology

- ✅ **Multi-topology** — standalone, Sentinel, and Cluster modes from the same options shape
- ✅ **Managed lifecycle** — singleton connection via `OnModuleInit` / `OnApplicationShutdown`, graceful `quit()` with a shutdown timeout
- ✅ **Bounded retries** — `maxRetriesPerRequest` and a reconnect policy that triggers on `READONLY` replica failover
- ✅ **Connection events** — `connect` / `ready` / `error` / `close` / `reconnecting` / `end` surfaced via `events.onEvent`, which also receives Pub/Sub handler and deserialization failures as `'error'` with `reason: 'handler_error'`
- ✅ **Health checks** — `isHealthy()` / `ping()` / `info()` for readiness and liveness endpoints

### 🛡️ Safety

- ✅ **Fail-closed serialization** — malformed payloads raise `CacheException(DESERIALIZATION_FAILED)`, never a partial value
- ✅ **Production flush guard** — `flushNamespace()` is blocked under `NODE_ENV=production` unless explicitly allowed
- ✅ **Secrets never echoed** — connection URLs and cached values are kept out of error `details`; no part of a stored value is ever echoed
- ✅ **Script bodies are registered, not interpolated** — call sites pass a name plus keys/args, never Lua source

### 🧩 Developer Experience

- ✅ **Dynamic module** — `forRoot()` and `forRootAsync()` via `ConfigurableModuleBuilder`; registered globally by default (`isGlobal`)
- ✅ **Lua script manager** — register scripts up front, execute by name with transparent `NOSCRIPT` reload + retry
- ✅ **Structured errors** — every failure is a `CacheException` with a stable `cache.*` code and an HTTP status
- ✅ **No runtime dependencies** — everything is a peer dependency

---

## 📦 Subpath Exports

One package, several entry points — import only what your app needs:

| Subpath           | Import                                | Purpose                                                                                                                                                                   |                                          Dependencies                                          |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------: |
| **Server**        | `@bymax-one/nest-cache`               | `BymaxCacheModule`, `CacheService`, `PubSubService`, `ScriptManagerService`, DI tokens, `CacheException`                                                                  |                             NestJS 12, ioredis 6, reflect-metadata                             |
| **Admin**         | `@bymax-one/nest-cache/admin`         | Read-only administration — health, `INFO` statistics, keyspace listing, key inspection, value reveal                                                                      |                             NestJS 12, ioredis 6, the server entry                             |
| **Admin actions** | `@bymax-one/nest-cache/admin-actions` | Scoped, audited removal — delete one key or invalidate a prefix a bounded page at a time, only in scopes you declare `isWritable`                                         |                   NestJS 12, ioredis 6, the server entry, the `/admin` entry                   |
| **Observability** | `@bymax-one/nest-cache/observability` | Connection-lifecycle, operation, Pub/Sub backlog and drop metrics, a readiness indicator and the library's log events, through `@bymax-one/nest-core` and the Nest logger | NestJS 12, the server entry, optional peers `@bymax-one/nest-core` and `@prometheus-io/client` |
| **Idempotency**   | `@bymax-one/nest-cache/idempotency`   | `RedisIdempotencyStore`, a Redis store for HTTP idempotency keys that implements `IIdempotencyStore` of `@bymax-one/nest-core`                                            |      NestJS 12, ioredis 6, the server entry; `@bymax-one/nest-core` `^1.8.4` (types only)      |
| **Rate limit**    | `@bymax-one/nest-cache/rate-limit`    | `RedisRateLimitStore`, a Redis store for rate-limit counters and blocks that implements `IRateLimitStore` of `@bymax-one/nest-core`                                       |      NestJS 12, ioredis 6, the server entry; `@bymax-one/nest-core` `^1.8.4` (types only)      |
| **Shared**        | `@bymax-one/nest-cache/shared`        | Types + constants — `CACHE_ERROR_CODES`, `CacheEventName`, config types                                                                                                   |                                              None                                              |

```
shared (zero deps)
     ↑
  server  ←  admin  ←  admin-actions
     ↑
          observability
```

`/admin-actions` is the only entry that removes keys on behalf of an operator, and it is a separate entry for the same reason: the read-only surface stays read-only (`pnpm check:admin-readonly`), and the one write the removal entry may send, `UNLINK`, is enforced by `pnpm check:admin-actions-commands`.

`/admin` is a **privileged** surface and is kept out of the main entry on purpose: importing it is a greppable, reviewable act, a consumer who never wires it cannot resolve a reveal service from DI by accident, and it never lands in the main bundle.

From `@bymax-one/nest-cache/observability`: `CacheConnectionTally`, `CacheConnectionTallyOptions`, `CacheConnectionMetrics`, `CacheObservability`, `CacheObservabilityOptions`, `CacheObservabilityLogger`, `CacheOperationMetrics`, `CacheHealthIndicator`, `CACHE_HEALTH_INDICATOR_NAME`, `combineCacheEvents`, the tokens `CACHE_CONNECTION_TALLY` and `CACHE_OBSERVABILITY`, the log codes `CACHE_LOG_EVENTS` and the metric names `CACHE_EVENTS_METRIC`, `CACHE_READY_METRIC`, `CACHE_OPERATIONS_METRIC`, `CACHE_PUBSUB_QUEUED_METRIC` and `CACHE_PUBSUB_DROPPED_METRIC`.

The main entry also exports `guardClient`, `settleWithin`, `awaitAll`, `absorbCall`, `onRejection`, `pinned` and the type `Settlement` at runtime. They are internal helpers and are not supported: they can change or disappear in any release.

`/observability` and `/idempotency` use `@bymax-one/nest-core`; only `/observability` loads it or `@prometheus-io/client` at runtime, both optional peers: `.`, `/admin` and `/shared` never import either.

The `/shared` subpath is safe to import in isomorphic code, test helpers, CLI scripts, or shared packages that must not pull in NestJS or ioredis.

---

> [!TIP]
> Prefer to learn from a working app? See the [nest-cache-example](https://github.com/bymaxone/nest-cache-example) — a full NestJS project wired with this library.

## 🚀 Quick Start

### 1. Install

```bash
# Using pnpm (recommended)
pnpm add @bymax-one/nest-cache ioredis

# Using npm
npm install @bymax-one/nest-cache ioredis

# Using yarn
yarn add @bymax-one/nest-cache ioredis
```

> [!IMPORTANT]
> `@nestjs/common`, `@nestjs/core`, and `reflect-metadata` are peer dependencies (already present in
> any NestJS app). `ioredis` is the single functional peer — the Redis client itself.

> [!IMPORTANT]
> **Requirements:** Node.js 26 or later and NestJS 12.6 or later. The package ships ES modules only: load it with
> `import`, or with `require()`, which Node.js 26 resolves to the same module.

> [!NOTE]
> **Known limit.** The type declarations of `ioredis` 6.1.0 import `redis-errors`, which ships no types, so a project that
> compiles them with [`skipLibCheck`](https://www.typescriptlang.org/tsconfig/#skipLibCheck) off and `noImplicitAny` on
> reports `TS7016` inside `ioredis`. Add the types with `npm i -D @types/redis-errors`, or set `skipLibCheck` to `true`.

### 2. Register the Module

Pick the topology that matches your deployment. All forms share the same options shape.

#### Scenario 1 — Standalone (dev / single node)

```typescript
import { Module } from '@nestjs/common'
import { BymaxCacheModule } from '@bymax-one/nest-cache'

@Module({
  imports: [
    BymaxCacheModule.forRoot({
      connection: { url: 'redis://localhost:6379' },
      namespace: 'app'
    })
  ]
})
export class AppModule {}
```

#### Scenario 2 — Sentinel or Cluster

```typescript
// Sentinel (high availability)
BymaxCacheModule.forRoot({
  mode: 'sentinel',
  sentinel: {
    sentinels: [
      { host: 'sentinel1.example.com', port: 26379 },
      { host: 'sentinel2.example.com', port: 26379 }
    ],
    name: 'mymaster',
    password: process.env.REDIS_PASSWORD ?? ''
  },
  namespace: 'app'
})

// Cluster (sharded)
BymaxCacheModule.forRoot({
  mode: 'cluster',
  cluster: {
    nodes: [
      { host: 'cluster1.example.com', port: 7000 },
      { host: 'cluster2.example.com', port: 7001 },
      { host: 'cluster3.example.com', port: 7002 }
    ]
  },
  namespace: 'app'
})
```

#### Scenario 3 — forRootAsync with ConfigService

```typescript
import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { BymaxCacheModule } from '@bymax-one/nest-cache'

@Module({
  imports: [
    BymaxCacheModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: { url: config.getOrThrow<string>('REDIS_URL') },
        namespace: 'app',
        events: {
          // Plug @bymax-one/nest-logger or a metrics sink here
          onEvent: (event, data) => console.log(`[cache] ${event}`, data)
        }
      })
    })
  ]
})
export class AppModule {}
```

> [!IMPORTANT]
> **Call `app.enableShutdownHooks()` in `main.ts`.** Nest runs `OnApplicationShutdown` on `SIGTERM` / `SIGINT` only when shutdown hooks are enabled. The library closes its connections, `shutdownTimeoutMs` included, only inside that hook; `app.close()` runs it too. The connections close in that hook, after the HTTP server has stopped, so a request still in flight when the signal arrives keeps its cache.

```typescript
const app = await NestFactory.create(AppModule)
app.enableShutdownHooks()
await app.listen(3000)
```

### 3. Inject `CacheService`

The module is global by default, so no re-import is needed in feature modules:

```typescript
import { Injectable } from '@nestjs/common'
import { CacheService } from '@bymax-one/nest-cache'

@Injectable()
export class ProfileService {
  constructor(
    private readonly cache: CacheService,
    private readonly repo: ProfileRepository
  ) {}

  async getProfile(userId: string): Promise<Profile | null> {
    const cached = await this.cache.get<Profile>('user-profile', userId)
    if (cached) return cached

    const profile = await this.repo.findProfile(userId)
    await this.cache.set('user-profile', userId, profile, 3600) // TTL in seconds
    return profile
  }
}
```

Keys resolve to `app:user-profile:<userId>` — namespaced automatically.

---

## ⚙️ Configuration

| Option                        | Type                                      | Default          | Description                                                                                                                                                                                |
| ----------------------------- | ----------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mode`                        | `'standalone' \| 'sentinel' \| 'cluster'` | `'standalone'`   | Redis topology                                                                                                                                                                             |
| `connection.url`              | `string`                                  | —                | `redis://` / `rediss://` URL (overrides discrete host/port fields)                                                                                                                         |
| `connection.tls`              | `tls.ConnectionOptions`                   | —                | TLS options for `rediss://`                                                                                                                                                                |
| `namespace`                   | `string`                                  | `'app'`          | Key prefix for tenant/feature isolation                                                                                                                                                    |
| `serializer`                  | `ISerializer`                             | `JsonSerializer` | Value encoding/decoding (plug MsgPack, CBOR, etc.)                                                                                                                                         |
| `events.onEvent`              | `(event, data) => void`                   | —                | Lifecycle and Pub/Sub failure hook (plug a logger or metrics); receives connection events, and `'error'` with `reason: 'handler_error'` when a subscriber handler or deserialization fails |
| `scripts`                     | `IScriptDefinition[]`                     | —                | Lua scripts to preload on init                                                                                                                                                             |
| `pubsubMaxConcurrentHandlers` | `number`                                  | —                | Most Pub/Sub handler executions in flight at once, across the whole subscriber (integer from `1`); unset bounds nothing. See [Pub/Sub](#-pubsub)                                           |
| `pubsubMaxQueuedMessages`     | `number`                                  | —                | How many executions may wait for a slot (integer from `0`); needs `pubsubMaxConcurrentHandlers`. A message that finds no slot and no room is dropped                                       |
| `shutdownTimeoutMs`           | `number`                                  | `5000`           | Graceful `quit()` timeout before forced `disconnect()` (minimum `100`)                                                                                                                     |
| `keySeparator`                | `string`                                  | `':'`            | Separator between namespace, prefix and id segments                                                                                                                                        |
| `keyEscaping`                 | `'legacy' \| 'strict'`                    | `'legacy'`       | How prefix and id are joined; `'strict'` escapes each part so no two tuples share a key (see Key Namespacing)                                                                              |
| `allowFlushInProduction`      | `boolean`                                 | `false`          | Allows `flushNamespace()` when `NODE_ENV=production`                                                                                                                                       |
| `isGlobal`                    | `boolean`                                 | `true`           | Register the module globally                                                                                                                                                               |
| `sentinel`                    | `{ sentinels, name, ... }`                | —                | Sentinel connection block; required when `mode: 'sentinel'`                                                                                                                                |
| `cluster`                     | `{ nodes, options? }`                     | —                | Cluster connection block; required when `mode: 'cluster'`                                                                                                                                  |

`connection` also accepts `host`, `port`, `password`, `db`, `username`, `lazyConnect`, `connectTimeout` (minimum `100`), `commandTimeout`, `maxRetriesPerRequest`, `enableReadyCheck`, `enableOfflineQueue`, `retryStrategy`, `reconnectOnError`, `keepAlive`, `noDelay`, `family`, `maintNotifications`, `maintRelaxedCommandTimeout` and `maintRelaxedSocketTimeout`; `url` takes precedence over the discrete fields. `maintNotifications: 'disabled'` stops the client from asking the server for maintenance notifications, which `ioredis` does from 6.1.0 on a RESP3 connection; unset keeps the driver's default (`'auto'` from 6.1.0), any set value other than `'auto'` or `'disabled'` is refused as `cache.invalid_options`, and cluster clients have it disabled by the driver. The driver's `'enabled'` is not exposed. On `ioredis` 6.1.0 and 6.1.1 (measured) a standalone client does not perform the maintenance handoff, because the library supplies its own `Connector`: on a `MOVING` notice it keeps its connection and reconnects as usual when the old node closes it. A command sent while the driver is still giving the attempt up, such as one chained directly on the reply that arrived with an endpoint notice, can be rejected, since `enableOfflineQueue` is off by default. While the server announces a maintenance window, `ioredis` 6.1.0 waits the larger of `commandTimeout` and `maintRelaxedCommandTimeout` for a reply, and the larger of its unset `socketTimeout` and `maintRelaxedSocketTimeout` for the socket; unset keeps the driver's default of 10 000 ms. `NaN`, an infinity and a value above 2^31-1 are refused as `cache.invalid_options`, here and in `cluster.options.redisOptions`, because the timer would fire after 1 ms, and so is a value that is not a number; a negative value, which the driver discards in favour of the ordinary timeout, and a fraction are accepted.

The numeric options below are checked at boot, in `connection` and in `cluster.options.redisOptions`, and refused with `cache.invalid_options` (naming the option, the type of the value received and the range; a number is printed as itself because it is a quantity, except for an option that holds a credential, such as a password, a username or a passphrase, where only the type is printed) when they are not an integer in range: `port` (1 to 65 535), `db` (0 to 2 147 483 647), `keepAlive` (1 to 2 147 483 647 ms) and `maxRetriesPerRequest` (0 to 2 147 483 647). These are validation ranges, not usable ones: Redis refuses `SELECT` for a `db` above its `databases` setting (16 by default). `NaN`, an infinity, a fraction and a string are refused for each of them, and so is `keepAlive: 0`, which the socket reads as the operating system's own delay and so loses the 30 s probe. `maxRetriesPerRequest: null` is refused too: the driver reads it as "retry without limit", which would undo the fail-fast outage behaviour and leave only `commandTimeout` to bound a command. A `port` or `db` that the connection `url` replaces is not checked. Leave an option unset for the library's default: a key that is present and holds `undefined`, or `null`, counts as unset and takes the default too. Some options refuse `null`: `maxRetriesPerRequest` (above), and every credential or tls field (`password`, `username`, `tls`, and the sentinel `password` and `sentinelPassword`), where only `undefined` means unset, so a secret that failed to load cannot silently connect without authentication or tls.

The options are read once, when the module is registered, and only where you put them: a key found only on `Object.prototype` is not an option you set (an own key, a class getter, a prototype of your object, a proxy or an object from another realm counts), and the `events` hooks are read once and bound to your events object: each property of `connection`, `sentinel`, `cluster`, `cluster.options` and its `redisOptions` is read a single time and the client is built from that value, so a getter of yours that answers differently on each read is held to its first answer. A getter or a proxy of yours that throws while they are read ends as `cache.invalid_options` (`details.reason`: `option could not be read`), with the error you threw on `cause` and none of its text in `details`; match your own error on `error.cause`, not on the exception. The same holds for the reads the connection manager makes when it builds the client and when it boots. The objects the driver would read again on every connect and reconnect, the `tls` object, the `sentinels` and `cluster.nodes` lists with their entries, and a `natMap` with its entries, are copied once the same way, so what the driver holds is what was validated; every documented option of `tls.ConnectionOptions` (and the `profile` `ioredis` reads) is read by name, so a `tls` object that is a class with getters or a proxy loses none of them, its key material and session material (`ca`, `cert`, `key`, `pfx`, `crl`, `ticketKeys`, `session`, `dhparam`, `ALPNProtocols`; any view of bytes, an `ArrayBuffer` and a `SharedArrayBuffer`) is copied too, so a list you push into, or any view of bytes (a `Buffer`, a `Uint8Array`, a `DataView`, an `ArrayBuffer`) you overwrite, after the module is registered does not reach the next reconnect (a list is read once, and a list of more than 1 000 entries is refused as `cache.invalid_options`), and a trap in anything the library reads of them ends as `cache.invalid_options` too (an object entry of `key` or `pfx`, `{ pem, passphrase }` or `{ buf, passphrase }`, is copied by name too, its bytes like the others and its passphrase as a string, and another key in it, no bytes at all (a `Map`, a `Date`, an empty object), bytes that are not bytes or a string (`null`, a number, an object) or a list inside the list is refused; a `KeyObject` and a `secureContext` stay by reference, and the driver reads those itself: a later change of theirs, such as `addCACert` on a `secureContext`, reaches the next reconnect); the `scripts` list and each definition in it are copied the same way, and an entry of `sentinel.sentinels` or `cluster.nodes` that is not an address (an array, a function, a boolean, `null`; a node may also be a `host:port` string or a port number), a `natMap` that is not an object or a function, a `natMap` entry that is not an object, a script given as an array, a script name or source made only of blanks or characters that print as nothing (the Unicode default-ignorable, format and control characters, U+FFFC and the braille blank U+2800; a tab, a carriage return and a line feed are blanks too) and a `null` `sentinelTLS` in the cluster node options are refused as `cache.invalid_options` too, and a list or a `natMap` of more than 1 000 entries (`sentinel.sentinels`, `cluster.nodes`, `scripts`, `natMap`) is refused as `cache.invalid_options` before it is copied; a `tls` must be an object, a profile name or a boolean (`true` makes the driver speak tls with its defaults), and a number, an array or a function is refused as `cache.invalid_options`; a `tls.profile` (or a `tls` given as the profile name), also in the `sentinelTLS` of the cluster node options, must be `RedisCloudFixed` or `RedisCloudFlexible`, the profiles the driver resolves, and any other value is refused the same way; `rejectUnauthorized: false` and a custom `checkServerIdentity` weaken the verification of the server's certificate: they are your choices, and the library passes them on as you wrote them; your `serializer` and the hooks of `events` are your own collaborators: the library calls them as you wrote them and does not copy them; the status screen of the admin surface answers with no endpoint named when the connection block cannot be read. A `scaleReads` that is not `all`, `master`, `slave` or a function and a `himportFieldsets` that is not a list are refused as `cache.invalid_options` naming the option; `himportFieldsets` and `cluster.options.scripts` are copied once like the other objects the driver reads, so a getter or a proxy of yours that holds them is read here, once, and not inside the driver's constructor (a function you gave, such as `dnsLookup`, a retry or reconnect strategy or a `Connector`, is still called by the driver, and a list kept as an entry or as a script definition is not copied, so a `Proxy` over one would run its trap there), and an option the driver still refuses when the cluster client is built ends as `cache.invalid_options` with a fixed reason and no `cause`, never the driver's own message, which printed the `scaleReads` value.

A key planted on `Object.prototype`. The threat model is a key or a symbol planted on `Object.prototype` by assignment or through JSON; a key defined as an accessor or read-only needs `Object.defineProperty`, which means the attacker already runs code in the process, and is out of scope: the guard may still refuse it, and a stateful accessor can bypass some checks. The cache refuses to start, with `cache.invalid_options` and a count, never a key, a name or a value, in two cases that carry their own `details.reason`. `Object.prototype holds keys the driver would read as its own`: it holds a string key Node does not give it by default, a symbol (the one Jest keeps hidden on its test realm is recognised by its registered key and not counted while it is not enumerable), or a standard key that was overwritten; a host that extends `Object.prototype` (`should.js`, `chai.should()`) cannot start the cache, and a newer Node that adds a standard key fails the same way, closed and with a count, until the library's allowlist names it. `Built-ins the library relies on were replaced after it loaded`: the library reads the built-ins of the language through references it captured when it loaded, and compares the ones its option reading calls (`BASELINE_BUILTINS` holds the list) with what they were then, so import the library after any polyfill or patch of them, and restore a spy such as `jest.spyOn(JSON, 'stringify')` before the module is registered or a client connects. The global `Promise` is exempt, because tracing and monitoring agents wrap it after load on a healthy host; the library uses the one it captured. The same checks run at `forRoot`, in the factory of `forRootAsync` and in `createConnectionManager`, before the first option is read, when each client is built, and at every connect and reconnect; a client whose connect is refused ends (ioredis does not retry a connector that rejects), so restart the process once the cause is gone. A `__proto__` that is missing when the library loads is accepted, since `--disable-proto=delete` removes it. The refusal covers a key planted before a build or a connect, the own `undefined` keys the library gives the options of a client cover a key planted after the build, and the connector the library gives every client covers what Node reads when it opens the socket and emits its events (its table of listeners has no prototype, and a cluster's delay queue and the probe clients of a sentinel are sealed the same way). What stays open: a built-in replaced before the library is imported; a key planted while a command is in flight (after it was sent, before its reply) is read by the driver's reply handler, which the library cannot check from; freeze `Object.prototype` before the library is imported to close it (an `import` of a module that runs the freeze, placed ahead of the library's, or `node --import`; a freeze that runs after the import is read as a change to the standard keys, and the cache then refuses with the same error); the later pages of `cache.scan` and `flushNamespace`, whose `SCAN` commands ioredis's scan stream sends with no check, so `cache.scan` is not refused under a planted key and `flushNamespace` is refused only at its next `UNLINK` (a key named `then` aside, which the library counts as a replaced Promise built-in); `Array.prototype`, `Function.prototype` and the prototype of `Buffer` are not guarded against planted keys; the accessors that `RegExp.prototype` offers and any accessor planted with `Object.defineProperty` are not compared; the list of built-ins is kept complete by a spec that reads the library's own source by name, which cannot see a reference that is not a call; an accessor planted on `Object.prototype` can replace the error the library raises, and the operation is still refused; a key planted near the end of a sentinel connect ends the client instead of retrying it; and the check that runs after a sentinel connect may open a bare TCP connection to a planted host before it destroys it, with no byte sent.

A global `Promise` that your application replaced before it imported the library (a wrapper, a polyfill, a subclass) is allowed: the library takes the `Promise` of the language from the prototype of an `async` function's promise, never from the global binding, so it loads and keeps using the intrinsic, not yours. The import is refused, as `cache.invalid_options`, only when the constructor of that prototype does not have that prototype, or when `Promise[Symbol.species]` of the intrinsic is not an own accessor. A replacement made after the import is covered by the guards described in `SECURITY.md`.

`keepAlive` defaults to 30 000 ms, so a connection that goes half-open (a NAT idle drop, a failover without a reset) is probed after 30 s of idleness instead of the operating system's own, much longer, delay; the dedicated Pub/Sub connection has no command traffic to notice it otherwise. With `lazyConnect: true` and the default `enableOfflineQueue: false`, the first command is issued before the connection exists and rejects with `cache.connection_lost` (`reason: 'offline'`); connect first, or set `enableOfflineQueue: true`.

In `mode: 'cluster'` the client is built from `cluster`, so `connection.password`, `username`, `tls` and `lazyConnect` are refused at registration (`cache.invalid_options`); set them in `cluster.options.redisOptions` (`lazyConnect` in `cluster.options`). The timers `connectTimeout` and `commandTimeout` in `cluster.options.redisOptions` follow the same rule as the standalone ones, and a refusal names the option with its group (`connection.connectTimeout`, `cluster.options.redisOptions.commandTimeout`), as the numeric options do. Boot waits for readiness for at most `connectTimeout` and disconnects the client when it fails; it does not wait when the connection is lazy.

Both `forRoot(options)` (synchronous) and `forRootAsync({ useFactory, inject, imports })` are supported. The module registers globally by default — pass `isGlobal: false` to scope it to the importing module. With `forRootAsync`, `isGlobal` is read at the call site (`forRootAsync({ isGlobal, ... })`); a value returned from `useFactory` has no effect.

---

## 🔌 A second, dedicated connection

`BymaxCacheModule` registers one connection. When another part of the application needs its own, with different options (for example a standalone connection beside a cache that runs in cluster mode), build it with `createConnectionManager` rather than hand-writing the resolved options, which would skip validation and the defaults.

```ts
import { Inject, Injectable, Module } from '@nestjs/common'
import { ConnectionManager, createConnectionManager } from '@bymax-one/nest-cache'

export const AUTH_REDIS = Symbol('AUTH_REDIS')

@Module({
  providers: [
    {
      provide: AUTH_REDIS,
      useFactory: (): ConnectionManager =>
        createConnectionManager({
          mode: 'standalone',
          connection: { url: process.env.AUTH_REDIS_URL ?? 'redis://localhost:6379' }
        })
    }
  ],
  exports: [AUTH_REDIS]
})
export class AuthRedisModule {}

@Injectable()
export class SessionStore {
  constructor(@Inject(AUTH_REDIS) private readonly redis: ConnectionManager) {}

  async ping(): Promise<string> {
    return this.redis.getClient().ping()
  }
}
```

It takes the same options as `forRoot()` and runs the same validation and defaults, so an invalid set throws the same `CacheException` before any client exists. The manager owns its connection: Nest connects it on `onModuleInit` and quits it on `onApplicationShutdown`, with the forced `disconnect()` after `shutdownTimeoutMs`, so you write neither hook. The connection is independent of the one the module registers, and the client you get from `getClient()` applies no namespace: its keys are not prefixed.

---

## 🔑 Key Namespacing

Every key is composed as `{namespace}{separator}{prefix}{separator}{id}` (default separator `:`).
Calling `cache.get('user-profile', '42')` under namespace `app` reads `app:user-profile:42`. This
keeps tenants and features isolated and makes `flushNamespace()` surgical. Reaching for
`getClient()` to set raw, un-namespaced keys is supported as an escape hatch but documented as an
anti-pattern.

`prefix` and `id` are supplied by the caller, and the library always rejects an empty one
(`INVALID_KEY`). What it does with a separator or a glob character inside them depends on
`keyEscaping`:

| `keyEscaping`        | `build('a', 'b:c')` | `build('a:b', 'c')` | Glob character in `prefix`                      |
| -------------------- | ------------------- | ------------------- | ----------------------------------------------- |
| `'legacy'` (default) | `app:a:b:c`         | `app:a:b:c`         | widens `keys()` / `scan()` within the namespace |
| `'strict'`           | `app:a:b%3Ac`       | `app:a%3Ab:c`       | a literal                                       |

Under `'strict'` each part is escaped, so **no two distinct `(prefix, id)` tuples compose one key**.
The escape rewrites `%`, every character of the separator, glob metacharacters (`*`, `?`, `[`, `\`)
in the `prefix`, as `%XX` (ASCII) or `%uXXXX` tokens. A part holding none of
those keeps its bytes, so most keys do not change. `keys()` and `scan()` escape only the `prefix` and
pass the pattern through as a glob. In either mode a `prefix`, an `id`, a `scan()`/`keys()` pattern or a script key that is not well-formed UTF-16 (an unpaired surrogate) is refused with `INVALID_KEY`: Redis writes a key as UTF-8, where every unpaired surrogate becomes U+FFFD, so such ids would share one key with each other and with a well-formed U+FFFD. Pass `escapePart(value)` to turn an arbitrary string into a safe part. A separator containing `%` or a glob character (`*`, `?`, `[`, `\`) is rejected under `'strict'`, and `escapePart` refuses a `%` separator in either mode. Under `'legacy'` a separator that is a glob character already makes every boundary of a `keys()` / `scan()` pattern glob syntax, and `idPrefixPattern` refuses that configuration (`INVALID_NAMESPACE`): use `'strict'`.

```ts
BymaxCacheModule.forRoot({ connection: { host: 'localhost' }, keyEscaping: 'strict' })
```

Inject `KeyBuilder` for the helpers: `escapePart('tenant:7')` returns `'tenant%3A7'`, safe to join several
fields into one `id`, and `parse('app:a%3Ab:c')` returns `{ prefix: 'a:b', id: 'c' }` under `'strict'`.

The `COUNT` hint of `scan()` is a whole number from 1 to 10 000: a larger value is clamped, a smaller one raised to 1, and a value that is not a whole number falls back to 100. The pattern length is not capped, because the cost of matching a glob belongs to Redis; do not pass a user-typed pattern straight through. The `scan()` / `keys()` pattern is a glob over the _escaped_ id, and a stored id holds no separator character under `'strict'`, so a pattern that spells one as a literal can never match and throws `INVALID_KEY` instead of returning nothing. A separator holding an astral character (an emoji, say) or an unpaired surrogate is rejected at registration under `'strict'`: use a BMP one. The check stops at the first character class (`[...]`): a class can match ids that hold none of its members, and Redis's rules for closing one are not copied here, so the pattern from the class on is accepted and may match nothing. A separator character that escape tokens are also spelled with is the exception: it cannot be told apart from a token, so it is never refused and a pattern holding it may match nothing. To sweep a composite id (every session of one user, say), build the ids from escaped fields and use `idPrefixPattern`:

```ts
import { Injectable } from '@nestjs/common'
import { CacheService, KeyBuilder } from '@bymax-one/nest-cache'

@Injectable()
export class SessionStore {
  constructor(
    private readonly cache: CacheService,
    private readonly keys: KeyBuilder
  ) {}

  async save(userId: string, sessionId: string): Promise<void> {
    const id = [userId, sessionId].map((field) => this.keys.escapePart(field)).join(':')
    await this.cache.set('sessions', id, { device: 'phone' })
  }

  async revokeAll(userId: string): Promise<void> {
    // every key of userId, and no key of 'u10' when userId is 'u1'
    for await (const key of this.cache.scan('sessions', this.keys.idPrefixPattern([userId]))) {
      void key
    }
  }
}
```

Turning `'strict'` on changes the key of every part the escape rewrites; a key with plain parts is the same in both modes, and `KeyBuilder.buildLegacy(prefix, id)` returns the unescaped key. Every instance sharing a Redis must run one mode: during a rolling deploy a lock or counter on a rewritten part is held once per mode. `CacheStatusService.config().keyEscaping` (from `./admin`) shows what an instance runs.

---

## 📡 Pub/Sub

```typescript
const unsubscribe = await pubsub.subscribe<UserEvent>('user-events', async (msg) => {
  await handle(msg)
})
await pubsub.publish<UserEvent>('user-events', { type: 'created', id: '42' })
// ...later
await unsubscribe()
```

Channels are namespaced like keys. The subscriber connection is created lazily on the first
subscription. Redis Pub/Sub is fire-and-forget — messages published while a subscriber is offline
are not replayed.

**Handlers.** Every handler subscribed to a channel receives each message of it, and one that throws,
or whose message it cannot decode, is reported through `events.onEvent` without touching the others
or the next message. The library does not wait for one call to finish before it starts the next:
a handler that awaits can overlap with itself and finish out of order. By default nothing bounds how many calls run at once or wait,
so a handler slower than the publish rate lets the work in flight grow without limit.

To bound it, set `pubsubMaxConcurrentHandlers`: at most that many executions (decoding, validating and running the
handler for one message) are in flight at once, and the others wait in arrival order, so with `1` the handlers
run one at a time in the order the messages arrived, even with an asynchronous `validate`. The slots belong to
the whole subscriber, not to a channel: one channel whose handlers are slow can hold every slot and delay the
others, and a handler that never settles keeps its slot for good, because there is no per-handler timeout.
`pubsubMaxQueuedMessages` limits how many executions wait (unset: no limit; `0`: none). A message that finds no
slot and no room is dropped, never retried, and reported through `events.onEvent` as an `error` with
`reason: 'handler_queue_full'`, the `channel` and no part of the payload. The first drop is reported at once;
the drops that follow within the next 10 seconds are counted and reported as one event carrying
`dropped` (their number) and the `channel` of the last one, and the next window follows while drops continue.
A waiting execution whose subscription was removed is skipped, and the executions still waiting when shutdown begins are dropped.

Pub/Sub also works in cluster mode: channel and pattern subscribers both receive the message, which
the end-to-end suite verifies against a three-master cluster.

---

## 📜 Lua Scripts

Register scripts at module init, then execute them atomically by name. The manager caches the
SHA1 and uses `EVALSHA`, transparently reloading on `NOSCRIPT`. Each definition needs a `name` and `lua` that are strings with something in them besides blanks, and so does `register(name, lua)`, which refuses anything else as `cache.invalid_options` before it registers. A definition that is not an object, or a `scripts` value that is neither unset nor an array, is refused as `cache.invalid_options` when the module is registered, naming the entry and the field:

```typescript
// In module options:
scripts: [{ name: 'compareAndSet', lua: '...' }]

// At call site — keys are flat strings passed directly to Lua's KEYS[] table.
// CacheService prepends the namespace via applyNamespace(), so 'lock:job'
// becomes 'app:lock:job' in Redis. Pass the full suffix as a single string.
const ok = await cache.eval('compareAndSet', ['lock:job'], [expected, next])
```

A store implementer can pass a fourth argument, `operation` (a `CacheEvalOperation`), to report the run to `events.onOperation` under its own name instead of `eval`; the `./rate-limit` store reports `rateLimitHit` and `rateLimitClear`. The names are a closed set, so an application script is always `eval`.

---

## 🔁 Custom Serializer

Swap the default `JsonSerializer` with any `ISerializer` implementation — MsgPack, CBOR, or your own:

```typescript
import { encode, decode } from '@msgpack/msgpack'
import type { ISerializer } from '@bymax-one/nest-cache'

class MsgPackSerializer implements ISerializer {
  serialize<T>(value: T): string {
    return Buffer.from(encode(value)).toString('base64')
  }
  deserialize<T>(raw: string): T {
    return decode(Buffer.from(raw, 'base64')) as T
  }
}

// In module options:
BymaxCacheModule.forRoot({
  connection: { url: 'redis://localhost:6379' },
  serializer: new MsgPackSerializer()
})
```

Whatever a custom serializer throws reaches the caller as a `CacheException` (`SERIALIZATION_FAILED` or `DESERIALIZATION_FAILED`) whose `details` hold a fixed text and never the value, with the original error on `cause`. An error that is already a `CacheException` passes through unchanged. A `serialize` that returns anything but a string (`undefined`, `null`, a `Buffer`, a number) is refused as `SERIALIZATION_FAILED` before any command is sent, with the same fixed text as a throw and no `cause`: the driver would otherwise write `undefined` and `null` as an empty value that no `deserialize` can read back, and a `Buffer` or a number in a form your `deserialize` never chose.

---

## ✅ Validating what you read

A value is decoded as `T`, but `T` does not exist at runtime, so the library cannot check a value's shape by itself: a payload that is valid JSON of the wrong shape comes back typed as `T`. Pass the rule to the read. `validate` takes a type predicate or any [Standard Schema](https://standardschema.dev) validator (zod, valibot and arktype implement it), and the library imports none of them.

```typescript
import { Injectable } from '@nestjs/common'
import { CacheService } from '@bymax-one/nest-cache'
import { z } from 'zod'

const userSchema = z.object({ id: z.number(), name: z.string() })
const isUser = (value: unknown): value is { id: number; name: string } =>
  typeof value === 'object' && value !== null && 'id' in value && 'name' in value

@Injectable()
export class UserReader {
  constructor(private readonly cache: CacheService) {}

  async read(id: string): Promise<void> {
    // `T` is inferred from the schema: the result is `{ id: number; name: string } | null`
    const user = await this.cache.get('user', id, { validate: userSchema })
    // a type predicate works too
    const same = await this.cache.get('user', id, { validate: isUser })
    void [user, same]
  }
}
```

It is opt-in and off by default: without `validate` nothing changes and no validator runs. It is accepted by `get`, `mget` (every present value), `hget`, `hgetall` (every field) and, for messages, `subscribe` and `psubscribe`.

A value that does not satisfy the rule throws `CacheException` with the code `cache.validation_failed` (HTTP 500). `details` holds fixed text, plus `index` or `field` for a batch read, and never the value or the validator's messages, which often quote what they received. The validator's own issues are on `cause`. Those issues can carry the stored value (valibot includes `input` by default, zod can with `reportInput`), so a logger that serializes `cause` (pino's error serializer does) can write it: strip `cause` before logging when the cached data is sensitive. The entry is **left in place**: a read does not delete. A message that fails is not delivered to the subscriber; it takes the handler-error path (an `error` event with `reason: 'handler_error'`).

During a rolling deploy an older instance may still write the old shape, so treat the failure as a miss, recompute and write the new shape:

```typescript
import { Injectable } from '@nestjs/common'
import { CACHE_ERROR_CODES, CacheException, CacheService } from '@bymax-one/nest-cache'
import { z } from 'zod'

const userSchema = z.object({ id: z.number(), name: z.string() })
type User = z.infer<typeof userSchema>

@Injectable()
export class UserLoader {
  constructor(
    private readonly cache: CacheService,
    private readonly findUser: (id: string) => Promise<User>
  ) {}

  async load(id: string): Promise<User> {
    const cached = await this.cache
      .get('user', id, { validate: userSchema })
      .catch((error: unknown) => {
        if (error instanceof CacheException && error.code === CACHE_ERROR_CODES.VALIDATION_FAILED) {
          return null // wrong shape: a miss
        }
        throw error
      })
    if (cached !== null) return cached

    const fresh = await this.findUser(id)
    await this.cache.set('user', id, fresh, 3600) // replaces the wrong-shape entry
    return fresh
  }
}
```

---

## 🔗 Plug with @bymax-one/nest-logger

Wire connection events into your logger via the `events.onEvent` hook:

```typescript
import { BymaxLoggerModule, PinoLoggerService } from '@bymax-one/nest-logger'

BymaxCacheModule.forRootAsync({
  imports: [ConfigModule, BymaxLoggerModule],
  inject: [ConfigService, PinoLoggerService],
  useFactory: (config: ConfigService, logger: PinoLoggerService) => ({
    connection: { url: config.getOrThrow('REDIS_URL') },
    namespace: 'app',
    events: {
      onEvent: (event, data) => {
        if (event === 'error') logger.error('[cache]', data)
        else logger.log(`[cache] ${event}`, data)
      }
    }
  })
})
```

---

## ❤️ Health Check (terminus integration)

```typescript
import { Controller, Get } from '@nestjs/common'
import { HealthCheck, HealthCheckService, HealthIndicatorResult } from '@nestjs/terminus'
import { CacheService } from '@bymax-one/nest-cache'

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly cache: CacheService
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      async (): Promise<HealthIndicatorResult> => {
        if (!(await this.cache.isHealthy())) throw new Error('Redis not ready')
        return { redis: { status: 'up' } }
      }
    ])
  }
}
```

---

## 📊 Connection metrics

The readiness probe says whether the cache answers _now_. It cannot see a connection that drops and
recovers between two probes, which is the failure worth seeing. `/observability` counts the lifecycle
events of each connection and reports whether each is ready, on the `@prometheus-io/client` registry that
[`@bymax-one/nest-core`](https://www.npmjs.com/package/@bymax-one/nest-core) already serves, with
nothing to wire beyond two providers. It needs `@bymax-one/nest-core` `^1.8.4` and `@prometheus-io/client`
`^0.16.1`, both optional peers.

```typescript
import { BymaxCacheModule } from '@bymax-one/nest-cache'
import {
  CACHE_CONNECTION_TALLY,
  CacheConnectionMetrics,
  CacheConnectionTally
} from '@bymax-one/nest-cache/observability'

const tally = new CacheConnectionTally()

@Module({
  imports: [BymaxCacheModule.forRoot({ connection: { host: 'localhost' }, events: tally.events })],
  providers: [{ provide: CACHE_CONNECTION_TALLY, useValue: tally }, CacheConnectionMetrics]
})
export class ObservabilityModule {}
```

| Metric                                | Type    | Labels          | Meaning                                                 |
| ------------------------------------- | ------- | --------------- | ------------------------------------------------------- |
| `bymax_cache_connection_events_total` | counter | `role`, `event` | Lifecycle events since start, per connection            |
| `bymax_cache_connection_ready`        | gauge   | `role`          | `1` while the connection's latest transition is `ready` |

- **Everything is per role.** The module runs a main client and a dedicated subscriber, and both
  emit the same events. Alert on `role="main"`; the subscriber is control-plane traffic whose
  loss costs Pub/Sub delivery, not cache reads.
- **An `error` carrying a `reason` is not a socket failure.** `forced_disconnect` (a live connection
  that did not quit at shutdown, which includes a `close()` that runs before the client has seen
  the server drop and, for `main`, a reconnect handshake still waiting on a server that does not
  answer) and `handler_error` (a subscriber handler threw) are counted but never move readiness.
  Only an `error` carrying the driver's message does.
- **Labels come from a closed set.** `role` is `main` or `subscriber`; anything else is recorded as
  `unknown`. No part of an error message is ever a label, since a driver message can carry a host or
  a credential. To record a connection of your own under its own role, declare it with
  `new CacheConnectionTally({ roles: ['auth'] })` and pass `tally.eventsAs('auth')` as its `events`.
- Events recorded before the registry exists are published too: the tally records from the first
  event, and each scrape reads it.

---

## 📈 Operations, health and logs (`/observability`)

`/observability` records what the cache does (every command and how it ended, the Pub/Sub backlog and
its drops), answers the readiness endpoint, and writes the library's operational log events as
objects through the Nest logger. It needs `@bymax-one/nest-core` `^1.8.4` and `@prometheus-io/client` `^0.16.1`, both
optional peers; nothing in it runs until you wire it.

```typescript
import { BymaxCacheModule } from '@bymax-one/nest-cache'
import {
  CACHE_OBSERVABILITY,
  CacheHealthIndicator,
  CacheObservability,
  CacheOperationMetrics,
  combineCacheEvents
} from '@bymax-one/nest-cache/observability'

const observability = new CacheObservability()

@Module({
  imports: [
    BymaxCacheModule.forRoot({ connection: { host: 'localhost' }, events: observability.events })
  ],
  providers: [
    { provide: CACHE_OBSERVABILITY, useValue: observability },
    CacheOperationMetrics,
    CacheHealthIndicator
  ]
})
export class ObservabilityModule {}
```

The module takes one `events`; to use this with the [connection metrics](#-connection-metrics)
or your own callbacks, pass `combineCacheEvents(tally.events, observability.events, yours)`. Every
bag is called, in order, and one that throws or rejects does not hide the event from the others.

### Metrics

| Metric                             | Type    | Labels                 | Meaning                                                                                                                                                                                                                       |
| ---------------------------------- | ------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bymax_cache_operations_total`     | counter | `operation`, `outcome` | Commands since start, by command and how each ended                                                                                                                                                                           |
| `bymax_cache_pubsub_queued`        | gauge   | none                   | Pub/Sub messages waiting for a handler slot now; `0` when `pubsubMaxConcurrentHandlers` is unset                                                                                                                              |
| `bymax_cache_pubsub_dropped_total` | counter | none                   | Pub/Sub messages dropped because every handler slot and the queue were taken; it follows the library's own report of drops, which sums those after the first over a 10 s window, so it can trail the real drops by up to 10 s |

- **`operation` is a `CacheOperationName`** (exported from `/shared`). `pipeline()` and `getClient()` hand out the raw client and run no
  command of their own, so a command sent through them is not counted.
- **`outcome` is `hit`, `miss`, `ok` or `error`.** A read that finds something (`get`, `getRaw`,
  `mget` with at least one value, `hget`, `hgetall`, `smembers`) or answers true (`exists`,
  `sismember`) is a `hit`, and one that finds nothing is a `miss`; every other command that
  completes is `ok`; a command that rejects is `error`, and the caller still gets the rejection.
  `isHealthy` reports `error` when the server does not answer, though it resolves `false`.
  A `scan` is reported once, when the iteration ends or fails. A call with nothing to send (an empty list, no fields) sends no command
  and is not counted.
- **Labels come from closed sets.** A key, an id, a tenant or an error message is never a label,
  and a name or an outcome outside the two sets is not counted.
- A bad `events` callback of yours never changes what a command returns: a throw, or a rejected
  promise from an `async` callback, is absorbed.

### Health

`CacheHealthIndicator` is a readiness indicator named `cache`. It sends one `PING` through
`isHealthy()` (no write, no key read) and returns `{ status: 'up' }` or `{ status: 'down' }` with no
details, so a probe cannot leak anything. The command timeout bounds it, and the aggregator in
`@bymax-one/nest-core` applies its own indicator timeout on top. It is marked for discovery, so
`health.autoDiscover` picks it up, or register it under `BYMAX_HEALTH_INDICATORS`.

### Log events

Each event is an object message, `logger.warn({ event: 'CACHE_CLOSE', message: '…', role: 'main' })`,
through a Nest `Logger` named `BymaxCache`; pass `new CacheObservability({ logger })` to send them elsewhere.
`message` is the library's own text. An error is never put into it: the driver's error, or the one a
host's Pub/Sub handler threw, travels as the `err` field holding the error object, so the logger's
serializer and redaction apply to it. No channel, key, id or payload is logged, and a `role` other
than `main` or `subscriber` is written as `unknown`.

With the default logger, a `LoggerService` installed through `Logger.overrideLogger` must not reject:
Nest's `Logger` drops what its methods return, so an `async` method that throws leaves an unhandled
rejection, which ends the Node process (exit code 1) unless the application handles
`unhandledRejection`. Pass that service as `logger` to `CacheObservability` and the library absorbs it.

| Code                      | Level   | When                                                                                     | Fields                                                   |
| ------------------------- | ------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `CACHE_CONNECT`           | `debug` | A connection's socket opened                                                             | `role`                                                   |
| `CACHE_READY`             | `log`   | A connection is ready                                                                    | `role`                                                   |
| `CACHE_CLOSE`             | `warn`  | A connection closed                                                                      | `role`                                                   |
| `CACHE_RECONNECTING`      | `warn`  | A connection is reconnecting                                                             | `role`, `delay` (ms)                                     |
| `CACHE_END`               | `warn`  | A connection ended and will not reconnect                                                | `role`                                                   |
| `CACHE_CONNECTION_ERROR`  | `error` | The driver raised an error on a connection                                               | `role`, `err`                                            |
| `CACHE_FORCED_DISCONNECT` | `warn`  | A connection did not quit within `shutdownTimeoutMs` and was cut                         | `role`                                                   |
| `CACHE_HANDLER_ERROR`     | `error` | A Pub/Sub handler failed, or its message could not be decoded (the failure is swallowed) | `role`, `err` (an `Error` other than a `CacheException`) |
| `CACHE_PUBSUB_DROPPED`    | `warn`  | Messages were dropped because every handler slot and the queue were taken                | `role`, `dropped`                                        |
| `CACHE_HOOK_FAILED`       | `warn`  | A hook of your `events` threw or rejected; only the first failure of each hook is logged | `hook` (`onEvent`, `onOperation` or `onQueue`)           |

`CACHE_HOOK_FAILED` is written by the main entry through a Nest `Logger` named `BymaxCache`, once per hook for the life of the process, with the hook's name only: what the hook threw is never logged, and a later failure of the same hook is absorbed silently. `onEvent` receives a frozen copy of the event data made for that call. Only that top level is a copy: a nested value, such as `err` or an array, is the object itself, so treat it as read-only. While Nest's logging is disabled (`logger: false`) or `warn` is left out of its levels, nothing is written and the hook keeps its one allowance for when logging is on again. `CACHE_LOG_EVENTS.hookFailed` holds the code. A nested write by one bag is visible to the next bag and to your own object. The allowance is kept only for `logger: false` and for Nest's own `ConsoleLogger` and its subclasses: a console logger of another copy of the package, or a custom logger that drops `warn`, spends it.

---

## 🔎 Administration surface (`/admin`)

A read-only surface for an operator-facing console: is the cache answering, what is it doing, what is in it.

> [!WARNING]
> **`/admin` has no authentication or authorization of its own.** The library registers services, not routes: `CacheStatusService` and `CacheAdminService` list keys, report `INFO` statistics and, for a readable scope, return stored values to whoever calls them. Put every route you build on them behind your own guard (an authenticated operator role), and never on a public route.

```ts
import { BymaxCacheModule } from '@bymax-one/nest-cache'
import { BymaxCacheAdminModule } from '@bymax-one/nest-cache/admin'

// `config` is a ConfigService reachable where the module is declared; see
// Scenario 3 above for the forRootAsync form that injects it properly.
@Module({
  imports: [
    BymaxCacheModule.forRoot({
      connection: { url: config.getOrThrow<string>('REDIS_URL') },
      namespace: 'my-app'
    }),
    BymaxCacheAdminModule.forRoot({
      scopes: [
        {
          id: 'cache',
          label: 'Application cache',
          pattern: 'my-app:*',
          isReadable: true,
          origin: "the application's own namespace, written through the typed API"
        },
        {
          id: 'auth',
          label: 'Authentication',
          pattern: 'auth:*',
          isReadable: false,
          origin:
            'written by another library through the un-namespaced client, so it sits at Redis ' +
            'root. Values are refused: this keyspace holds session records.'
        }
      ]
    })
  ]
})
export class AppModule {}
```

```ts
constructor(
  @Inject(CacheStatusService) private readonly status: CacheStatusService,
  @Inject(CacheAdminService) private readonly admin: CacheAdminService
) {}

await this.status.health()   // { status: 'up', latencyMs: 3, mode, isScanSupported, degradedAboveMs }
await this.status.stats()    // parsed INFO
this.status.config()         // resolved wiring, connection URL withheld
this.admin.listScopes()      // never touches the connection
await this.admin.listKeys('cache', { includeSize: true })
await this.admin.revealValue('auth', 'auth:sess:1')  // { status: 'withheld', origin }
```

### Options

| Option              | Type                    | Default | Description                                                                                                 |
| ------------------- | ----------------------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `scopes`            | `readonly CacheScope[]` | —       | The keyspaces this deployment exposes; required                                                             |
| `degradedAboveMs`   | `number`                | `250`   | Probe latency above which `health()` reports `degraded`                                                     |
| `probeTimeoutMs`    | `number`                | `2000`  | How long `health()` waits for `PING` before reporting `down`                                                |
| `auditTimeoutMs`    | `number`                | `5000`  | How long the audit sink may take to record an event before the call is refused with `cache.audit_failed`    |
| `scanLimit`         | `number`                | `500`   | Entries one `listKeys` page may carry (a page can slightly exceed it)                                       |
| `scanRoundsLimit`   | `number`                | `100`   | `SCAN` round trips one `listKeys` request makes before it returns a cursor (a whole number, 1 to 10 000)    |
| `commandBatchLimit` | `number`                | `100`   | Commands in one pipeline batch                                                                              |
| `revealLimit`       | `number`                | `200`   | Members or fields `revealValue` returns before `isComplete` is `false`                                      |
| `revealStringLimit` | `number`                | `4096`  | UTF-16 units of a string value `revealValue` returns; a surrogate pair is never split                       |
| `audit`             | `ICacheAdminAuditSink`  | —       | Receives one event per reveal; when set, `revealValue` needs an actor and refuses a reveal it cannot record |
| `isGlobal`          | `boolean`               | `false` | Register the admin module globally. The cache module's default is `true`                                    |

Every threshold must be a positive integer; one that is not fails the boot with `cache.invalid_scope`. `CacheAdminService` also has `listScopes()` and `describeKey(scope, key)`, which returns a key's type, TTL and whether its value is readable, without the value.

The library owns the mechanism (validating the allowlist, scanning against it, describing keys, withholding values). The application owns which keyspaces exist, their `origin` text, the routes and the guards.

### Scopes

A scope pattern is a literal prefix, optionally ending in `*`: `auth:*`, `my-app:*` and exact keys are accepted; `app:*:v1`, `*`, `a?b` and `a[bc]` are refused at wiring. Key membership is therefore exact: a caller names a key and the library checks it against the named scope by prefix, never with a glob matcher.

`isReadable: false` withholds the value only. Scopes may overlap, and deny wins: a key is revealed only when every scope whose pattern matches it is readable, so naming `app:*` does not reach a key under a withheld `app:secrets:*`. A key matched by a withheld scope is withheld whichever scope names it; its name can still be listed. Listing, types, TTLs and sizes stay available, and the refusal is returned before the value is read. A withheld value is not an authorization failure, since the deployment declared the keyspace unreadable at wiring and no credential changes that, so do not serve it as `403`.

Readings that would carry two meanings are unions, not nullables: `maxmemory` is `unbounded | limited | unreported`, a TTL is `expiring | persistent | missing`, `aofEnabled` is `boolean | null`, and health is `{ up | degraded, latencyMs } | { down, reason, code }`. `mode`, `isScanSupported` and `degradedAboveMs` sit outside the health union.

### Filtering, counting and the keyspace report

`listKeys(scope, { type, expiry })` narrows a page by Redis type (`string`, `hash`, `list`, `set`, `zset`, `stream`) and by expiry (`expiring`, `persistent`). The filters are typed `KeyTypeFilter`, `KeyExpiryFilter` and `KeyspaceFilters`, and `countKeys` takes `CountKeysOptions`. The page reports `scannedCount` and the `filters` it applied; an unknown filter value fails with `cache.invalid_query`, and the error never echoes what was passed. `countKeys(scope, { cursor, type })` counts the keys of a scope within the scan round bound of a listing and returns a `ScopeCount`. **It counts keys of a scope with `isReadable: false` too**: a count is not a value, but it is a fact about that keyspace, so keep `/admin` for platform operators. `stats()` reports `keyspace` per database (`KeyspaceDatabase`), and `config()` reports the connection's database and the admin limits plus whether reveals are audited.

### Auditing reveals

With `audit: { record(event) }` configured, `revealValue(scope, key, { actor: { id, tenantId? } })` requires the actor and records one `CacheAdminAuditEvent` per reveal: who, which scope and key, and the outcome (`revealed`, `withheld` or `missing`). The event never carries the value. A reveal the sink cannot record is **not returned**: the call fails with `cache.audit_failed` (503) and the value is discarded; a call without an actor, with an actor `id` that is not a non-empty string, or with a `tenantId` that is present and not a string fails with `cache.audit_actor_required` (400). A sink that does not answer within `auditTimeoutMs` (5000 ms by default) counts as one that cannot record: a revealed value is discarded and the call fails with `cache.audit_failed`. Withheld and missing outcomes do not fail on a sink error. The actor `id` is stored by your sink, so use an opaque identifier, not an email address. The context is a `CacheAdminRevealContext` holding a `CacheAdminActor`. Without a sink the call behaves as before and the context is ignored.

### Keys on another Redis

A scope may name the connection its keys live on: `{ ..., connection: BILLING_REDIS, connectionLabel: 'billing' }`, where `connection` is an injection token of a provider with `getClient()` and `connectionLabel` is the name of up to 64 characters that `health`, `stats` and `config` take. The token is resolved once at startup and a token that resolves to nothing usable fails the boot with `cache.invalid_scope`. Deny rules only compete with scopes on the same connection. `listScopes()` returns `ListedScope[]`, each with a `connectionId` (`'default'` for the cache module's own connection) and never the token. `health('billing')`, `stats('billing')` and `config('billing')` read that connection; an unknown label fails with `cache.scope_not_found` before any command, and a scan on a dedicated connection that is a cluster fails with `cache.unsupported_in_cluster`. The endpoint of a dedicated connection is reported withheld.

### Reading a value: `revealed` / `withheld` / `missing`

`revealValue()` answers with a discriminated union, because "I may not tell you" and "there is nothing here" are different answers.

```ts
import type { CacheAdminService } from '@bymax-one/nest-cache/admin'

async function describeValue(admin: CacheAdminService, scope: string, key: string) {
  const result = await admin.revealValue(scope, key)

  switch (result.status) {
    case 'revealed':
      // `result.type` is the Redis type; `result.value` is shaped by it.
      return { type: result.type, value: result.value }
    case 'withheld':
      // The scope declares `isReadable: false`. `origin` explains why, verbatim.
      // Listing, types, TTLs and sizes for this key remain available.
      return { refusedBecause: result.origin }
    case 'missing':
      return { gone: true }
  }
}
```

The revealed value is shaped by the key's type:

| `value.kind`  | Shape                              | Notes                                                                                    |
| ------------- | ---------------------------------- | ---------------------------------------------------------------------------------------- |
| `string`      | `{ value: string }`                | Truncated to `revealStringLimit`                                                         |
| `hash`        | `{ fields: { field, value }[] }`   | `field`, matching Redis's own vocabulary (`HSET key field value`)                        |
| `members`     | `{ members: string[] }`            | **Sets and lists both.** The enclosing `type` says which — see the ordering caveat below |
| `scored`      | `{ members: { member, score }[] }` | Sorted sets. `score` is a **string**: parsing to a number would round large integers     |
| `unsupported` | `{ type: RedisKeyType }`           | Streams and module types — says so, rather than returning an empty value                 |

Every arm except `unsupported` carries `isComplete`; `false` means the value was cut.

A reveal reads only a bounded part of a value, however large the value is: a string with one `GETRANGE` of four bytes per
character of `revealStringLimit`, a hash or a set with `HSCAN` or `SSCAN` followed until one more than `revealLimit` entries
were seen (a bounded number of calls, after which the value is reported incomplete, as it is when a page cannot be read), a list and a sorted set with a range of
`revealLimit`. The entries of a large set or hash come in the server's scan order, which can differ from the order
`SMEMBERS` or `HGETALL` gives; none of these orders is documented by Redis. A hash, set, list or sorted set
that is gone by the time it is read, deleted or expired after its type was asked, is reported `missing`, as for a string. A reply of a shape that cannot be read, for a scan page or a sorted-set range, is never reported as everything there is: the value comes back incomplete.

> [!IMPORTANT]
> **List order is meaningful; set order is not**, and both arrive in the same `members` array. Sort for display only when `type === 'set'`.

### Costs

- `sampledCount` / `sampledBytes` are sums over a capped `SCAN`, not measurements of the keyspace; `isComplete` is the fact.
- A request makes at most `scanRoundsLimit` `SCAN` round trips. A scope that matches few keys never reaches `scanLimit`, so the page can come back incomplete and even empty, with `cursor` set: continue with `listKeys(scopeId, { cursor })`. A caller that loops until `isComplete` makes at most `scanRoundsLimit` round trips per request, and the whole walk still ends, because `SCAN` guarantees it. With the keyspace unchanged between calls no key is returned twice; while keys are being written `SCAN` can return a key more than once, so treat the pages as a sample and deduplicate if it matters.
- A page may carry slightly more than `scanLimit` entries: `SCAN` returns whole batches, so the limit stops the loop rather than trimming the result.
- Sizing is opt-in (`includeSize`), and every pipeline batch is bounded in commands, not keys, because a large pipeline blocks the single-threaded server for the whole burst.
- The config payload carries a connection's host, port and a TLS flag, never its URL or credentials.
- `mem_fragmentation_ratio` is reported raw; turning it into a verdict is deployment policy.

### Cluster

Every scan-based operation throws `UNSUPPORTED_IN_CLUSTER`, inherited from `CacheService.getClient()` rather than restated. `isScanSupported` travels on the health payload so a console never has to re-derive that rule from `mode`.

---

## 🧹 Scoped removal (`/admin-actions`)

`BymaxCacheAdminActionsModule` removes keys on behalf of an operator, inside the scopes your `/admin` configuration declares. It is **not global by default** and needs `BymaxCacheAdminModule` registered (with `isGlobal: true`, or imported beside it), because it takes its scopes, their connections and the `auditTimeoutMs` from there.

A scope allows removal only when it declares `isWritable: true`. The flag is independent of `isReadable`: a scope can be readable and not writable, writable and withheld, or both. Omitting it means **not writable**.

```ts
import { Module } from '@nestjs/common'
import { BymaxCacheAdminModule } from '@bymax-one/nest-cache/admin'
import { BymaxCacheAdminActionsModule } from '@bymax-one/nest-cache/admin-actions'

@Module({
  imports: [
    BymaxCacheAdminModule.forRoot({
      isGlobal: true,
      scopes: [
        {
          id: 'catalog',
          label: 'Catalog',
          pattern: 'catalog:*',
          isReadable: true,
          isWritable: true,
          origin: 'Product pages rebuilt on demand'
        },
        {
          id: 'sessions',
          label: 'Sessions',
          pattern: 'session:*',
          isReadable: false,
          origin: 'Written by the auth library'
        }
      ]
    }),
    BymaxCacheAdminActionsModule.forRoot({
      audit: { record: async (event) => await saveAuditRow(event) }
    })
  ]
})
export class AdminModule {}
```

`audit` is **required**: a removal is audited or it does not happen. Without a sink the module refuses to boot with `cache.audit_unavailable` (503).

```ts
await actions.deleteKey('catalog', 'catalog:42', { actor: { id: 'op-7' } })
const page = await actions.invalidatePrefix(
  'catalog',
  { subPrefix: 'featured:' },
  { actor: { id: 'op-7' } }
)
// page: { scopeId, prefix, removedCount, skippedCount, isComplete, cursor, isDryRun }
```

- **Audited before it writes.** The `requested` event (`CacheAdminRemovalEvent`, `phase: 'requested'`) is recorded first; a sink that throws or does not answer within `auditTimeoutMs` ends the call with `cache.audit_failed` (503) and removes nothing. A `completed` event with the counts follows a removal that ran (not a dry run); its failure is logged with fixed text and never undoes the removal. A real run that ends in an error after `requested` records one `failed` event instead (`phase: 'failed'`, `removedCount` so far, `reason: 'removal_failed'`, never the error) and rethrows the original error; a sink that fails on it is logged and changes nothing. A call refused before the `requested` event (no audit sink, no actor, a scope that is unknown or not writable, an ill-formed key, a key outside the scope, a connection that cannot be resolved, or a key a protected scope vetoes) records no event: the audit trail holds the removals that were attempted, not the refusals. A key that was not there answers `status: 'missing'` and is audited too. The actor is required, as for a reveal.
- **Bounded.** `invalidatePrefix` runs at most `invalidateRoundsLimit` `SCAN` rounds (default 100, at most 10 000) per call and sends `UNLINK` in batches of at most `unlinkBatchLimit` keys (default 100, at most 10 000). When the page is not `isComplete`, call again with `cursor`. Each call is audited as a request of its own.
- **No key-prefixing client.** A removal on a connection whose client was built with an ioredis `keyPrefix` is refused with `INVALID_SCOPE` (`details.reason: 'connection_has_key_prefix'`): `SCAN` lists the stored names and `UNLINK` would prefix each of them a second time, so it would delete a different key than the one listed. The read-only `./admin` refuses such a client the same way, for the same reason. Give the scope a client without `keyPrefix`.
- **`subPrefix`** narrows a prefix scope to a region inside it (1–256 characters, no `*`, `?`, `[`, `]` or `\`). The scope's prefix and the `subPrefix` are glob-escaped in the `MATCH` pattern, so neither widens the match.
- **Deny wins, on every connection.** A key is removed only when every scope that covers it is writable, whichever connection that scope names. Two connections can reach one Redis server and database through separate clients, which the library cannot detect, so a non-writable scope vetoes the key everywhere. Setting `areConnectionsDisjoint: true` on the module asserts that no two providers reach the same Redis server and database; a key is then vetoed only by a scope on the same provider or client. If that is false, a key a non-writable scope protects becomes deletable through a writable scope on the other provider. Naming `app:*` does not reach a key under a non-writable `app:secrets:*`; such keys are counted in `skippedCount` and left in place. A dry run (`isDryRun: true`) reports the same counts and sends no write; it is audited too.
- **Connections.** A scope that names its own connection is removed on that connection; one that cannot be resolved fails like `/admin` does (`cache.invalid_scope`), and nothing falls back to the default client. A Redis Cluster connection fails with `cache.unsupported_in_cluster`.
- **Warnings.** Invalidating a scope that another library also writes to — sessions, one-time codes, idempotency claims — removes that library's state. Declare `isWritable` only for keyspaces the application may lose without harm, and put the routes behind your own guard.

`describeConfig()` returns the limits and the ids of the writable scopes. A custom audit sink that read `event.key` and `event.outcome` must now narrow `CacheAdminAuditEvent` on `action`: the type is a union of `CacheAdminRevealEvent` and `CacheAdminRemovalEvent`.

---

## 🔁 Idempotency store (`/idempotency`)

`RedisIdempotencyStore` implements `IIdempotencyStore` from `@bymax-one/nest-core`, so an application can keep the claims and answers of HTTP idempotency keys in the Redis it already uses for the cache. The subpath needs `@bymax-one/nest-core` `^1.8.4` for the types only, so the bundle holds no runtime reference to it. You bind the store to core's token yourself:

```ts
import { BYMAX_IDEMPOTENCY_STORE } from '@bymax-one/nest-core/idempotency'
import { RedisIdempotencyStore } from '@bymax-one/nest-cache/idempotency'

@Module({
  providers: [
    RedisIdempotencyStore,
    { provide: BYMAX_IDEMPOTENCY_STORE, useExisting: RedisIdempotencyStore }
  ],
  exports: [BYMAX_IDEMPOTENCY_STORE]
})
export class IdempotencyModule {}
```

Import `IdempotencyModule` in the module that declares the `@Idempotent` controllers.

How it stores and answers:

- A claim is one hash under `<namespace>:idem:<key>`. The key arrives already hashed (64 lower-case hexadecimal characters, a SHA-256, per the port) and is not hashed again. `begin` is one atomic script (claim with a lease, or return the held record); `complete` and `release` are one compare-and-set script each on the token `begin` returned. All three touch a single key and run on the primary.
- `complete` and `release` act only on an in-progress claim held by the token; they answer `false` after expiry, after a takeover and after a completion. The token never leaves the store in a record.
- The stored body is opaque text, stored as UTF-8; an empty body and an absent body stay different. The size bounds belong to `@bymax-one/nest-core`; this store does not bound the body.
- `leaseSeconds` and `ttlSeconds` must be integers from 1 to 2,147,483,647; anything else is refused with `cache.invalid_options` before a command is sent.
- `begin` refuses a fingerprint that is not a non-empty string, and `complete` refuses a status that is not an integer from 100 to 599 and headers that do not serialise to a JSON object of strings, each with `cache.invalid_options` before a command is sent.
- Every failure rejects, so a caller that fails closed never replays a doubtful answer: an outage and a timeout reject with the connection and script errors the rest of the library uses. The `cause` is the one difference: where there is one, it is a new `Error` whose `message` is the reply code alone (`OOM`, `NOPERM`) or `driver error` when there is no reply code (a timeout, an offline connection), not `OOM (server error text withheld)`. Match it with equality, `error.cause.message === 'OOM'`; `startsWith('OOM ')` is `false` on it. A stored value that `begin` cannot read as a record rejects with `cache.deserialization_failed`, never as a claim and never as a replay. Nothing from the key, the token or the body appears in an error, a log or a metric label.
- As its own guard, `complete` also refuses a serialised header map over 65,536 bytes, with `cache.invalid_options`. That refusal happens before any write, so the claim stays `in_progress` until its lease ends and a retry in that window is told the request is in progress. A rejected `complete` is never released by this store. A connection error is different: it can arrive after the write (a lost reply), so a retry may find the completed record and replay it, or find the claim still `in_progress`.
- A key that `begin` refuses as unreadable stays blocked until an operator deletes it or it expires.
- If a client resends `begin` after a lost reply, the second call finds the key held and answers `claimed: false` with the in-progress record: it never gets a second claim, and the first claim stays orphaned until its lease ends.

Durability limits, the same as for any Redis-backed lock:

- An eviction policy other than `noeviction` can drop a claim under memory pressure.
- `FLUSHDB`, `FLUSHALL` and `CacheService.flushNamespace()` remove claims, because they live in the namespace.
- A failover with asynchronous replication can lose a claim the old primary acknowledged.
- The lease must outlive the longest handler, downstream timeouts included. A shorter lease lets the claim expire while the work runs, so the key can be claimed again and run in parallel.
- A claim orphaned by a resend lasts until its lease ends.

---

## 🏭 Running in production

What the library bounds by default, what it leaves to you, and what you see when Redis misbehaves.

**Bounded by default**

| What                                    | Default                                                          | Option                                      |
| --------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------- |
| Opening the connection                  | `10 000` ms                                                      | `connection.connectTimeout` (minimum `100`) |
| One command                             | `5 000` ms                                                       | `connection.commandTimeout`                 |
| Retries of one command                  | `3`                                                              | `connection.maxRetriesPerRequest`           |
| Reconnect delay                         | `50` ms per attempt, capped at `2 000` ms                        | `connection.retryStrategy`                  |
| Half-open connection probe              | `30 000` ms                                                      | `connection.keepAlive`                      |
| Graceful `quit()` before a forced close | `5 000` ms                                                       | `shutdownTimeoutMs` (minimum `100`)         |
| A reveal of one value in `/admin`       | `revealStringLimit` characters, a bounded number of `SCAN` calls | see Administration surface                  |

**Not bounded by the library, so bound it yourself**

- The size of a value you `set`, a key or id you build, the number of entries in one `pipeline`, and the size of a Pub/Sub message. An array passed to `mget`, `mset` or `delMany` may be of any length: it goes to Redis in parts of at most 10 000 arguments, because a call that spreads more than about 125 000 arguments overflows the call stack (measured in Node). `mget` and `delMany` send the parts one after the other, `delMany` adding up what each removed; `mset` sends them inside one `MULTI`/`EXEC`, so a write of more than 5 000 entries is applied all at once, as a shorter one is, and in Cluster mode its keys must share one slot, as for any multi-key command. If the server refuses one of the queued parts (an out-of-memory refusal, say), `mset` rejects with the driver's own error, with no library code and no `cause`; a timeout or an offline connection is the usual `cache.command_timeout` or `cache.connection_lost`. For a value the only limit is Redis's own (512 MB). For a Pub/Sub message the limit that bites first is the subscriber's `client-output-buffer-limit pubsub` (32 MB hard by default): a 64 MB message published with the defaults was not delivered to its subscriber (measured end to end in the QA gate of 1.2.25). A caller that accepts these from untrusted input validates them first.
- Pub/Sub handler concurrency and the number of messages waiting for a slot. Without `pubsubMaxConcurrentHandlers` and `pubsubMaxQueuedMessages`, a handler slower than the publish rate lets the work in flight grow without limit, and with it memory. A starting point, chosen by judgement and not by measurement, is `pubsubMaxConcurrentHandlers: 256` and `pubsubMaxQueuedMessages: 10000`. Memory held is about the executions in flight times the size of one decoded message and of what the handler keeps for it, plus the messages waiting times the size of one raw payload (a message is decoded only when it gets a slot); size both numbers from your own message size and your memory budget. A message that finds no room is dropped and reported through `events.onEvent`: the first drop is reported at once, and the drops that follow are summed into one event per 10 seconds, with a `dropped` count (measured by hand in the QA gate of 1.2.25, not pinned by a spec, with the pair above and a burst of 12 000 messages: 10 256 ran, 2 events were reported, the first at once and one about 10 s later with `dropped: 1743`, 1 744 drops in all; see Pub/Sub).
- A handler that never settles keeps its slot for good: there is no per-handler timeout.

**When Redis is down, slow or flapping**

- A command a library service sends that waits longer than `commandTimeout` rejects with `cache.command_timeout` (503) (the raw client from `getClient()` rejects with the driver's own error, but `pipeline().exec()` does not reject: it resolves with one `[error]` entry per command and no value, so check each entry; measured in the QA gate of 1.2.25 with a frozen Redis and `commandTimeout: 1000`, `exec()` resolved after 1 002 ms with `Command timed out` in each entry and a raw `get` rejected after 1 001 ms); with the default `enableOfflineQueue: false`, a command issued while the connection is down rejects at once with `cache.connection_lost` (`details.reason: 'offline'`, 503). Both are transient and carry the driver's error on `cause`, never in `details` (the idempotency store replaces that `cause`, see its section).
- A client that does not become ready at boot fails the boot with `cache.connection_failed` (503). A stopped Redis refuses the connection and fails it at once (3 ms in the QA gate of 1.2.25). A frozen one fails at whichever comes first of `connectTimeout` and the first handshake command exceeding `commandTimeout`: with the defaults that is `commandTimeout`, about 5 s (measured: 5 005 ms), before `connectTimeout`'s 10 s; with a `connectTimeout` below `commandTimeout` it is `connectTimeout` (measured: 1 504 ms with `connectTimeout: 1500`); a call after that failure rejects with the same code (`details.reason: 'boot_failed'`) and opens no client.
- A flapping connection reconnects with the capped backoff above. Commands in flight when it drops are the driver's: they reject, or are retried up to `maxRetriesPerRequest` times.

**Shutdown**

`onApplicationShutdown` closes the connections. A live client is asked to `quit()` and is forced closed after `shutdownTimeoutMs`; a client that is down is released without waiting. A command the library finds still waiting on the client, or on a cluster's nodes, when it closes rejects with `cache.connection_lost` (`details.reason: 'shutdown'`). A call made after shutdown began rejects with the same code.

**What the library keeps in Redis**

Nothing of its own: every key is one you built through the key builder, and Pub/Sub channels are a separate namespace from keys. A key you choose cannot collide with a structure the library keeps, because it keeps none. Two keys of yours can still collide with each other under the default `keyEscaping: 'legacy'`; set `'strict'` (see Key Namespacing).

---

## 🏗️ Architecture

The package runs **inside** your NestJS application as a dynamic module, not as a separate service: `CacheService` and `PubSubService` sit on a `ConnectionManager` (the Pub/Sub subscriber connection is created lazily), `ScriptManagerService` runs scripts with `EVALSHA` and a `NOSCRIPT` fallback, and `KeyBuilder` composes every key and channel as `{namespace}{sep}{prefix}{sep}{id}`.

Both consumer-facing contracts are optional: omit `serializer` and you get `JsonSerializer`; omit `events.onEvent` and connection events are simply not forwarded anywhere.

DI tokens are `Symbol`s (`BYMAX_CACHE_OPTIONS`, `BYMAX_CACHE_CONNECTION`, `BYMAX_CACHE_SCRIPT_REGISTRY`, `BYMAX_CACHE_EVENTS`, `BYMAX_CACHE_SERIALIZER`, `BYMAX_CACHE_KEY_BUILDER`); all providers are singletons. The module is built with `ConfigurableModuleBuilder` and registers globally by default via the `isGlobal` extra (which sets `DynamicModule.global`) — there is no `@Global()` decorator.

---

## 🚦 Rate-limit store (`/rate-limit`)

`RedisRateLimitStore` implements `IRateLimitStore` from `@bymax-one/nest-core`, so a rate limiter can keep its counters and blocks in the Redis the application already uses for the cache. It is a **store**, not a limiter: it holds counters and blocks and decides no policy. The subpath needs `@bymax-one/nest-core` `^1.8.4` for the types only, so the bundle holds no runtime reference to it. You bind the store to core's token yourself:

```ts
import { BYMAX_RATE_LIMIT_STORE } from '@bymax-one/nest-core/rate-limit'
import { RedisRateLimitStore } from '@bymax-one/nest-cache/rate-limit'

@Module({
  providers: [
    RedisRateLimitStore,
    { provide: BYMAX_RATE_LIMIT_STORE, useExisting: RedisRateLimitStore }
  ],
  exports: [BYMAX_RATE_LIMIT_STORE]
})
export class RateLimitModule {}
```

How it stores and answers:

- A limiter key is two keys under `<namespace>:rl:{<key>}:h` (the counter) and `<namespace>:rl:{<key>}:b` (the block marker). The key arrives already hashed (64 lower-case hexadecimal characters) and is not hashed again. The braces are a Redis Cluster hash tag: both keys land in one slot, so one script touches both on a cluster.
- `hit` is one atomic script. The first hit of a window opens it for `windowMs`; later hits count inside it and never move its end. Hit number `limit` is allowed and the next is refused (`isBlocked: true`). With `blockMs > 0`, a refusal also sets a block that lasts `max(blockMs, time left in the window)`. While a block holds, a hit counts nothing and extends nothing, and answers the block's remaining time in `blockResetMs`. With `blockMs` of `0` a refused key is allowed again when its window ends.
- A counter that has lost its expiry (a `SET` over it, a restore) gets one on its next hit, so a limit cannot become permanent.
- `clear` removes the counter and the block in one script and answers whether anything was removed.
- `windowMs` and `limit` must be integers from 1 to 2,147,483,647 and `blockMs` an integer from 0 to 2,147,483,647; the key must be 64 lower-case hexadecimal characters. Anything else is refused with `cache.invalid_options` before a command is sent.
- The namespace must not contain `{` or `}`: the constructor refuses it with `cache.invalid_options`, because a brace there would change the hash tag.
- Every failure rejects; the store never answers "allowed" on a doubtful reply. What the request then gets follows core's `failMode`: `'open'` lets it through and `'closed'` answers 503. An outage and a timeout reject with the connection and script errors the rest of the library uses, and the `cause` is replaced by the reply code alone, or `driver error`. Nothing from the key appears in an error.
- `events.onOperation` receives `rateLimitHit` for a `hit` and `rateLimitClear` for a `clear` that reaches Redis (an argument refused beforehand reports nothing), each with `ok` or `error`, so a rate-limit call is told apart from any other script run. Neither is reported as `eval`.
- The subpath also exports `RATE_LIMIT_HIT_SCRIPT` (the name of the registered count script), `RATE_LIMIT_KEY_PREFIX` (`rl`) and `RATE_LIMIT_SCOPE_ID` (`rate-limit`).
- `rateLimitScope(keyBuilder)` returns a `CacheScope` for `./admin` that lists the counters and blocks (read-only; the keys are digests and the values are counts).

Durability limits, the same as for any Redis-backed counter:

- An eviction policy other than `noeviction` can drop a counter or a block under memory pressure, which lets a limited key through.
- `FLUSHDB`, `FLUSHALL` and `CacheService.flushNamespace()` reset every limit, because the keys live in the namespace.
- A failover with asynchronous replication can lose hits the old primary acknowledged.

---

## 🧭 Capabilities (`BymaxCoreModule`)

`BymaxCacheModule` registers `CacheCapabilitiesContributor`, so a host that runs `BymaxCoreModule` with
`capabilities: { enabled: true }` learns what this package provides. `@bymax-one/nest-core` is not a
dependency of this package: the contract is declared locally and a spec holds it to the real one.

The list is closed and always reported. Each name is enabled or not from the options, and none is public:

| Name             | Enabled when           |
| ---------------- | ---------------------- |
| `cache`          | always                 |
| `cache.cluster`  | `mode` is `'cluster'`  |
| `cache.sentinel` | `mode` is `'sentinel'` |
| `cache.events`   | `events` is set        |

The `./admin`, `./observability`, `./rate-limit` and `./idempotency` subpaths are imported by the host and
not configured through the module, so the root cannot observe them and does not report them. `BYMAX_CACHE_CAPABILITIES`
exports the names, and `CacheCapabilityEntry`, `CacheCapabilityContribution` and `CacheCapabilityContributor` type the contribution.

---

## 🔐 Security Model

A cache sits between your application and every value it has ever computed, so the security posture is about two things: one tenant's data never being reachable from another tenant's key, and a hostile or corrupt payload never being handed back as a valid object.

### Namespace isolation is structural

Every key and every Pub/Sub channel is composed through `KeyBuilder`, which prepends `{namespace}{separator}` before the command reaches Redis. With fixed literals, `CacheService.get('user-profile', '42')` reads `app:user-profile:42` — there is no code path through the typed API that emits a bare key. The namespace is the isolation boundary; the library does not constrain `prefix` and `id` beyond non-emptiness.

The namespace is validated at module bootstrap, not at call time: an empty or whitespace-only namespace, one containing the key separator, or one containing a glob metacharacter fails with `INVALID_NAMESPACE`, and an empty `prefix` or `id` at the call site fails with `INVALID_KEY` before any command is sent. A namespace containing the separator is rejected because `namespace: 'a:b'` and `namespace: 'a'` with prefix `b` would resolve to the same keyspace.

The same collision exists below the namespace: under `keyEscaping: 'legacy'` (the default) `prefix` and `id` are validated only for emptiness, so `build('a', 'b:c')` and `build('a:b', 'c')` both give `app:a:b:c`, and a glob metacharacter in `prefix` widens `keys()` / `scan()` within the namespace. Set `keyEscaping: 'strict'` and the composition is injective: no two distinct `(prefix, id)` tuples share a key, and a `prefix` is always a literal. See Key Namespacing for what changes when you switch.

### Deserialization fails closed

`JsonSerializer.deserialize` throws `CacheException(DESERIALIZATION_FAILED)` on any payload that is not valid JSON; it never returns `undefined` or a partial object. It does not check valid JSON against `T`, so validate the shape of untrusted data in your application. The same contract is required of any custom `ISerializer`. Serialization is symmetric: a top-level `undefined`, function or `symbol` is rejected up front, because `JSON.stringify` returns `undefined` for those without throwing; so is a value whose `toJSON` returns `undefined`, and a custom serializer's `serialize` that returns anything but a string, on every write (`set`, `setNx`, `mset`, `hset`, `publish`).

### Secrets stay out of error payloads

Error `details` are built to be safe to log:

- A malformed `connection.url` throws `CONNECTION_FAILED` with `reason: 'invalid connection.url'` — the URL is omitted, because it may embed a password.
- `SERIALIZATION_FAILED` carries a fixed `error` text, never the encoder's message or the value being encoded. The encoder's own error is on `cause`.
- `DESERIALIZATION_FAILED` carries a fixed `error` text and the `length` of the stored value, and nothing from its content — not a preview, not the parser's message, which quotes the start of its input. The exception is an `HttpException`, so a default Nest filter sends `details` to the HTTP client; a cached record holding PII or a token must never reach it.
- `SCRIPT_EXECUTION_FAILED` and `CONNECTION_FAILED` carry a fixed `error` text and no driver message: a Lua `error()` or a failing command can quote its arguments, and a connection error names the host and port. `cause` holds the error, and is never part of the response body. Do not forward it to an HTTP client.
- A driver error the library hands on (a rejection, a `cause`, the `error` event) has no `command` property, and of a server reply only the reply code is kept: `OOM (server error text withheld)` (the idempotency store's `cause` is the bare code, see its section). An error a command on `getClient()` rejects with, one from a `pipeline().exec()` result or given to your own `reconnectOnError` is the driver's own and is not rewritten: what your code does with it is its own responsibility.
- `details` also carries values the caller supplied at the call, echoed back as given: the key in `KEY_NOT_IN_SCOPE`, the `scopeId` in `SCOPE_NOT_FOUND` and `KEY_NOT_IN_SCOPE`, and the script `name` in `SCRIPT_NOT_REGISTERED` and `SCRIPT_EXECUTION_FAILED`. A value the host configured is never echoed, whichever option holds it: a refusal names the option (by position for a scope field, as in `scopes[1].pattern`), and `details.received` is the value's type, or the number itself when it is a finite number, so a token pasted into the wrong option stays out of logs. That holds for `INVALID_OPTIONS`, for `INVALID_NAMESPACE` (`namespace`, `keySeparator`, `keyEscaping`) and for `INVALID_SCOPE` (the scopes and the thresholds of `./admin`); a value of the wrong type is refused the same way, never with a raw `TypeError`. The caller-supplied values reach the principal who sent them. A host that forwards `details` to a different principal than the caller should not forward these.

### Destructive operations are guarded in production

`flushNamespace()` throws `CacheException(FLUSH_DISABLED_IN_PRODUCTION)` when `NODE_ENV` is `production` (trimmed, any letter case; `prod` is not production) unless `allowFlushInProduction` is explicitly set. When it does run, it iterates with `SCAN` scoped to `{namespace}{separator}*` and removes keys with `UNLINK` (asynchronous reclaim), so it neither touches another namespace nor blocks the server on a large keyset.

### Lua scripts are registered, never interpolated

Scripts are declared up front (through `options.scripts` or `ScriptManagerService.register(name, lua)`) and executed by name: a call site passes `eval(scriptName, keys, args)` and cannot pass a script body. Keys are namespaced before execution and arguments arrive as `ARGV[]`, which Lua treats as data. Standalone and Sentinel use `EVALSHA` with a `NOSCRIPT` reload-and-retry; Cluster sends the full body via `EVAL`, because `EVALSHA` routes by key slot. The keys and the arguments together may not exceed 25 000: a call with more is refused with `cache.script_execution_failed` (`details.reason: 'too many keys and arguments'`, `details.max`) before any command is sent.

### The namespace cannot widen a destructive pattern

`validateOptions` rejects a namespace containing a Redis glob metacharacter (`*`, `?`, `[`, `\`), because the namespace is composed into `flushNamespace()`'s match pattern: `*` and `?` widen it into other keyspaces, `\` escapes into a different one while sparing its own keys, and `[` opens a class that never closes, so the flush matches nothing and reports success. `]` is accepted, since an unpaired one is a literal. This matters most when the namespace is derived from input, such as a tenant slug.

### Cluster mode refuses commands it cannot honor safely

`scan()`, `keys()`, `flushNamespace()`, and `getClient()` throw `UNSUPPORTED_IN_CLUSTER` under `mode: 'cluster'` rather than silently operating on one node. `KEYS` carries no key, so the cluster client sends it to a single node and the reply would list only that node's share of the keyspace. A partial flush that reports success is worse than an error.

### Security Checklist

When integrating `@bymax-one/nest-cache` in production, verify each of the following:

- `namespace` is distinct per tenant or per application — it is the isolation boundary, and a shared value makes every other guarantee moot
- `allowFlushInProduction` stays unset; if it is on, the reason belongs in a security review
- `getClient()` and `pipeline()` call sites are audited — they are the only paths that bypass namespacing
- `keyEscaping: 'strict'` is set, so a separator inside `prefix` or `id` cannot collide two keys and a glob character in `prefix` cannot widen `keys()` / `scan()`; under the default `'legacy'`, `prefix` and `id` that derive from untrusted input must be rejected or escaped by the caller (`KeyBuilder.escapePart`)
- Connection credentials come from the environment (`config.getOrThrow('REDIS_URL')`), never from a URL literal in module options in source control
- `rediss://` (or an explicit `connection.tls`) is used for any Redis reachable off-host
- Values that must not be readable by whoever can read Redis are encrypted by the application (or a custom `ISerializer`) before they are cached — the library stores what you hand it
- Cached entries carry a TTL sized to your data-retention policy; namespacing bounds who can read an entry, not how long it exists
- Custom `ISerializer` implementations throw on malformed input rather than returning a fallback value
- If `/admin` is wired, its routes are behind the application's own authorization — the library validates scopes and withholds values, it does not authenticate anyone
- Any admin scope whose keyspace holds credentials is declared `isReadable: false`, and the deployment understands that this withholds the **value only** — listing, types, TTLs and sizes stay visible by design

---

## 🛡️ Security Table

| Layer                 | Implementation                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant Isolation      | Every key and channel is composed by `KeyBuilder`; no bare-key path in the typed API                                                                                                                          |
| Namespace Validation  | An empty, separator-containing or glob-metacharacter namespace is rejected at bootstrap (`INVALID_NAMESPACE`)                                                                                                 |
| Key Validation        | An empty `prefix` or `id` is rejected (`INVALID_KEY`); `keyEscaping: 'strict'` makes the composition injective                                                                                                |
| Admin Scope Allowlist | Scopes are declared at wiring and frozen; a caller names a scope by id and never supplies a pattern                                                                                                           |
| Admin Read-Only       | `/admin` issues no mutating command, enforced by the `check:admin-readonly` build gate                                                                                                                        |
| Deserialization       | A payload that is not valid JSON throws `DESERIALIZATION_FAILED`; valid JSON is not checked against `T`                                                                                                       |
| Error Payloads        | The library puts no connection URL and no stored value in error `details`; a server error is on `cause` as its reply code only, and `cause` can carry more than `details`, so keep it out of client responses |
| Destructive Ops       | `flushNamespace()` is blocked in production unless `allowFlushInProduction`; `SCAN` + `UNLINK`, namespace-scoped                                                                                              |
| Lua Execution         | Scripts are registered by name; call sites pass keys and arguments, never a script body                                                                                                                       |
| Cluster Safety        | `scan`, `keys`, `flushNamespace` and `getClient` throw `UNSUPPORTED_IN_CLUSTER` instead of acting on one node                                                                                                 |
| Transport             | `rediss://` sets TLS on the client; `connection.tls` covers a custom CA or mTLS                                                                                                                               |
| Supply Chain          | Nothing is bundled and every dependency is a peer you pin; published with npm provenance                                                                                                                      |

> [!IMPORTANT]
> The namespace is the isolation boundary. Anything reached through `getClient()` or `pipeline()` sits outside it.

---

## 🧱 Tech Stack

[![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?style=flat-square&logo=nestjs&logoColor=white)](https://nestjs.com)
[![ioredis](https://img.shields.io/badge/ioredis-6-DC382D?style=flat-square&logo=redis&logoColor=white)](https://github.com/redis/ioredis)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Node.js](https://img.shields.io/badge/Node.js-26-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Jest](https://img.shields.io/badge/Jest-30-C21325?style=flat-square&logo=jest)](https://jestjs.io)
[![Stryker](https://img.shields.io/badge/Stryker-Mutation_Testing-red?style=flat-square)](https://stryker-mutator.io)
[![pnpm](https://img.shields.io/badge/pnpm-12-F69220?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io)
[![tsup](https://img.shields.io/badge/tsup-9-orange?style=flat-square)](https://tsup.egoist.dev)

---

## 🧪 Testing & Quality

A cache is consulted on the hot path of every request that touches it, so the suite is held to a bar beyond "it runs" — every behavior is pinned so that a regression **fails a test**.

- ✅ **100% line coverage** — statements, branches, functions, and lines, enforced by `jest.coverage.config.ts` as a pre-publish gate, not a target
- ✅ **100% mutation score** — verified with [Stryker](https://stryker-mutator.io/) at `break: 100` and `ignoreStatic: false`, **0 survived**, and [documented in full](./docs/mutation_testing_results.md)
- ✅ **No real Redis in unit tests** — `ioredis-mock` throughout; e2e tests exercise the wired module through `@nestjs/testing` and Testcontainers against a real Redis for connection lifecycle, Pub/Sub, and Lua scripts
- ✅ **Published-package smoke test** — `scripts/dogfood-smoke-test.mjs` validates exports, tarball shape, and a consumer install before tagging

---

## 📖 API Reference

### `CacheService`

| Group           | Methods                                                |
| --------------- | ------------------------------------------------------ |
| Strings         | `get<T>` · `getRaw` · `set<T>` · `setRaw` · `setNx<T>` |
| Delete / exists | `del` · `delMany` · `exists`                           |
| TTL             | `ttl` · `expire` · `persist`                           |
| Numbers         | `incr` · `decr`                                        |
| Batch           | `mget<T>` · `mset<T>`                                  |
| Hashes          | `hget<T>` · `hset<T>` · `hgetall<T>` · `hdel`          |
| Sets            | `sadd` · `srem` · `smembers` · `sismember` · `scard`   |
| Iteration       | `keys` (avoid in prod) · `scan` (cursor)               |
| Scripts         | `eval`                                                 |
| Escape hatch    | `pipeline` · `getClient`                               |
| Namespace       | `flushNamespace` (prod-guarded)                        |
| Health          | `isHealthy` · `ping` · `info`                          |

**TTLs.** `ttlSeconds` on `set`, `setRaw` and `setNx` is a safe integer of at least `1`; omit it for no expiry. `expire` takes a safe integer, and as in Redis a zero or negative one deletes the key. Anything else throws `INVALID_TTL` before a command is sent.

### `PubSubService`

`publish<T>(channel, message)` · `subscribe<T>(channel, handler)` · `psubscribe<T>(pattern, handler)`

### `ScriptManagerService`

`register(name, lua)` · `load(name)` · `eval(name, keys, args)`

### Errors

`CacheException` (extends `HttpException`) + `CACHE_ERROR_CODES` (namespaced `cache.*`).

### Types, constants and tokens

From `@bymax-one/nest-cache`:

| Export                                                                                          | What it is                                                                                                                              |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `BymaxCacheModuleOptions`, `BymaxCacheModuleAsyncOptions`                                       | The options of `forRoot()` and `forRootAsync()`; the Configuration table lists their fields                                             |
| `BymaxCacheStandaloneConnection`, `BymaxCacheSentinelConnection`, `BymaxCacheClusterConnection` | The `connection`, `sentinel` and `cluster` blocks                                                                                       |
| `RedisOptions`, `ClusterOptions`, `ClusterNode`, `SentinelAddress`                              | The ioredis option types the blocks above refer to, re-exported                                                                         |
| `ResolvedOptions`                                                                               | The shape injected under `BYMAX_CACHE_OPTIONS`, with every default applied                                                              |
| `IPubSubHandler`, `IPubSubPatternHandler`, `Unsubscribe`                                        | The handler signatures and the function `subscribe` / `psubscribe` return                                                               |
| `CACHE_ERROR_MESSAGES`                                                                          | The default message of every code, keyed by code                                                                                        |
| `DEFAULT_NAMESPACE`, `DEFAULT_KEY_SEPARATOR`, `DEFAULT_REDIS_PORT`                              | `'app'`, `':'` and `6379`                                                                                                               |
| `KeyEscaping`                                                                                   | How `prefix` and `id` are joined into a key: `'legacy'` or `'strict'` (see Key Namespacing)                                             |
| `ICacheEvents`                                                                                  | The `events` callbacks: `onEvent` for connection and Pub/Sub events, `onOperation` for every command, `onQueue` for the Pub/Sub backlog |
| `ReadOptions`, `ReadValidator`, `StandardSchemaLike`, `StandardSchemaResult`                    | The `validate` option of a read and the Standard Schema shape it accepts (see Validating what you read)                                 |
| `RedisKey`                                                                                      | The ioredis key type, re-exported                                                                                                       |

From `@bymax-one/nest-cache/shared` (also re-exported from the main entry): `CACHE_EVENT_NAMES`, `CacheEventName`, `CacheConnectionStatus`, `CacheErrorCode`, `CacheNamespace`, `CacheKeyPrefix`, `SerializableValue`, `CacheOperationName`, `CacheEvalOperation` and `CacheOperationOutcome`.

From `@bymax-one/nest-cache/admin`: `BymaxCacheAdminModuleOptions` and `BymaxCacheAdminModuleAsyncOptions` (the Options table above), `CacheScope`, `ListKeysOptions`, the result types `CacheHealth`, `CacheConfig`, `CacheMode`, `RedisStats`, `KeyspacePage`, `KeyEntry`, `KeyDetail`, `KeyTtl`, `RevealResult` and `RevealedValue`, the token `BYMAX_CACHE_ADMIN_OPTIONS`, the probe types `CacheProbe`, `CacheProbeUp`, `CacheProbeDegraded`, `CacheProbeDown` and `CacheProbeFailure` (the three states of a `PING`: answered in time, answered slowly, did not answer, and why), the `INFO` field types `BgsaveStatus`, `MaxMemory` and `ReplicationRole`, `AdminReadCommand` (the read commands `IRedisReader.call` may send), and the defaults `DEFAULT_DEGRADED_ABOVE_MS`, `DEFAULT_PROBE_TIMEOUT_MS`, `DEFAULT_SCAN_LIMIT`, `DEFAULT_COMMAND_BATCH_LIMIT`, `DEFAULT_REVEAL_LIMIT`, `DEFAULT_REVEAL_STRING_LIMIT` and `DEFAULT_AUDIT_TIMEOUT_MS`.

From `@bymax-one/nest-cache/admin-actions`: `BymaxCacheAdminActionsModule`, `BymaxCacheAdminActionsModuleAsyncOptions`, `BymaxCacheAdminActionsModuleOptions`, `CacheAdminActionsService`, `CacheAdminActionContext`, `DeleteKeyResult`, `InvalidatePrefixOptions`, `InvalidationPage`, `ActionsConfig`, the token `BYMAX_CACHE_ADMIN_ACTIONS_OPTIONS` and the defaults `DEFAULT_UNLINK_BATCH_LIMIT`, `DEFAULT_INVALIDATE_ROUNDS_LIMIT` and `MAX_SUB_PREFIX_LENGTH`.

The other names `/admin` exports (the scope and `INFO` helpers such as `validateScopes`, `findScope`, `isKeyInScope`, `readScopePattern`, `parseInfoFields`, `readRedisStats`, `readKeyTtl`, `readKeyType` and `readSizeBytes`, `resolveAdminOptions` and `ResolvedAdminOptions`, `AdminConnectionRegistry`, `isClusterClient`, `refuseAdminOption`, `refuseKeyPrefix`, `recordBounded`, `requireActor`, `SCAN_END_CURSOR`, `scanScope`, `ICacheProbe`, and the reader contracts `IRedisReader`, `IRedisReaderSource`, `IRedisPipeline` and `PipelineReply`) are implementation helpers, marked `@deprecated`: they will leave the public surface in 2.0.0, so do not depend on them.

---

## 🪪 Default Error Codes

All errors are instances of `CacheException` and carry a stable `code` string from `CACHE_ERROR_CODES`:

| Code                                 | HTTP | When thrown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cache.connection_failed`            | 500  | A missing or malformed `connection.url` / `connection.host` (a boot-time configuration error, 500). The same code answers **503** when the client did not become ready at boot: a connection error, the connection ended, or it was not ready within `connectTimeout` (the client is then disconnected, and every later call answers with the same error instead of reopening it)                                                                                                                    |
| `cache.command_timeout`              | 503  | A command exceeded `commandTimeout`, or the timeout ioredis relaxes it to during a server maintenance window, with ioredis's error on `cause`; from `CacheService`, `ScriptManagerService`, `PubSubService` and the `/admin` reads. The server may still have applied it: a timed-out `incr`, `setNx` or `eval` is not known to have failed. Transient: a read can be retried, a write only when it is idempotent. `getClient()` and `pipeline()` hand out the raw ioredis client and are not mapped |
| `cache.connection_lost`              | 503  | A call while the connection is down and the offline queue is off (`details.reason: 'offline'`, ioredis's error on `cause`), from the same paths as `cache.command_timeout`; or a client requested after shutdown began (`details.reason: 'shutdown'`); or a long `mset` whose transaction answered nothing (`details.reason: 'transaction_aborted'`). Transient                                                                                                                                      |
| `cache.deserialization_failed`       | 500  | Malformed payload in `get<T>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `cache.serialization_failed`         | 500  | Unserializable value in `set<T>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `cache.invalid_key`                  | 400  | Empty prefix or id (`build`), or empty key (`applyNamespace`)                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `cache.invalid_ttl`                  | 400  | `ttlSeconds` is not a safe integer, or is below 1 for `set` / `setRaw` / `setNx`                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `cache.validation_failed`            | 500  | A read's `validate` refused the decoded value, or the validator threw (the entry is left in place)                                                                                                                                                                                                                                                                                                                                                                                                   |
| `cache.invalid_options`              | 500  | A timer option (`shutdownTimeoutMs`, `connection.connectTimeout`, `connection.commandTimeout`, or the same timers in `cluster.options.redisOptions`) is below its minimum, not an integer, or above 2147483647 ms; or a `connection` option a cluster ignores (`password`, `username`, `tls`, `lazyConnect`) is set in cluster mode. Refused at registration                                                                                                                                         |
| `cache.invalid_namespace`            | 500  | Empty or whitespace-only namespace, empty `keySeparator`, namespace containing the separator or a glob metacharacter (`*`, `?`, `[`, `\`), a `keyEscaping` other than `legacy` or `strict`, a `%` separator under `strict` (and `escapePart` with one)                                                                                                                                                                                                                                               |
| `cache.script_not_registered`        | 500  | `eval(name)` before `register(name)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `cache.script_execution_failed`      | 500  | What the script or the server said: a Lua runtime error or a NOSCRIPT retry failure (a timeout or an offline connection while a script runs is `cache.command_timeout` / `cache.connection_lost`, 503)                                                                                                                                                                                                                                                                                               |
| `cache.script_registry_missing`      | 500  | `eval` called when no `ScriptManagerService` is wired                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cache.flush_disabled_in_production` | 403  | `flushNamespace()` in prod without `allowFlushInProduction`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `cache.unsupported_in_cluster`       | 500  | `scan`, `keys`, `flushNamespace`, or `getClient` called in cluster mode                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `cache.cluster_misconfigured`        | 500  | `mode: 'cluster'` without `cluster.nodes`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cache.sentinel_misconfigured`       | 500  | `mode: 'sentinel'` without `sentinel.sentinels`/`name`                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cache.shutdown_timeout`             | 500  | Internal, never thrown to the caller: `quit()` exceeded `shutdownTimeoutMs`, so the library forces `disconnect()` and emits `error` with `reason: 'forced_disconnect'`                                                                                                                                                                                                                                                                                                                               |
| `cache.invalid_scope`                | 500  | `/admin` scope allowlist invalid at wiring                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `cache.invalid_query`                | 400  | `/admin` `listKeys` or `countKeys` got a `type` or `expiry` filter that is not one of the listed values                                                                                                                                                                                                                                                                                                                                                                                              |
| `cache.audit_actor_required`         | 400  | `/admin` `revealValue` with an audit sink and no actor `id`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `cache.audit_failed`                 | 503  | the audit sink could not record a `/admin` reveal (the value is discarded) or an `/admin-actions` removal (nothing is removed)                                                                                                                                                                                                                                                                                                                                                                       |
| `cache.audit_unavailable`            | 503  | `/admin-actions`: no audit sink is bound, so nothing was removed                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `cache.scope_not_writable`           | 409  | `/admin-actions`: the scope does not allow removals (`isWritable`), or a key falls under a scope that does not                                                                                                                                                                                                                                                                                                                                                                                       |
| `cache.scope_not_found`              | 404  | `/admin` call named an undeclared scope id                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `cache.scope_not_readable`           | 500  | Reserved, never thrown today (unreadable scopes return `withheld`)                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `cache.key_not_in_scope`             | 404  | `/admin` call named a key outside the named scope. Decided from the scope's pattern alone, with no Redis command, so the answer is the same for a key that exists and one that does not                                                                                                                                                                                                                                                                                                              |

---

## 🚫 What This Library Does NOT Do

Reliable atomic primitives are in scope; opinionated policies are not. By design, the following are out of scope:

- ❌ **A rate limiter** — this package supplies only the Redis store behind one (see Rate-limit store)
- ❌ **Distributed locks** — `setNx` + a release script covers the common case
- ❌ **BullMQ wiring** — [`@bymax-one/nest-queue`](https://github.com/bymaxone/nest-queue) takes this module's `ConnectionManager` client instead (its Mode A, standalone)
- ❌ **Cache-aside / read-through patterns** — that policy belongs in your repositories, not in the client
- ❌ **Compression and at-rest encryption** — implement a custom `ISerializer`
- ❌ **Removal without an audit sink, or outside a scope you declared writable** — `/admin-actions` refuses both
- ❌ **Tag-based invalidation** — namespaces and prefixes are the invalidation unit
- ❌ **Redis Streams** — a different consumption model than Pub/Sub; out of scope for this package

---

## 🤝 Contributing

Contributions are welcome. TypeScript strict, TDD with a 100% coverage gate and a 100% mutation break threshold, Conventional Commits, peer dependencies only. Run the full gate before opening a PR:

```bash
pnpm typecheck && pnpm lint && pnpm check:admin-readonly && pnpm check:admin-types && pnpm test:cov:all && pnpm build && pnpm size && pnpm check:exports
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) for the full process.

---

## 🔒 Security Policy

If you discover a security vulnerability, please **do not** open a public issue. Instead, email us at **support@bymax.one** with details. We take security seriously and will respond promptly.

See [SECURITY.md](./SECURITY.md) for the private reporting process, supported versions, and the threat model (cache poisoning, key injection, unsafe deserialization, production flush guard, Lua injection).

---

## 📄 License

[MIT](./LICENSE) © [Bymax One](https://github.com/bymaxone)

---

<p align="center">
  <sub>Built with ❤️ by <a href="https://github.com/bymaxone">Bymax One</a></sub>
</p>

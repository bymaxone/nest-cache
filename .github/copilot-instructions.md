# nest-cache — Repository Instructions

`@bymax-one/nest-cache` is a public npm library: a typed Redis cache for NestJS 12 built on **ioredis 6**, with key namespacing, Pub/Sub, and a Lua script manager. Runtime: Node 26+. Package manager: pnpm.

## Commands

```bash
pnpm install          # install dev dependencies
pnpm typecheck        # tsc --noEmit (tsconfig.json, tsconfig.server.json + tsconfig.e2e.json)
pnpm lint             # ESLint on src/, scripts/ and test/, then the spec-header check and the script tests
pnpm test             # Jest unit tests
pnpm test:e2e         # Jest E2E tests (real NestJS bootstrap)
pnpm test:cov:all     # all tests with coverage — 100% gate (pre-publish enforced)
pnpm mutation         # Stryker mutation tests — break gate 100
pnpm build            # clean + tsup → dist/ (ESM + .d.ts)
pnpm size             # bundle-size gate (scripts/check-size.mjs)
```

## Source layout

```
src/
  server/         →  exported as "."                (NestJS module, services, connection manager, DI tokens, errors)
  admin/          →  exported as "./admin"          (read-only administration)
  admin-actions/  →  exported as "./admin-actions"  (scoped, audited removal; UNLINK only)
  observability/  →  exported as "./observability"  (connection and operation metrics, readiness, log events)
  idempotency/    →  exported as "./idempotency"    (Redis idempotency store)
  rate-limit/     →  exported as "./rate-limit"     (Redis store for the nest-core rate limiter)
  shared/         →  exported as "./shared"         (zero-dependency types + constants shared with consumers)
```

## Non-negotiable rules

1. **`package.json → "dependencies"` must remain empty** — every runtime requirement lives in `peerDependencies`. Adding a real dependency is a breaking change to the supply-chain contract.
2. **Error codes are namespaced `cache.*`** via `CACHE_ERROR_CODES` (append-only — never rename/remove without a major bump). Throw `CacheException`, never raw errors.
3. **ioredis 6 only** — the single Redis client peer. No `redis`/node-redis.
4. **DI tokens are `Symbol`** (`BYMAX_CACHE_*`) and **`@Inject(TOKEN)` is explicit** on every provider (tsup strips decorator metadata — implicit DI breaks after publish).
5. **No `console.*` in `src/`** — surface diagnostics through the `events.onEvent` callback. ESLint's `no-console` fails every method except `warn` and `error`.
6. **JSDoc on every export** — every exported `class`, `function`, `interface`, `type`, and `const`.
7. **Conventional Commits** — `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, validated by commitlint.

## Architecture context

- One singleton `ioredis` client, owned by the connection manager; lifecycle via `OnModuleInit` / `OnModuleDestroy`. Standalone / Sentinel / Cluster modes.
- **Every key is namespaced** through the key builder — raw `getClient()` keys bypass tenant isolation and are an anti-pattern.
- Pluggable `ISerializer` (fail-closed deserialization) and `ICacheEvents` callback — core never imports concrete implementations beyond the `ioredis` peer.
- Dynamic module via `ConfigurableModuleBuilder` — `forRoot` / `forRootAsync`, global by default via `setExtras` → `DynamicModule.global` (not a manual `@Global()` — see spec §0). Singletons only.

# @bymax-one/nest-cache — AI Agent Quick Reference

> **Type:** npm public library (NOT an application)
> **Package:** `@bymax-one/nest-cache` — typed Redis cache for NestJS based on ioredis 6, with namespace strategy, Pub/Sub and Lua script management
> **Runtime:** Node.js 26+ | ESM only | Zero direct dependencies (functionality via peer deps)
> **Status:** v1.7.1 — 100% coverage, 100% mutation score. Ships the `./admin` subpath (read-only administration), `./admin-actions` (scoped, audited removal) and the optional `./observability`, `./idempotency` (Redis idempotency store) and `./rate-limit` (Redis rate-limit store) subpaths, next to `./shared`; the namespace is rejected when it carries a Redis glob metacharacter, because `flushNamespace` builds a destructive match pattern from it. See [docs/mutation_testing_results.md](./docs/mutation_testing_results.md).

---

## Critical Rules

**1. npm Library — Not an App** (uses pnpm)

- Zero direct dependencies (`"dependencies": {}`). Everything is `peerDependency` or `node:` builtin.
- Define interfaces (`ICacheEvents`, `ISerializer`, script definitions) — never import concrete third-party implementations beyond the `ioredis` peer.
- Export public API from `src/{subpath}/index.ts`. Use `export type` for interfaces/types, `export` for classes/constants.

**2. English Only**

- All code, comments, JSDoc, variable names, and docs in English. JSDoc on every public export.
- Library error codes are namespaced `cache.*` (see `CACHE_ERROR_CODES`).

**3. TypeScript — Zero `any`**

- Never `any` in production code. Use `unknown`, generics (`get<T>`, `set<T>`), or explicit types.
- `strict: true` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` — no exceptions.

**4. Security — Non-Negotiable**

- **Namespace every key** via the key builder — never expose raw `getClient()` keys that bypass namespacing (tenant isolation).
- **`prefix` and `id` are caller-owned:** `KeyBuilder` refuses empty values and unpaired surrogates in both modes (`KeyBuilder.escapePart` turns a surrogate into a `%uXXXX` token, so escape it first); under the default `keyEscaping: 'legacy'` it checks nothing else, so a separator inside either collides (`build('a','b:c') === build('a:b','c')`) and a glob metacharacter in `prefix` widens `keys()`/`scan()` within the namespace. Set `keyEscaping: 'strict'` to escape each part (`%`, every separator character, prefix glob metacharacters), which makes the composition injective; under `'legacy'` reject or escape them yourself with `KeyBuilder.escapePart`. Never apply `encodeURIComponent` per field under `'strict'` (it is escaped twice), and keep the separator free of `%` under `'strict'`.
- **Deserialization fails closed on malformed input** — a payload that is not valid JSON, or that a custom serializer cannot decode, throws `CacheException(DESERIALIZATION_FAILED)`, never a partial value; valid JSON is not validated against `T`, so callers validate the shape of untrusted data.
- **Never log or echo secret values** — no part of a stored value appears in an error `details` (fixed text and length only).
- `flushNamespace` is disabled in production unless an explicit flag is set (`FLUSH_DISABLED_IN_PRODUCTION`).
- Untrusted input must never reach Lua script bodies.

**5. NestJS Patterns**

- Injection tokens: `Symbol()` — never strings (`BYMAX_CACHE_*`).
- `@Inject(TOKEN)` must be explicit on every provider (tsup strips decorator metadata — implicit DI breaks in the published package).
- Dynamic module via `ConfigurableModuleBuilder` — `forRoot()` (sync) and `forRootAsync()` (async). Global by default.
- No `Scope.REQUEST` — connection and services are singletons. Lifecycle via `OnModuleInit` / `OnModuleDestroy`.

**6. Code Style**

- Single quotes, no semicolons, 2-space indent. kebab-case files, PascalCase classes.
- Import order: `node:` → external → internal → relative → types. One concern per file.

**7. Testing — TDD, 100% Coverage (hard gate)**

- Co-located unit tests (`*.spec.ts`). AAA pattern. Mock Redis with `ioredis-mock` — never a real connection in unit tests.
- E2E tests in `test/e2e/` using `@nestjs/testing`.
- **100% statements / branches / functions / lines** enforced by `jest.coverage.config.ts` (`pnpm test:cov:all`). A pre-publish gate, not a target.
- Mutation testing (Stryker `break: 100`) is the deeper gate. `ignoreStatic: false` (rigorous — exposes module-level constant mutants). Equivalent mutants are documented inline with `// Stryker disable next-line <Mutator>: <reason>` — acceptable for genuine equivalents only; minimize, and never disable a mutant a test could kill.

**8. Build** — tsup builds every subpath → ESM only (.mjs) + .d.ts. `sideEffects: false`. `tsc` 7 type-checks (`pnpm typecheck`); the `typescript` package name is the TypeScript 6 alias that ts-jest, typescript-eslint, Stryker and the tsup d.ts build need. Peer deps (`@nestjs/*`, `ioredis`, `reflect-metadata`) always external.

---

## Subpaths

| Subpath           | Purpose                                                                                        | Peer Deps                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `.` (server)      | NestJS module + cache services                                                                 | NestJS 12, ioredis 6, reflect-metadata                                                      |
| `./admin`         | Read-only administration (health, INFO, keyspace)                                              | NestJS 12, ioredis 6, the server entry                                                      |
| `./admin-actions` | Scoped, audited removal (`deleteKey`, `invalidatePrefix`) over scopes a host declares writable | NestJS 12, ioredis 6, the server entry, `./admin`                                           |
| `./observability` | Connection/operation/backlog metrics, readiness indicator, log events                          | NestJS 12, the server entry, optional peers `@bymax-one/nest-core`, `@prometheus-io/client` |
| `./idempotency`   | Redis store for HTTP idempotency keys (`RedisIdempotencyStore`)                                | NestJS 12, ioredis 6, the server entry, `@bymax-one/nest-core` (types only)                 |
| `./rate-limit`    | Redis store for rate-limit counters and blocks (`RedisRateLimitStore`)                         | NestJS 12, ioredis 6, the server entry, `@bymax-one/nest-core` (types only)                 |
| `./shared`        | Types + constants (zero deps)                                                                  | None                                                                                        |

**`./admin` rules.** Privileged and deliberately separate — never fold it into `.`.
Its sources import the server surface by **package specifier** (`@bymax-one/nest-cache`),
never relatively: the tsup entry marks the package `external`, and a relative import would
inline a second copy of `CacheService` and the DI tokens, so `@Inject(CacheService)` would
name a different class object than `BymaxCacheModule` registered and DI would fail in the
published package. The subpath issues **no mutating Redis command** — enforced by
`pnpm check:admin-readonly` (syntax) and `pnpm check:admin-types` (types: the subpath holds an `IRedisReader`, never a client), not by convention, and proved by an end-to-end suite that runs the admin API as a Redis user that cannot write. Scope patterns are restricted to a literal
prefix with at most one trailing `*` so key-membership is exact by construction; do not
relax this (a matcher more permissive than the server's is a silent cross-scope leak).

**`./admin-actions` rules.** Kept apart from `./admin` so a host that wants read-only administration never loads a write path. It imports the server surface and the `./admin` helpers by **package specifier**, for the same reason as `./admin`. It sends `UNLINK` and nothing else: `pnpm check:admin-actions-commands` runs the read-only scan over `src/admin-actions` with `unlink` as the single allowed command. A removal needs a scope the host declared `isWritable`, is audited before it writes (a sink that fails ends it, nothing removed), is bounded per call, and a non-writable scope nested in or overlapping a writable one vetoes the key. A connection with a Redis `keyPrefix` or a cluster is refused. Do not add a command, widen the veto or let a removal fall back to the default connection.

---

## Verification — Run Before Completing Any Task

```bash
pnpm typecheck && pnpm lint && pnpm check:admin-readonly && pnpm check:admin-actions-commands && pnpm check:admin-types && pnpm test:cov:all && pnpm build && pnpm size && pnpm check:exports
```

`pnpm check:api` compares the built `.d.ts` with the previous published version and always prints what differs. A difference passes only when the CHANGELOG section of the version being released holds an "Apply to a derived backend" (or "Apply to a consumer") note; there is no override. The release workflow runs it before the publish.

Mutation testing (before tagging a release), under Node 26:

```bash
pnpm mutation             # incremental — re-tests only what changed; writes reports/mutation/mutation.html
pnpm mutation:full        # cold — deletes the baseline first, measures the truth
```

Mutation runs automatically **post-merge on `main`** via the shared reusable CI (`bymaxone/.github` → node-lib-ci) — never per-PR — and can also be run on demand with `pnpm mutation:full` before a release. Do **not** add it to `prepublishOnly` or the per-PR path.

---

## Documentation changes ship

**`README.md` and `CHANGELOG.md` are in `files`, so they are part of the published package.** A documentation fix that stays on `main` leaves the npm page — where people actually read it — still wrong. So a change to any shipped file gets a **patch release**, not a "next time" note:

- Bump the version and add the `## [x.y.z]` CHANGELOG section in the same pull request.
- State plainly that `dist/` is unchanged and **verify it** rather than asserting it: unpack the published tarball and diff it against a fresh build. "Documentation only" is a claim about the artifact, and the artifact is checkable.
- It is a **patch**. There is no feature, and a minor would reach exactly the same installs anyway.

Files outside `files` — `scripts/`, `.github/`, `docs/`, `CLAUDE.md`, config — do not ship and do not justify a release on their own.

---

## Docs — Load Only What You Need

> The cache engine is built in phases. The authoritative design lives in `docs/`.

| Doc                               | Load when...                                               |
| --------------------------------- | ---------------------------------------------------------- |
| `docs/technical_specification.md` | Understanding the API, options, error catalog, Redis modes |
| `docs/development_plan.md`        | Planning a phase / module                                  |
| `docs/development_tasks.md`       | Picking up a specific `CACHE-xxx` task                     |

For full architecture and patterns, see **[AGENTS.md](./AGENTS.md)**.

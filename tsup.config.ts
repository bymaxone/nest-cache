import { defineConfig } from 'tsup'

import manifest from './package.json' with { type: 'json' }

export default defineConfig([
  // Server entry (main) — NestJS module + ioredis integration
  {
    entry: { 'server/index': 'src/server/index.ts' },
    format: ['esm'],
    // The package's own version, written in at build time: the contributor never reads a file at run time.
    define: { __PACKAGE_VERSION__: JSON.stringify(manifest.version) },
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', 'ioredis'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Admin entry — privileged read-only administration surface.
  //
  // `@bymax-one/nest-cache` is EXTERNAL here on purpose. Bundling the server
  // modules into this entry would give the admin bundle its own copies of
  // `CacheService` and the Symbol tokens, so `@Inject(CacheService)` in an admin
  // provider would name a different class object than the one
  // `BymaxCacheModule` registered and DI would fail to resolve at a consumer's
  // runtime. Importing the package by name keeps one instance per install — the
  // same dual-package hazard the jest `moduleNameMapper` comment names.
  {
    entry: { 'admin/index': 'src/admin/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [/^@nestjs\//, 'reflect-metadata', 'ioredis', '@bymax-one/nest-cache'],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Admin-actions entry — scoped, audited removal. `@bymax-one/nest-cache/admin` is EXTERNAL for the
  // reason the admin entry gives for the server: the registry and the option token are looked up by
  // identity, so a second inlined copy would resolve to nothing in a consumer's container.
  {
    entry: { 'admin-actions/index': 'src/admin-actions/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [
      /^@nestjs\//,
      'reflect-metadata',
      'ioredis',
      '@bymax-one/nest-cache',
      '@bymax-one/nest-cache/admin'
    ],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Observability entry — connection lifecycle, operations, Pub/Sub backlog and drops on the
  // application's registry, a readiness indicator and the library's log events.
  //
  // `@bymax-one/nest-core` and `@prometheus-io/client` are optional peers and EXTERNAL: this is the only
  // entry that imports either, so a consumer that never imports it never loads them.
  // `@bymax-one/nest-cache` is external for the reason the admin entry gives: one copy of the types per
  // install.
  {
    entry: { 'observability/index': 'src/observability/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [
      /^@nestjs\//,
      'reflect-metadata',
      'ioredis',
      '@bymax-one/nest-cache',
      '@bymax-one/nest-core',
      '@prometheus-io/client'
    ],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Idempotency entry — a Redis store for HTTP idempotency keys.
  //
  // `@bymax-one/nest-cache` is external for the reason the admin entry gives (one copy of
  // `ScriptManagerService`, `KeyBuilder` and the error types per install). `@bymax-one/nest-core` is
  // external and imported for types only, so the bundle holds no runtime reference to it.
  {
    entry: { 'idempotency/index': 'src/idempotency/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [
      /^@nestjs\//,
      'reflect-metadata',
      'ioredis',
      '@bymax-one/nest-cache',
      '@bymax-one/nest-core'
    ],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Rate-limit entry — a Redis store for the rate limiter of `@bymax-one/nest-core`.
  //
  // `@bymax-one/nest-cache` is external for the reason the admin entry gives (one copy of
  // `ScriptManagerService`, `KeyBuilder` and the error types per install). `@bymax-one/nest-core` is
  // external and imported for types only, so the bundle holds no runtime reference to it.
  {
    entry: { 'rate-limit/index': 'src/rate-limit/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    external: [
      /^@nestjs\//,
      'reflect-metadata',
      'ioredis',
      '@bymax-one/nest-cache',
      '@bymax-one/nest-core'
    ],
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  },
  // Shared entry — types + constants (zero deps)
  {
    entry: { 'shared/index': 'src/shared/index.ts' },
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outDir: 'dist',
    outExtension: () => ({ js: '.mjs' }),
    target: 'node26',
    clean: false,
    splitting: false,
    treeshake: true,
    sourcemap: false
  }
])

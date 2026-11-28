#!/usr/bin/env node
/**
 * Dogfood smoke test — validates the published package shape before tagging.
 *
 * What this script validates:
 *   1. Build artifacts exist for both subpaths (ESM, CJS, .d.ts)
 *   2. ESM import resolves all expected named exports
 *   3. CJS require resolves all expected named exports
 *   4. Tarball contents (via npm pack --dry-run output) contain only dist/ + meta files
 *   5. Scaffolds a minimal consumer in an OS temp dir (os.tmpdir()), installs
 *      via file: link, and verifies the package resolves from the consumer side
 *      through its published `exports` map
 *
 * Exit codes:
 *   0 — all assertions pass
 *   1 — one or more assertions failed (details printed to stderr)
 *   2 — build artifacts missing (run `pnpm build` first)
 *
 * Usage:
 *   pnpm build && node scripts/dogfood-smoke-test.mjs
 */

import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execSync, spawnSync } from 'node:child_process'

import { resolvePackageRoot } from './lib/package-root.mjs'

// Every check reads the package from the working tree, or from the unpacked tarball when
// `PACKAGE_TARBALL` names one (the release workflow does), so the gate sees what is published.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = resolvePackageRoot({ linkDependencies: true })
const ROOT = pkg.root
process.on('exit', () => pkg.cleanup())
// Created lazily inside section 6 (not at module load) so the earlier
// build-artifact check can `process.exit(2)` without leaking a temp dir.
let consumerDir

const EXPECTED_DIST_FILES = [
  'dist/server/index.mjs',
  'dist/server/index.cjs',
  'dist/server/index.d.ts',
  'dist/server/index.d.cts',
  'dist/shared/index.mjs',
  'dist/shared/index.cjs',
  'dist/shared/index.d.ts',
  'dist/shared/index.d.cts',
  'dist/admin/index.mjs',
  'dist/admin/index.cjs',
  'dist/metrics/index.mjs',
  'dist/metrics/index.cjs',
  'dist/metrics/index.d.ts',
  'dist/metrics/index.d.cts',
  'dist/observability/index.mjs',
  'dist/observability/index.cjs',
  'dist/observability/index.d.ts',
  'dist/observability/index.d.cts',
  'dist/idempotency/index.mjs',
  'dist/idempotency/index.cjs',
  'dist/idempotency/index.d.ts',
  'dist/idempotency/index.d.cts'
]

const EXPECTED_SERVER_EXPORTS = [
  // DI tokens (Symbol)
  'BYMAX_CACHE_OPTIONS',
  'BYMAX_CACHE_CONNECTION',
  'BYMAX_CACHE_SCRIPT_REGISTRY',
  'BYMAX_CACHE_EVENTS',
  'BYMAX_CACHE_SERIALIZER',
  'BYMAX_CACHE_KEY_BUILDER',
  // Errors
  'CacheException',
  // Re-exported from shared for convenience
  'CACHE_ERROR_CODES'
]

const EXPECTED_SHARED_EXPORTS = ['CACHE_ERROR_CODES']

const ALLOWED_TARBALL_PATHS = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'dist/']

let failures = 0

function fail(msg) {
  console.error(`  FAIL: ${msg}`)
  failures++
}

function pass(msg) {
  console.log(`  PASS: ${msg}`)
}

function section(title) {
  console.log(`\n── ${title}`)
}

// ── 1. Build artifact presence ──────────────────────────────────────────────

section('1. Build artifacts')
for (const f of EXPECTED_DIST_FILES) {
  const abs = resolve(ROOT, f)
  if (!existsSync(abs)) {
    console.error(`Missing build artifact: ${f} — run \`pnpm build\` first.`)
    process.exit(2)
  }
  pass(f)
}

// ── 2. ESM named exports — server subpath ───────────────────────────────────

section('2. ESM named exports — server')
const serverEsm = await import(resolve(ROOT, 'dist/server/index.mjs'))
for (const name of EXPECTED_SERVER_EXPORTS) {
  if (name in serverEsm) {
    pass(`export ${name}`)
  } else {
    fail(`Missing export: ${name}`)
  }
}

// ── 3. ESM named exports — shared subpath ───────────────────────────────────

section('3. ESM named exports — shared')
const sharedEsm = await import(resolve(ROOT, 'dist/shared/index.mjs'))
for (const name of EXPECTED_SHARED_EXPORTS) {
  if (name in sharedEsm) {
    pass(`export ${name}`)
  } else {
    fail(`Missing export: ${name}`)
  }
}

// ── 4. CJS exports ──────────────────────────────────────────────────────────

section('4. CJS exports — server')
const { createRequire } = await import('node:module')
const req = createRequire(import.meta.url)
const serverCjs = req(resolve(ROOT, 'dist/server/index.cjs'))
for (const name of EXPECTED_SERVER_EXPORTS) {
  if (name in serverCjs) {
    pass(`cjs export ${name}`)
  } else {
    fail(`Missing CJS export: ${name}`)
  }
}

// ── 4b. CJS exports — shared subpath ────────────────────────────────────────

section('4b. CJS exports — shared')
const sharedCjs = req(resolve(ROOT, 'dist/shared/index.cjs'))
for (const name of EXPECTED_SHARED_EXPORTS) {
  if (name in sharedCjs) {
    pass(`cjs export ${name}`)
  } else {
    fail(`Missing CJS export (shared): ${name}`)
  }
}

// ── 4c. Optional peers stay out of every entry but `./metrics` and `./observability` ──

section('4c. Optional peers load only through ./metrics and ./observability')
const OPTIONAL_PEERS = ['@bymax-one/nest-core', 'prom-client']
// A resolve hook records every specifier the loader is asked for, in ESM and CJS alike, so the
// check holds for the entry's whole import graph rather than for its top-level imports.
const PROBE = `
import { registerHooks } from 'node:module'
const seen = new Set()
registerHooks({ resolve(specifier, context, next) { seen.add(specifier); return next(specifier, context) } })
const [mode, file] = process.argv.slice(1)
if (mode === 'esm') await import(file); else (await import('node:module')).createRequire(import.meta.url)(file)
process.stdout.write(JSON.stringify([...seen]))
`
for (const entry of ['server', 'admin', 'shared', 'metrics', 'observability', 'idempotency']) {
  for (const [mode, ext] of [
    ['esm', 'mjs'],
    ['cjs', 'cjs']
  ]) {
    const run = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', PROBE, mode, resolve(ROOT, `dist/${entry}/index.${ext}`)],
      { cwd: ROOT, encoding: 'utf8' }
    )
    if (run.status !== 0) {
      fail(`${entry} (${mode}) did not load: ${run.stderr.trim().split('\n')[0]}`)
      continue
    }
    const loaded = OPTIONAL_PEERS.filter((peer) =>
      JSON.parse(run.stdout).some((id) => id === peer || id.startsWith(`${peer}/`))
    )
    const expected = entry === 'metrics' || entry === 'observability' ? OPTIONAL_PEERS : []
    if (JSON.stringify(loaded) === JSON.stringify(expected)) {
      pass(
        `${entry} (${mode}) loads ${loaded.length === 0 ? 'neither optional peer' : 'both optional peers'}`
      )
    } else {
      fail(`${entry} (${mode}) loaded [${loaded.join(', ')}], expected [${expected.join(', ')}]`)
    }
  }
}

/**
 * Lists the files the package ships: the given tarball's entries, or what `npm pack --dry-run`
 * would put in one when no tarball was given.
 *
 * @returns {string[]} Paths relative to the package root.
 */
function listTarballEntries() {
  if (pkg.tarball !== undefined) {
    const listed = spawnSync('tar', ['-tzf', pkg.tarball], { encoding: 'utf8' })
    if (listed.status !== 0) {
      throw new Error('tar could not list the tarball')
    }
    return listed.stdout
      .split('\n')
      .map((l) => l.replace(/^package\//, '').trim())
      .filter((l) => l !== '' && l !== 'package')
  }
  const packOut = execSync('npm pack --dry-run 2>&1', { cwd: REPO_ROOT, encoding: 'utf8' })
  // Lines with file sizes look like: "npm notice  2.4kB  CHANGELOG.md"
  // Match B, kB, KB, MB etc. Exclude metadata lines (shasum, integrity, total-files).
  const SIZE_RE = /\s+[\d.]+\s*(?:[Mm][Bb]|[Kk][Bb]?|[Bb])\s+\S+/
  const SIZE_STRIP_RE = /.*npm notice\s+[\d.]+\s*(?:[Mm][Bb]|[Kk][Bb]?|[Bb])\s+/
  return packOut
    .split('\n')
    .filter((l) => l.includes('npm notice') && SIZE_RE.test(l))
    .map((l) => l.replace(SIZE_STRIP_RE, '').trim())
    .filter((l) => Boolean(l) && !l.startsWith('npm notice') && !/^sha\d+:/i.test(l))
}

// ── 5. Tarball contents ──────────────────────────────────────────────────────

section('5. Tarball contents')
try {
  const contentLines = listTarballEntries()

  const unexpectedFiles = contentLines.filter(
    // Exact match for meta files; prefix match only for directory entries
    // (those ending in `/`), so `LICENSE.backup` or `README.md.old` are not
    // silently accepted by a bare `startsWith`.
    (f) =>
      !ALLOWED_TARBALL_PATHS.some(
        (entry) => f === entry || (entry.endsWith('/') && f.startsWith(entry))
      )
  )
  if (unexpectedFiles.length === 0) {
    pass(`Tarball contains only dist/ + meta files (${contentLines.length} entries)`)
  } else {
    for (const f of unexpectedFiles) {
      fail(`Unexpected file in tarball: ${f}`)
    }
  }
} catch (err) {
  fail(`Listing the tarball failed: ${String(err.message)}`)
}

// ── 6. Consumer file: link smoke ─────────────────────────────────────────────

section('6. Consumer file: link smoke (minimal resolution check)')
try {
  // Scaffold a minimal consumer in a unique, unpredictable temp dir (mkdtemp
  // appends random chars) — avoids the symlink/race hazards of a fixed /tmp
  // path. Created here, not at module load, so early exits leak nothing.
  consumerDir = mkdtempSync(join(tmpdir(), 'dogfood-consumer-'))
  const consumerPkgJson = {
    name: 'dogfood-consumer',
    version: '0.0.1',
    type: 'module',
    dependencies: {
      '@bymax-one/nest-cache': `file:${pkg.tarball ?? REPO_ROOT}`
    }
  }
  writeFileSync(resolve(consumerDir, 'package.json'), JSON.stringify(consumerPkgJson, null, 2))

  // Install via pnpm (resolves the file: link)
  const installResult = spawnSync('pnpm', ['install', '--no-frozen-lockfile', '--ignore-scripts'], {
    cwd: consumerDir,
    encoding: 'utf8',
    timeout: 60_000
  })
  if (installResult.status !== 0) {
    fail(`pnpm install in consumer failed: ${installResult.stderr}`)
  } else {
    pass('pnpm install with file: link succeeded')

    // Verify both subpaths resolve from consumer node_modules
    const consumerServerPath = resolve(
      consumerDir,
      'node_modules/@bymax-one/nest-cache/dist/server/index.mjs'
    )
    const consumerSharedPath = resolve(
      consumerDir,
      'node_modules/@bymax-one/nest-cache/dist/shared/index.mjs'
    )

    if (existsSync(consumerServerPath)) {
      pass('server subpath resolves from consumer node_modules')
    } else {
      fail('server subpath missing from consumer node_modules')
    }

    if (existsSync(consumerSharedPath)) {
      pass('shared subpath resolves from consumer node_modules')
    } else {
      fail('shared subpath missing from consumer node_modules')
    }

    // Import by PACKAGE SPECIFIER from the consumer's cwd (not an absolute
    // path) so this exercises the published `exports` map exactly as a real
    // consumer's `import '@bymax-one/nest-cache'` would resolve it.
    const specifierProbe = [
      "import('@bymax-one/nest-cache')",
      ".then((m) => { if (!('CacheException' in m)) process.exit(3) })",
      ".then(() => import('@bymax-one/nest-cache/shared'))",
      ".then((s) => { if (!('CACHE_ERROR_CODES' in s)) process.exit(4) })",
      '.catch((e) => { console.error(e); process.exit(5) })'
    ].join('')
    const importResult = spawnSync('node', ['--input-type=module', '-e', specifierProbe], {
      cwd: consumerDir,
      encoding: 'utf8',
      timeout: 30_000
    })
    if (importResult.status === 0) {
      pass('package specifiers resolve via exports map from consumer cwd')
    } else {
      fail(
        `Consumer-side specifier import failed (code ${importResult.status}): ${importResult.stderr}`
      )
    }
  }
} catch (err) {
  fail(`Consumer scaffolding failed: ${String(err.message)}`)
} finally {
  // Cleanup (only if the temp dir was actually created)
  if (consumerDir) {
    try {
      rmSync(consumerDir, { recursive: true, force: true })
    } catch (err) {
      // A leftover temp directory says nothing about the package, so it is reported, not failed.
      console.warn(`Could not remove ${consumerDir}: ${String(err.message)}`)
    }
  }
}

// ── Result ───────────────────────────────────────────────────────────────────

console.log('')
if (failures === 0) {
  console.log('✓ All dogfood smoke assertions passed.')
  process.exit(0)
} else {
  console.error(`✗ ${failures} assertion(s) failed.`)
  process.exit(1)
}

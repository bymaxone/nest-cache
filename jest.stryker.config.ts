import type { Config } from 'jest'

// Explicit `.ts` extension: Stryker runs under Node 26, whose native TS
// type-stripping loads this config as ESM, and ESM relative imports require the
// file extension (ts-node's CJS loader on older Node tolerated the bare path).
import base from './jest.config.ts'

/**
 * Stryker-only Jest configuration.
 *
 * Wraps the base unit-test config (`jest.config.ts`) with Stryker's
 * instrumented Node test environment so that `coverageAnalysis: "perTest"`
 * can map every mutant to the exact tests that cover it. The base config is
 * left untouched (its `testEnvironment` stays the plain `'node'`) so that a
 * normal `pnpm test` never depends on the mutation-testing toolchain.
 *
 * Only used by `stryker run` through `jest.configFile` in `stryker.config.json`.
 */
const config: Config = {
  ...base,
  testEnvironment: '@stryker-mutator/jest-runner/jest-env/node',
  // Watchman can stall on its cookie file, and a mutant a test kills is then reported as a timeout.
  watchman: false,
  // `promise-statics.scan.spec.ts` reads the text of `src`, which the sandbox copies instrument, so it
  // fails the dry run. `mutate-const-tables.spec.ts` runs a repository script on fixture directories
  // and touches no code in `src`, so it kills no mutant; `pnpm test` still runs it.
  testPathIgnorePatterns: [
    ...(base.testPathIgnorePatterns ?? ['/node_modules/']),
    '/promise-statics\\.scan\\.spec\\.ts$',
    '/mutate-const-tables\\.spec\\.ts$'
  ]
}

export default config

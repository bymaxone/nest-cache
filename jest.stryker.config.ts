import type { Config } from 'jest'

// Explicit `.ts` extension: Stryker runs under Node 24, whose native TS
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
  // `check-api-surface.spec.ts` and `strip-bundle-comments.spec.ts` run a repository script on
  // fixture directories and touch no code in `src`, so they kill no mutant. `promise-statics.scan.spec.ts`
  // reads the text of `src`, which the sandbox copies instrument, so it fails the dry run.
  // `unhandled-rejection-report.spec.ts` imports nothing from `src` and spends its time in child
  // Jest runs; it checks this configuration from the outside, under `pnpm test`.
  testPathIgnorePatterns: [
    ...(base.testPathIgnorePatterns ?? ['/node_modules/']),
    '/check-api-surface\\.spec\\.ts$',
    '/strip-bundle-comments\\.spec\\.ts$',
    '/promise-statics\\.scan\\.spec\\.ts$',
    '/unhandled-rejection-report\\.spec\\.ts$'
  ]
}

export default config

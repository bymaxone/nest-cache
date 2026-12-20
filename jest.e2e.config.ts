import type { Config } from 'jest'

import manifest from './package.json' with { type: 'json' }

/**
 * Jest configuration for end-to-end tests.
 *
 * Lives separately from the unit-test config (`jest.config.ts`) so that the
 * coverage thresholds enforced for the unit suite never interfere with E2E
 * runs, and so that E2E specs can be discovered under `test/e2e/` rather than
 * inside `src/`.
 */
const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // What the build writes into the sources, as `tsup.config.ts` does.
  globals: { __PACKAGE_VERSION__: manifest.version },
  rootDir: 'test/e2e',
  testMatch: ['**/*.e2e-spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Mirror the subpath aliases declared in tsconfig.json "paths" so e2e tests
  // and production code resolve the same module instance.
  moduleNameMapper: {
    '^@bymax-one/nest-cache$': '<rootDir>/../../src/server/index.ts',
    '^@bymax-one/nest-cache/shared$': '<rootDir>/../../src/shared/index.ts',
    '^@bymax-one/nest-cache/admin$': '<rootDir>/../../src/admin/index.ts',
    '^@bymax-one/nest-cache/admin-actions$': '<rootDir>/../../src/admin-actions/index.ts',
    '^@bymax-one/nest-cache/observability$': '<rootDir>/../../src/observability/index.ts',
    '^@bymax-one/nest-cache/idempotency$': '<rootDir>/../../src/idempotency/index.ts',
    '^@bymax-one/nest-cache/rate-limit$': '<rootDir>/../../src/rate-limit/index.ts'
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/../../tsconfig.e2e.json'
      }
    ]
  },
  testTimeout: 30_000,
  clearMocks: true,
  restoreMocks: true
}

export default config

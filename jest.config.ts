import type { Config } from 'jest'

import manifest from './package.json' with { type: 'json' }

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // What the build writes into the sources, as `tsup.config.ts` does.
  globals: { __PACKAGE_VERSION__: manifest.version },
  rootDir: 'src',
  coverageDirectory: '<rootDir>/../coverage',
  testMatch: ['**/*.spec.ts', '**/*.test.ts'],
  // Gives every test a last turn, so a rejection it leaves unhandled fails that test and no other.
  setupFilesAfterEnv: ['<rootDir>/test-helpers/settle-turn.setup.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Mirror the subpath aliases declared in tsconfig.json "paths" so that tests
  // exercise the exact same import specifiers that consumers and the tsup
  // bundler use. Without this, tests would need relative imports while build
  // uses package specifiers — an easy source of drift.
  moduleNameMapper: {
    '^@bymax-one/nest-cache$': '<rootDir>/server/index.ts',
    '^@bymax-one/nest-cache/shared$': '<rootDir>/shared/index.ts',
    '^@bymax-one/nest-cache/admin$': '<rootDir>/admin/index.ts',
    '^@bymax-one/nest-cache/admin-actions$': '<rootDir>/admin-actions/index.ts',
    '^@bymax-one/nest-cache/observability$': '<rootDir>/observability/index.ts',
    '^@bymax-one/nest-cache/idempotency$': '<rootDir>/idempotency/index.ts',
    '^@bymax-one/nest-cache/rate-limit$': '<rootDir>/rate-limit/index.ts'
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/../tsconfig.jest.json'
      }
    ]
  },
  collectCoverageFrom: [
    '**/*.ts',
    '!**/*.spec.ts',
    '!**/*.test.ts',
    '!**/__tests__/**',
    '!**/index.ts'
  ],
  coverageThreshold: {
    global: {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100
    }
  },
  coverageReporters: ['text', 'lcov', 'clover'],
  clearMocks: true,
  restoreMocks: true
}

export default config

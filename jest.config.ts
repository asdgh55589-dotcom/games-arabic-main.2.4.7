import type { Config } from 'jest'

const config: Config = {
  testEnvironment: 'node',
  preset: 'ts-jest',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testPathIgnorePatterns: [
    '<rootDir>/.next/',
    '<rootDir>/.worktrees/',
    '<rootDir>/node_modules/',
    // Shared test helper (not a suite): Jest's default testMatch would
    // otherwise run any file under __tests__/ as a test suite.
    '<rootDir>/src/__tests__/comments-fake-db.ts',
  ],
}

export default config

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/__tests__/integration/**/*.test.ts'],
    // Integration tests start Docker containers — give them enough time
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Run test files serially to avoid Docker port conflicts between suites
    fileParallelism: false,
  },
})

import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  define: { __FOLIAGE_DEV_SEAMS__: 'true', __APP_VERSION__: '"0.0.0-test"' },
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@': resolve('src/renderer/src'),
      '@runtime': resolve('src/runtime'),
      engine: resolve('src/runtime/index.ts'),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // One temp folder per run, removed at the end even when tests fail (scripts/lib/vitest-temp.mjs).
    globalSetup: ['scripts/lib/vitest-temp.mjs'],
    // The default 5 s is too tight when the machine is busy (several app
    // launches while the suite runs): tests that pass alone timed out in full
    // runs. A slow test is still caught by its own assertions on time.
    testTimeout: 20_000,
  },
})

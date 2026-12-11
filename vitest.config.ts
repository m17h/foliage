import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Test files that start a real TypeScript compiler over whole projects (every demo, every template,
// every engine behavior). Each check is a few seconds of one CPU core; run next to 3 other workers
// busy with the rest of the suite they took 20 s+ and timed out, while they pass in a fraction of
// that alone. So they run in their own lane, after the rest of the suite (`groupOrder` 1), where
// they have the machine to themselves and their timings mean something: a real slowdown still fails
// (the warm-check test asserts its own time, and the normal 20 s timeout applies).
const ALONE = ['src/main/game/type-check.test.ts']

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
    environment: 'node',
    // Some tests launch Electron or compile whole projects. Keep local runs
    // bounded even via npm test / verify. CI requests two workers explicitly.
    maxWorkers: 4,
    // One temp folder per run, removed at the end even when tests fail (scripts/lib/vitest-temp.mjs).
    globalSetup: ['scripts/lib/vitest-temp.mjs'],
    // The default 5 s is too tight when the machine is busy (several app
    // launches while the suite runs): tests that pass alone timed out in full
    // runs. A slow test is still caught by its own assertions on time.
    testTimeout: 20_000,
    projects: [
      { extends: true, test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: ALONE } },
      { extends: true, test: { name: 'alone', include: ALONE, sequence: { groupOrder: 1 } } },
    ],
  },
})

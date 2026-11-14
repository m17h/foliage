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
  },
})

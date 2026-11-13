import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string }

const alias = {
  '@shared': resolve('src/shared'),
}

export default defineConfig({
  main: {
    resolve: { alias },
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  },
  preload: {
    resolve: { alias },
    build: {
      // The renderer is sandboxed, so the preload script must be a single
      // self-contained CommonJS file.
      externalizeDeps: false,
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        ...alias,
        '@': resolve('src/renderer/src'),
        '@runtime': resolve('src/runtime'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
})

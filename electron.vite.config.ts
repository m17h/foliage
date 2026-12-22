import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { particleAtlas } from './src/runtime/effects/shapes'
import { PARTICLE_ATLAS_FILE } from './src/shared/play'

const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string }
/** The version the app shows. Only scripts/check-update.mjs sets another one, for the two builds it makes. */
const appVersion = process.env.FOLIAGE_BUILD_VERSION || pkg.version

const alias = {
  '@shared': resolve('src/shared'),
}

// Main-process development seams (src/main/dev-seams.ts): in `electron-vite dev` and automation builds only.
const devSeams = process.env.VITE_FOLIAGE_DEV_HOOKS === '1'
/** Normal builds: the dev-only modules become empty (they are unreachable there, but would still be emitted as files). */
const stripDevSeams = {
  name: 'foliage-strip-dev-seams',
  enforce: 'pre' as const,
  resolveId(id: string) {
    return /(^|\/)(dev-automation|fake\/pixellab-fake)$/.test(id) ? '\0foliage-dev-seam' : null
  },
  load(id: string) {
    return id === '\0foliage-dev-seam' ? 'export {}' : null
  },
}

export default defineConfig(({ command }) => ({
  main: {
    resolve: { alias },
    // three is bundled, not loaded from node_modules: the main process only needs a few math
    // classes and fflate from `three/examples/`, and installers leave `examples` folders out.
    build: { externalizeDeps: { exclude: ['three'] } },
    define: { __APP_VERSION__: JSON.stringify(appVersion), __FOLIAGE_DEV_SEAMS__: JSON.stringify(command === 'serve' || devSeams) },
    plugins: [
      ...(command === 'serve' || devSeams ? [] : [stripDevSeams]),
      {
        // Paint once per editor build. Keep these pixels out of startup JS.
        name: 'foliage-particle-atlas',
        generateBundle() {
          this.emitFile({ type: 'asset', fileName: PARTICLE_ATLAS_FILE, source: particleAtlas() })
        },
      },
      {
        // The demos' files beside the code, read when one is opened (src/main/project/demo-files.ts).
        name: 'foliage-demo-files',
        generateBundle() {
          for (const entry of readdirSync(resolve('src/demos'), { recursive: true, withFileTypes: true })) {
            const path = join(entry.parentPath, entry.name)
            const name = relative(resolve('src'), path).replaceAll('\\', '/')
            // Their Welcome card pictures belong to the window (src/renderer/src/shell/Demos.tsx).
            if (entry.isFile() && entry.name !== 'preview.jpg') this.emitFile({ type: 'asset', fileName: name, source: readFileSync(path) })
          }
        },
      },
    ],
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
}))

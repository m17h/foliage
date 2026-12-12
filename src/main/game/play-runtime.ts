/**
 * Play builds can share the compiled engine across open projects.
 * The compiler sees only the project on subsequent edits. Every new frame
 * still evaluates its own copy of the runtime, including the live table.
 *
 * Two public ESM entry points (engine and Three) share hashed chunks, so
 * game code and engine classes keep their identity. The project imports
 * their named bindings through generated re-exports. Boot, live and the
 * paused edit host retain their original lazy require() boundaries.
 * protocol.ts serves these files and their linked maps from this runner
 * alone, with the same no-store and origin rules as game.js. A code edit
 * hashes only the small game.js, which already names its dependencies by
 * content. Exports use the independent shipping bundler.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type { EnginePaths } from './engine-paths'
import type { Plugin } from 'esbuild'
import type { BuildMessage } from '@shared/play'
import { EDIT_HOST_SPECIFIER, ENTRY_SPECIFIER, LIVE_TABLE_SPECIFIER, RUNTIME_BOOT_SPECIFIER } from './entry'
import { gamePlugin, gameTsconfig, isEnginePackage } from './resolve'
import { toBuildMessages } from './messages'

export interface RuntimeFile {
  bytes: Blob
  map?: Uint8Array
}

export interface PlayRuntime {
  files: ReadonlyMap<string, RuntimeFile>
  warnings: BuildMessage[]
  plugin: Plugin
  fallback: boolean
}

/** The compat package passes its embedded binary to wasm-bindgen. Only
 * recognize that precise call. Leave other releases, combined builds and
 * exports alone. A local response lets Chromium compile the same bytes
 * without decoding 4 MB of base64 on every new Play page. */
export function splitPhysics(source: string) {
  const prefix = /module_or_path:[$\w]+\.toByteArray\("AGFzbQ/
  const start = source.search(prefix)
  if (start < 0) return
  const first = source.indexOf('"', start) + 1
  const end = source.indexOf('"', first)
  const suffix = '").buffer'
  if (end < first || !source.startsWith(suffix + '}', end) || prefix.test(source.slice(end))) return
  const base64 = source.slice(first, end)
  const binary = Buffer.from(base64, 'base64')
  if (binary.length < 8 || binary.toString('base64') !== base64 || binary.readUInt32LE(0) !== 0x6d736100 || binary.readUInt32LE(4) !== 1) return
  const name = 'play-physics-' + createHash('sha256').update(binary).digest('hex').slice(0, 16) + '.wasm'
  const code = source.slice(0, start) + 'module_or_path:new URL("./' + name + '",import.meta.url)' + source.slice(end + suffix.length)
  return { name, code, bytes: new Blob([binary]) }
}

/** Use the engine's root for all its resolution and map paths. A project
 * never contributes inputs to these files, even on the first compilation. */
export async function compilePlayRuntime(engine: EnginePaths, engineFolders: Record<string, string>): Promise<() => PlayRuntime> {
  const projectRoot = dirname(engine.nodeModulesDir)
  const { build } = await import('esbuild')
  const loaders = new Map([
    [RUNTIME_BOOT_SPECIFIER, '__loadBoot'],
    [EDIT_HOST_SPECIFIER, '__loadEdit'],
    [LIVE_TABLE_SPECIFIER, '__loadLive'],
  ])
  const entrySource = () => [
    'export * from "engine"',
    ...Array.from(loaders, ([specifier, name]) => `export const ${name} = () => require("${specifier}")`),
  ].join('\n')
  const files = new Map<string, RuntimeFile>()
  const result = await build({
    entryPoints: { core: ENTRY_SPECIFIER, three: 'foliage:three' },
    entryNames: 'play-[name]-[hash]',
    chunkNames: 'play-chunk-[hash]',
    absWorkingDir: projectRoot,
    outdir: projectRoot,
    bundle: true,
    splitting: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    // Each fresh game receives the whole engine. Strip its formatting only,
    // keeping names and source maps for stack traces and project debugging.
    minifyWhitespace: true,
    lineLimit: 2048,
    sourcemap: 'linked',
    sourcesContent: true,
    logLevel: 'silent',
    charset: 'utf8',
    tsconfigRaw: gameTsconfig(engine),
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [{
      name: 'foliage-runtime-assets',
      setup(builder) {
        builder.onLoad({ filter: /[/\\]@dimforge[/\\]rapier3d-compat[/\\]dist[/\\]rapier\.mjs$/, namespace: 'file' }, async ({ path }) => {
          const physics = splitPhysics(await readFile(path, 'utf8'))
          if (!physics) return
          files.set(physics.name, { bytes: physics.bytes })
          return { contents: physics.code, loader: 'js', resolveDir: dirname(path) }
        })
        builder.onResolve({ filter: /^foliage:three$/ }, () => ({ path: 'three', namespace: 'three-entry' }))
        builder.onLoad({ filter: /.*/, namespace: 'three-entry' }, () => ({ contents: 'export * from "three"', resolveDir: projectRoot }))
      },
    }, gamePlugin({ engine, projectRoot, entrySource })],
  })

  const facades = new Map<string, string>()
  const privateNames = new Set(loaders.values())
  for (const file of result.outputFiles) {
    const name = basename(file.path)
    if (!name.endsWith('.js')) continue
    const map = result.outputFiles.find(other => other.path === file.path + '.map')!
    files.set(name, { bytes: new Blob([file.contents as Uint8Array<ArrayBuffer>]), map: map.contents })
    const meta = result.metafile.outputs[name]!
    if (!meta.entryPoint) continue
    // An explicit re-export keeps esbuild's missing-name diagnostics and
    // preserves live ESM bindings. Do not expose the private loaders.
    const names = meta.exports.filter(n => !privateNames.has(n))
    const url = JSON.stringify('./' + name)
    if (name.startsWith('play-core-')) {
      facades.set('engine', `export { ${names.join(',')} } from ${url}`)
      for (const [specifier, loader] of loaders) {
        facades.set(specifier, `import { ${loader} } from ${url}; module.exports = ${loader}()`)
      }
    }
    if (name.startsWith('play-three-')) facades.set('three', `export { ${names.join(',')} } from ${url}`)
  }
  if (!facades.has('engine') || !facades.has('three')) throw new Error('Play runtime is missing its public entry modules.')
  const warnings = toBuildMessages(result.warnings, { projectRoot, engineFolders })
  return () => createBindings(files, facades, warnings)
}

// Only immutable files and export names are reusable. A project's add-ons may
// require a combined build. Its fallback flag must not affect other projects.
function createBindings(files: ReadonlyMap<string, RuntimeFile>, facades: ReadonlyMap<string, string>, warnings: BuildMessage[]): PlayRuntime {
  const runtime: PlayRuntime = {
    files,
    warnings: [...warnings],
    fallback: false,
    plugin: {
      name: 'foliage-play-runtime',
      setup(builder) {
        builder.onResolve({ filter: /.*/, namespace: 'play-runtime' }, args => ({ path: args.path, external: true }))
        builder.onLoad({ filter: /.*/, namespace: 'play-runtime' }, args => ({ contents: facades.get(args.path)! }))
        builder.onResolve({ filter: /.*/ }, args => {
          if (facades.has(args.path) && !(args.path === 'three' && args.kind === 'require-call')) {
            return { path: args.path, namespace: 'play-runtime' }
          }
          // Conditional require targets, add-ons, and other engine packages
          // need the ordinary single graph to avoid loading duplicate copies.
          if (isEnginePackage(args.path)) {
            runtime.fallback = true
            return { path: args.path, external: true }
          }
          return undefined
        })
      },
    },
  }
  return runtime
}

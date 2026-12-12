/**
 * Play builds keep the engine in memory for the lifetime of one project.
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
import { basename } from 'node:path'
import type { Plugin } from 'esbuild'
import type { BuildMessage } from '@shared/play'
import { EDIT_HOST_SPECIFIER, ENTRY_SPECIFIER, LIVE_TABLE_SPECIFIER, RUNTIME_BOOT_SPECIFIER } from './entry'
import { gamePlugin, gameTsconfig, isEnginePackage, type ResolveContext } from './resolve'
import { toBuildMessages } from './messages'

export interface RuntimeFile {
  js: Blob
  map: Uint8Array
}

export interface PlayRuntime {
  files: ReadonlyMap<string, RuntimeFile>
  warnings: BuildMessage[]
  plugin: Plugin
  fallback: boolean
}

export async function compilePlayRuntime(options: ResolveContext, engineFolders: Record<string, string>): Promise<PlayRuntime> {
  const { engine, projectRoot } = options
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
    sourcemap: 'linked',
    sourcesContent: true,
    logLevel: 'silent',
    charset: 'utf8',
    tsconfigRaw: gameTsconfig(engine),
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [{
      name: 'foliage-three-entry',
      setup(builder) {
        builder.onResolve({ filter: /^foliage:three$/ }, () => ({ path: 'three', namespace: 'three-entry' }))
        builder.onLoad({ filter: /.*/, namespace: 'three-entry' }, () => ({ contents: 'export * from "three"', resolveDir: projectRoot }))
      },
    }, gamePlugin({ ...options, entrySource })],
  })

  const files = new Map<string, RuntimeFile>()
  const facades = new Map<string, string>()
  const privateNames = new Set(loaders.values())
  for (const file of result.outputFiles) {
    const name = basename(file.path)
    if (!name.endsWith('.js')) continue
    const map = result.outputFiles.find(other => other.path === file.path + '.map')!
    files.set(name, { js: new Blob([file.contents as Uint8Array<ArrayBuffer>]), map: map.contents })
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
  const runtime: PlayRuntime = {
    files,
    warnings: toBuildMessages(result.warnings, { projectRoot, engineFolders }),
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

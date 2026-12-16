/**
 * Module resolution rules for game bundles.
 *
 *   engine                     → the runtime's `index.ts`
 *   @shared/*                  → `src/shared/*`, for engine files only
 *   three, three/addons/*,
 *   @dimforge/rapier3d-compat,
 *   zod                        → the engine's own node_modules (one copy of each)
 *   anything else              → normal resolution, but project code must stay
 *                                inside the project folder, and packages must
 *                                come from the project's own node_modules
 */
import type { Plugin, ResolveResult } from 'esbuild'
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { ENGINE_PACKAGES, type EnginePaths } from './engine-paths'
import { EDIT_HOST_SPECIFIER, ENTRY_SPECIFIER, LIVE_TABLE_SPECIFIER, RUNTIME_BOOT_SPECIFIER } from './entry'

export interface ResolveContext {
  /** Real path of the project folder. */
  projectRoot: string
  engine: EnginePaths
}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
const key = (path: string) => (caseInsensitive ? resolve(path).toLowerCase() : resolve(path))

/** True when `path` is `root` itself or inside it. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(key(root), key(path))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export type ImporterKind = 'project' | 'engine' | 'other'

export function classifyImporter(importer: string, namespace: string, ctx: ResolveContext): ImporterKind {
  if (namespace === 'foliage') return 'project'
  if (!importer) return 'other'
  const { runtimeDir, sharedDir, nodeModulesDir } = ctx.engine
  if (isInside(runtimeDir, importer) || isInside(sharedDir, importer) || isInside(nodeModulesDir, importer)) return 'engine'
  if (isInside(ctx.projectRoot, importer)) return 'project'
  return 'other'
}

/** Package name of a bare specifier ("three/addons/x.js" → "three"); null for relative or absolute paths. */
export function packageName(specifier: string): string | null {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('\\') ||
    isAbsolute(specifier) || win32.isAbsolute(specifier) || /^[a-z][a-z0-9+.-]*:/i.test(specifier)) return null
  const parts = specifier.split('/')
  if (specifier.startsWith('@')) return parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : null
  return parts[0] || null
}

export function isEnginePackage(specifier: string): boolean {
  const name = packageName(specifier)
  return name !== null && (ENGINE_PACKAGES as readonly string[]).includes(name)
}

const SKIP = { foliageSkip: true }
const PROVIDED = ENGINE_PACKAGES.join(', ')

export interface GamePluginOptions extends ResolveContext {
  /** Source of the virtual entry module, regenerated for every build. */
  entrySource: () => string
  /** Exact relative files required by the generated Play entry, refreshed every pass. */
  entryFiles?: () => readonly string[]
}

// Use the same paths in Play and exports. Leave baseUrl unset so bare imports
// still resolve as packages. The plugin checks access before esbuild maps paths.
export function gameTsconfig(engine: EnginePaths) {
  return {
    compilerOptions: {
      useDefineForClassFields: true,
      verbatimModuleSyntax: false,
      paths: { '@shared/*': [join(engine.sharedDir, '*').replaceAll('\\', '/')] },
    },
  }
}

export function gamePlugin(options: GamePluginOptions): Plugin {
  const { projectRoot, engine } = options
  return {
    name: 'foliage-game',
    setup(build) {
      build.onResolve({ filter: /^foliage:entry$/ }, () => ({ path: ENTRY_SPECIFIER.slice('foliage:'.length), namespace: 'foliage' }))
      // esbuild asks for imports of one module serially. A generated entry
      // may require hundreds of behaviors. Resolve those known paths together
      // in bounded batches, with precisely the same esbuild settings as below.
      // Keep every result (including failures) for the normal policy checks.
      const entryResolutions = new Map<string, ResolveResult>()
      build.onLoad({ filter: /.*/, namespace: 'foliage' }, async ({ path: importer }) => {
        entryResolutions.clear()
        const files = options.entryFiles?.() ?? []
        const batch = 8
        for (let i = 0; i < files.length; i += batch) {
          await Promise.all(files.slice(i, i + batch).map(async file => {
            const path = './' + file
            entryResolutions.set(path, await build.resolve(path, { kind: 'require-call', resolveDir: projectRoot, importer, pluginData: SKIP }))
          }))
        }
        return { contents: options.entrySource(), loader: 'js', resolveDir: projectRoot }
      })

      // Hundreds of imports of the same engine packages resolve from one
      // fixed directory. Share the in-flight lookup too. Keep import
      // and require separate (conditional exports), and recheck on every rebuild.
      const engineResolutions = new Map<string, Promise<ResolveResult>>()
      build.onStart(() => { engineResolutions.clear() })
      build.onResolve({ filter: /.*/ }, async (args) => {
        if ((args.pluginData as typeof SKIP | undefined)?.foliageSkip || args.kind === 'entry-point') return undefined
        const from = classifyImporter(args.importer, args.namespace, options)
        const again = (path: string, resolveDir: string) =>
          build.resolve(path, { kind: args.kind, resolveDir, importer: args.importer, pluginData: SKIP })
        const engineImport = () => {
          const key = `${args.kind}:${args.path}`
          let pending = engineResolutions.get(key)
          if (!pending) {
            pending = again(args.path, dirname(engine.nodeModulesDir))
            engineResolutions.set(key, pending)
          }
          return pending
        }

        if (args.path === RUNTIME_BOOT_SPECIFIER) return { path: join(engine.runtimeDir, 'boot.ts') }
        if (args.path === EDIT_HOST_SPECIFIER) return { path: join(engine.runtimeDir, 'edit', 'host.ts') }
        if (args.path === LIVE_TABLE_SPECIFIER) return { path: join(engine.runtimeDir, 'live.ts') }
        if (args.path === 'engine') return { path: join(engine.runtimeDir, 'index.ts') }

        if (isEnginePackage(args.path)) {
          const result = await engineImport()
          if (result.errors.length || !isInside(engine.nodeModulesDir, result.path)) {
            return { errors: [{ text: `The engine package "${args.path}" could not be loaded. The engine installation may be incomplete.` }] }
          }
          return { path: result.path, namespace: result.namespace, sideEffects: result.sideEffects, suffix: result.suffix }
        }

        if (args.path.startsWith('@shared/')) {
          if (from !== 'engine') {
            return { errors: [{ text: `"${args.path}" is internal to the engine. Game code imports the engine API from "engine".` }] }
          }
          return undefined
        }

        if (from !== 'project') return undefined

        const name = packageName(args.path)
        if (!name && (isAbsolute(args.path) || win32.isAbsolute(args.path) || /^[a-z][a-z0-9+.-]*:/i.test(args.path))) {
          return { errors: [{ text: `Import "${args.path}" uses an absolute path or URL. Game code can only import files inside the project with relative paths.` }] }
        }
        if (!name && !isInside(projectRoot, resolve(args.resolveDir || projectRoot, args.path))) {
          return { errors: [{ text: `Import "${args.path}" leaves the project folder. Game code can only import files inside the project.` }] }
        }
        const known = args.namespace === 'foliage' && args.kind === 'require-call' ? entryResolutions.get(args.path) : undefined
        const result = known ?? await again(args.path, args.resolveDir || projectRoot)
        if (result.errors.length) {
          if (name) {
            return { errors: [{ text: `Package "${name}" was not found. Add it to the game (File › Packages, or install_packages), or use a package the engine provides (${PROVIDED}).` }] }
          }
          return { errors: result.errors.map((e) => ({ text: e.text })) }
        }
        if (result.external) return { errors: [{ text: `Import "${args.path}" cannot be loaded in the game.` }] }
        const allowedRoot = name ? join(projectRoot, 'node_modules') : projectRoot
        if (!isInside(allowedRoot, result.path)) {
          return {
            errors: [{
              text: name
                ? `Package "${name}" was not found in the project's node_modules folder. Add it to the game (File › Packages, or install_packages), or use a package the engine provides (${PROVIDED}).`
                : `Import "${args.path}" leaves the project folder. Game code can only import files inside the project.`,
            }],
          }
        }
        return { path: result.path, namespace: result.namespace, sideEffects: result.sideEffects, suffix: result.suffix }
      })
    },
  }
}

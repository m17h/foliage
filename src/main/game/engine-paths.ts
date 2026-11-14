/**
 * Where the engine's own sources and packages live. Game bundles are built
 * from the engine runtime's TypeScript sources plus the engine's copies of
 * three.js, Rapier and zod, so the build needs real files on disk.
 *
 * Lookup order:
 *   1. `FOLIAGE_ENGINE_ROOT` (a folder laid out like the repository: `src/runtime`,
 *      `src/shared`, `node_modules`), for tests and unusual setups.
 *   2. Packaged app: `<resources>/engine` with `runtime/`, `shared/` and
 *      `node_modules/` (see `packagedLayout`). Must be outside the asar
 *      archive because esbuild's native binary reads files directly.
 *   3. Development: the first ancestor of this file that contains
 *      `src/runtime/boot.ts` and `node_modules/three` (the repository).
 */
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export interface EnginePaths {
  /** Folder with `boot.ts` and `index.ts` of the runtime. */
  runtimeDir: string
  /** Folder mapped to `@shared/*` for engine files. */
  sharedDir: string
  /** `node_modules` that provides three, Rapier and zod. */
  nodeModulesDir: string
}

/** Packages the engine provides to every game; project copies are ignored so there is exactly one of each. */
export const ENGINE_PACKAGES = ['three', '@dimforge/rapier3d-compat', 'zod'] as const

function real(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function complete(paths: EnginePaths): EnginePaths | null {
  const ok = existsSync(join(paths.runtimeDir, 'boot.ts')) && existsSync(join(paths.sharedDir, 'play.ts')) &&
    existsSync(join(paths.nodeModulesDir, 'three', 'package.json'))
  return ok
    ? { runtimeDir: real(paths.runtimeDir), sharedDir: real(paths.sharedDir), nodeModulesDir: real(paths.nodeModulesDir) }
    : null
}

/** Layout of a folder shaped like the repository. */
export function repoLayout(root: string): EnginePaths {
  return {
    runtimeDir: join(root, 'src', 'runtime'),
    sharedDir: join(root, 'src', 'shared'),
    nodeModulesDir: join(root, 'node_modules'),
  }
}

/** Layout shipped next to a packaged app (`extraResources` → `engine/`). */
export function packagedLayout(resourcesPath: string): EnginePaths {
  const root = join(resourcesPath, 'engine')
  return { runtimeDir: join(root, 'runtime'), sharedDir: join(root, 'shared'), nodeModulesDir: join(root, 'node_modules') }
}

let override: EnginePaths | null = null
let cached: EnginePaths | null = null

/** Lets a packaged build (or a test) point the build at another engine location. */
export function setEnginePaths(paths: EnginePaths | null): void {
  override = paths
  cached = null
}

export function findEnginePaths(options: { fromDir?: string; env?: NodeJS.ProcessEnv; resourcesPath?: string } = {}): EnginePaths | null {
  if (override) return override
  const env = options.env ?? process.env
  if (env.FOLIAGE_ENGINE_ROOT) {
    const found = complete(repoLayout(env.FOLIAGE_ENGINE_ROOT))
    if (found) return found
  }
  if (options.resourcesPath) {
    const found = complete(packagedLayout(options.resourcesPath))
    if (found) return found
  }
  let dir = resolve(options.fromDir ?? import.meta.dirname)
  for (;;) {
    const found = complete(repoLayout(dir))
    if (found) return found
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** Cached lookup for the running app. */
export function getEnginePaths(): EnginePaths | null {
  if (override) return override
  if (cached) return cached
  const resourcesPath = typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined
  cached = findEnginePaths({ resourcesPath })
  return cached
}

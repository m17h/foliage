/**
 * Where the program an exported game runs in comes from: a copy of Electron's
 * prebuilt binaries (MIT licensed), the same version the editor runs on.
 *
 * Lookup order:
 *   1. `FOLIAGE_EXPORT_RUNTIME`: a folder laid out like Electron's `dist`
 *      (tests, automation, unusual setups).
 *   2. Packaged editor: `<resources>/game-runtime`, a pristine Electron copy
 *      shipped next to the editor for exports. Recommended for packaged
 *      builds, because the editor's own executable may carry Electron fuses
 *      (only load app.asar, asar integrity) that would stop it from running
 *      a game.
 *   3. Development: `node_modules/electron/dist` of the engine.
 *   4. The editor's own program files (the running executable and the
 *      Electron files next to it), without the editor's app and resources.
 */
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { ExportPlatform } from '@shared/export'

export interface RuntimeSource {
  /** Windows/Linux: the folder with the executable. macOS: the `.app` bundle. */
  dir: string
  /** Executable file name (Windows/Linux) or the `.app` folder name (macOS). */
  executable: string
  origin: 'env' | 'packaged' | 'electron-dist' | 'running-app'
}

export function electronExecutableName(platform: ExportPlatform): string {
  return platform === 'win32' ? 'electron.exe' : platform === 'darwin' ? 'Electron.app' : 'electron'
}

function distSource(dir: string, platform: ExportPlatform, origin: RuntimeSource['origin']): RuntimeSource | null {
  const executable = electronExecutableName(platform)
  return existsSync(join(dir, executable)) ? { dir: platform === 'darwin' ? join(dir, executable) : dir, executable, origin } : null
}

export function findRuntimeSource(options: {
  platform: ExportPlatform
  env?: NodeJS.ProcessEnv
  resourcesPath?: string | null
  nodeModulesDir?: string | null
  execPath: string
}): RuntimeSource | null {
  const { platform } = options
  const env = options.env ?? process.env
  if (env.FOLIAGE_EXPORT_RUNTIME) {
    const found = distSource(resolve(env.FOLIAGE_EXPORT_RUNTIME), platform, 'env')
    if (found) return found
  }
  if (options.resourcesPath) {
    const found = distSource(join(options.resourcesPath, 'game-runtime'), platform, 'packaged')
    if (found) return found
  }
  if (options.nodeModulesDir) {
    const found = distSource(join(options.nodeModulesDir, 'electron', 'dist'), platform, 'electron-dist')
    if (found) return found
  }
  if (platform === 'darwin') {
    // .../Foliage.app/Contents/MacOS/Foliage
    const app = resolve(dirname(options.execPath), '..', '..')
    return app.toLowerCase().endsWith('.app') && existsSync(app) ? { dir: app, executable: basename(app), origin: 'running-app' } : null
  }
  return existsSync(options.execPath) ? { dir: dirname(options.execPath), executable: basename(options.execPath), origin: 'running-app' } : null
}

/** Chromium language files kept (the game shows no browser text; English is the fallback every language uses). */
const KEEP_LOCALES = new Set(['en-us.pak'])

/**
 * Whether a runtime file (relative to the runtime folder, forward slashes) is
 * copied. Windows/Linux: everything but `resources/` (the editor's app, or
 * Electron's default app), other programs (an uninstaller) and most languages.
 * macOS (relative to the .app): everything but `Contents/Resources` except
 * its language folders and icons.
 */
export function keepRuntimeFile(path: string, platform: ExportPlatform, executable: string): boolean {
  const parts = path.split('/')
  const lower = path.toLowerCase()
  if (platform === 'darwin') {
    if (parts[0] !== 'Contents') return false
    if (parts[1] === 'Resources' && parts.length >= 3) return parts[2]!.endsWith('.lproj') || (parts.length === 3 && lower.endsWith('.icns'))
    return true
  }
  const top = parts[0]!.toLowerCase()
  if (top === 'resources') return false
  if (top === 'locales') return parts.length === 1 || KEEP_LOCALES.has(parts.at(-1)!.toLowerCase())
  if (parts.length === 1) {
    if (lower.endsWith('.exe') && path !== executable) return false
    if (lower.endsWith('.pdb') || lower === 'debug.log' || lower.endsWith('.asar')) return false
  }
  return true
}

/** Program file name of the exported game. */
export function gameExecutableName(name: string, platform: ExportPlatform): string {
  return platform === 'win32' ? `${name}.exe` : platform === 'darwin' ? `${name}.app` : name
}

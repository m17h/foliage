/**
 * Setup that only the installed app needs (see electron-builder.yml).
 *
 * - esbuild builds game code by running its own native program. In the
 *   installed app that program sits in `app.asar.unpacked` (a program inside
 *   the asar archive cannot run), but esbuild would look for it inside the
 *   archive, so point it at the unpacked copy before esbuild is first loaded.
 * - Windows groups the taskbar button, pins and notifications by app id; it
 *   must match the id the installer gave the Start menu shortcut.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Must match `appId` in electron-builder.yml. */
export const APP_ID = 'com.foliage.editor'

/** The unpacked esbuild program of an installed app, or null when it is missing. */
export function packagedEsbuildPath(resourcesPath: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const file = platform === 'win32' ? 'esbuild.exe' : join('bin', 'esbuild')
  const path = join(resourcesPath, 'app.asar.unpacked', 'node_modules', '@esbuild', `${platform}-${arch}`, file)
  return existsSync(path) ? path : null
}

export function setupPackagedApp(app: { isPackaged: boolean; setAppUserModelId(id: string): void }): void {
  if (!app.isPackaged) return
  if (!process.env.ESBUILD_BINARY_PATH) {
    const esbuild = packagedEsbuildPath(process.resourcesPath)
    if (esbuild) process.env.ESBUILD_BINARY_PATH = esbuild
    else console.warn('The esbuild program is missing from this installation, so game code cannot be built. Reinstall Foliage.')
  }
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
}

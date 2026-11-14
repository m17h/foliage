/**
 * The app icon while running from source. Packaged builds take their icons
 * from the installer configuration instead (resources/icons: icon.ico for
 * Windows, icon.png for Linux, an .icns made from foliage.iconset for macOS;
 * see scripts/make-foliage-logo.mjs).
 */
import { app, nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

function iconsFolder(): string | null {
  const candidates = [
    join(app.getAppPath(), 'resources', 'icons'),
    resolve(import.meta.dirname, '..', '..', 'resources', 'icons'),
    join(process.cwd(), 'resources', 'icons'),
  ]
  return candidates.find((dir) => existsSync(join(dir, 'icon.png'))) ?? null
}

/** BrowserWindow options that set the window and taskbar icon on Windows and Linux when running from source. */
export function devWindowIcon(): { icon?: string } {
  if (app.isPackaged || process.platform === 'darwin') return {}
  const dir = iconsFolder()
  return dir ? { icon: join(dir, process.platform === 'win32' ? 'icon.ico' : 'icon.png') } : {}
}

/** macOS shows Electron's own icon in the Dock when running from source; show Foliage's instead. */
export function applyDevDockIcon(): void {
  if (app.isPackaged || process.platform !== 'darwin' || !app.dock) return
  const dir = iconsFolder()
  if (dir) app.dock.setIcon(nativeImage.createFromPath(join(dir, 'icon-macos-1024.png')))
}

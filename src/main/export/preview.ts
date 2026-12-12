/** Play exactly the exported web files, under a nested path in a fresh browser session. */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { BrowserWindow, session } from 'electron'
import { safeProjectPath, serveGameFile } from '../game/protocol'

export interface WebBuild {
  folder: string
  files: ReadonlySet<string>
}

const base = 'https://preview.invalid/games/preview/'
const prefixLength = new URL(base).pathname.length
const url = base + 'index.html'
const permissions = new Set(['pointerLock', 'fullscreen', 'keyboardLock'])

export async function previewWebGame(parent: BrowserWindow, build: WebBuild): Promise<void> {
  // A private in-memory partition, with no editor cookies, preload, IPC bridge or listening port.
  const browser = session.fromPartition('web-preview-' + randomUUID(), { cache: false })
  browser.setPermissionRequestHandler((_contents, permission, answer) => answer(permissions.has(permission)))
  browser.setPermissionCheckHandler((_contents, permission) => permissions.has(permission))
  browser.on('will-download', (event) => event.preventDefault())
  browser.webRequest.onBeforeRequest(({ url }, answer) => {
    answer({ cancel: !url.startsWith(base) && !url.startsWith('blob:') && !url.startsWith('data:') })
  })
  browser.protocol.handle('https', (request) => {
    const path = request.url.startsWith(base) && (request.method === 'GET' || request.method === 'HEAD')
      ? safeProjectPath(new URL(request.url).pathname.slice(prefixLength).split('/'))
      : null
    if (!path || !build.files.has(path)) return new Response(null, { status: 404 })
    return serveGameFile(build.folder, join(build.folder, path), request)
  })
  const win = new BrowserWindow({
    parent, width: 1080, height: 680, show: false, backgroundColor: '#11151a',
    webPreferences: { session: browser, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
  })
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, next) => { if (next !== url) event.preventDefault() })
  win.on('page-title-updated', (event, title) => {
    event.preventDefault()
    win.setTitle(`${title} — Web preview`)
  })
  win.once('closed', () => {
    browser.protocol.unhandle('https')
    void browser.clearStorageData().catch(() => undefined)
  })
  try {
    await win.loadURL(url)
    win.show()
  } catch (error) {
    if (!win.isDestroyed()) win.destroy()
    throw error
  }
}

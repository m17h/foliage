/**
 * The main script of an exported game (it becomes `resources/app/main.js`
 * next to a copy of Electron). It shows the game in one window, served from
 * the `age-game://game/` origin like Play mode in the editor:
 *
 *   index.html, game.js            the page and the game's code
 *   project/<path>                 the project files the game carries
 *   engine/decoders/<file>         model decoders (when the game has models)
 *   engine/motion-packs/<id>/<f>   motion pack files the game uses
 *
 * Only files listed in `files.json` are served. The page gets the same strict
 * CSP as in the editor; every request that is not to the game's own origin
 * (or data:/blob:) is cancelled, so the game cannot reach the network. No
 * preload, no Node in the page, no IPC.
 *
 * This file must stay self-contained (Electron and Node built-ins only): the
 * editor compiles it on its own when exporting (src/main/export/shell-source.ts).
 *
 * Checking an export: with FOLIAGE_GAME_CHECK=<folder> the game runs for
 * FOLIAGE_GAME_CHECK_MS (default 8000) milliseconds, then writes
 * <folder>/screenshot.png, console.log and check.json and quits.
 */
import type { BrowserWindow as BrowserWindowType, Event as ElectronEvent, WebContents } from 'electron'

export const SCHEME = 'age-game'
export const ORIGIN = `${SCHEME}://game`

/** Same as the editor's game page (src/main/game/protocol.ts GAME_PAGE_CSP). */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

export interface ShellConfig {
  title: string
  width: number
  height: number
  /** File next to main.js, or null. */
  icon: string | null
  /** Folder (next to main.js) holding the game's files. */
  gameDir: string
  /** Folder name for saved data in the user's application data folder. */
  dataFolder: string
}

/** A request URL -> the game-relative file it asks for, or null (not ours, or an unsafe path). */
export function routeRequest(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== `${SCHEME}:` || url.hostname !== 'game' || url.port || url.username || url.password) return null
  if (url.pathname === '/' || url.pathname === '/index.html') return 'index.html'
  const parts: string[] = []
  for (const encoded of url.pathname.slice(1).split('/')) {
    let part: string
    try {
      part = decodeURIComponent(encoded)
    } catch {
      return null
    }
    if (!part || part.startsWith('.') || /[\\/:\0*?"<>|]/.test(part) || /[\u0000-\u001f]/.test(part) || /[. ]$/.test(part)) return null
    parts.push(part)
  }
  return parts.length ? parts.join('/') : null
}

/** Where the game asks about its window's full screen (runtime/settings.ts SHELL_FULLSCREEN_PATH). */
export const FULLSCREEN_PATH = '/__foliage/fullscreen'

/**
 * A request about full screen: null when it isn't one; `set` null only asks. The game's Settings
 * screen uses it (a controller press is no "user gesture" for the page's own Fullscreen API).
 * This is all the page can ask the shell: no other path, no IPC, no Node.
 */
export function fullscreenRequest(raw: string): { set: boolean | null } | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== `${SCHEME}:` || url.hostname !== 'game' || url.port || url.pathname !== FULLSCREEN_PATH) return null
  const set = url.searchParams.get('set')
  return { set: set === '1' ? true : set === '0' ? false : null }
}

/** Whether the page may load this URL: its own origin, data: and blob: only. */
export function allowedUrl(raw: string): boolean {
  if (raw.startsWith('data:') || raw.startsWith(`blob:${ORIGIN}/`) || raw.startsWith('devtools:')) return true
  return raw === ORIGIN || raw.startsWith(`${ORIGIN}/`)
}

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8', xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  ktx2: 'image/ktx2', hdr: 'image/vnd.radiance', exr: 'image/x-exr', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
  bin: 'application/octet-stream', mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', weba: 'audio/webm', mp4: 'video/mp4',
  webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  otf: 'font/otf', wasm: 'application/wasm',
}

export function mimeType(path: string): string {
  const dot = path.lastIndexOf('.')
  return (dot >= 0 && MIME[path.slice(dot + 1).toLowerCase()]) || 'application/octet-stream'
}

/** A single `bytes=` range; null means the whole file. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header) return null
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  let start: number
  let end: number
  if (!match[1]) {
    const suffix = Number(match[2])
    if (suffix === 0) return 'unsatisfiable'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return 'unsatisfiable'
  return { start, end }
}

// --- the app -------------------------------------------------------------------------------

function start(): void {
  const electron = require('electron') as typeof import('electron')
  const fs = require('node:fs') as typeof import('node:fs')
  const path = require('node:path') as typeof import('node:path')
  const { Readable } = require('node:stream') as typeof import('node:stream')
  const { app, BrowserWindow, Menu, dialog, protocol, session } = electron

  const here = __dirname
  const config = JSON.parse(fs.readFileSync(path.join(here, 'game.json'), 'utf8')) as ShellConfig
  const gameDir = path.join(here, config.gameDir)
  const served = new Set<string>(JSON.parse(fs.readFileSync(path.join(here, 'files.json'), 'utf8')) as string[])
  const check = process.env.FOLIAGE_GAME_CHECK || null

  app.setName(config.title)
  // Export checks must not read or modify an installed player's progress.
  const data = check ? path.resolve(check, 'profile') : path.join(app.getPath('appData'), config.dataFolder)
  if (check) fs.mkdirSync(data, { recursive: true })
  app.setPath('userData', data)
  if (!check && !app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
  ])
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'windowMenu' }]) : null)

  const headers = (type: string, extra: Record<string, string> = {}) => ({
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': CSP,
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  })
  const notFound = () => new Response('Not found.', { status: 404, headers: headers('text/plain; charset=utf-8') })

  const serve = async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
    const screenAsk = fullscreenRequest(request.url)
    if (screenAsk) {
      if (win && screenAsk.set !== null && win.isFullScreen() !== screenAsk.set) win.setFullScreen(screenAsk.set)
      return new Response(JSON.stringify({ fullscreen: screenAsk.set ?? win?.isFullScreen() ?? false }), { status: 200, headers: headers('application/json; charset=utf-8') })
    }
    const file = routeRequest(request.url)
    if (!file || !served.has(file)) return notFound()
    const full = path.join(gameDir, ...file.split('/'))
    let size: number
    try {
      const info = await fs.promises.stat(full)
      if (!info.isFile()) return notFound()
      size = info.size
    } catch {
      return notFound()
    }
    const base = headers(mimeType(file), { 'Accept-Ranges': 'bytes' })
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { ...base, 'Content-Length': String(size) } })
    const range = parseRange(request.headers.get('range'), size)
    if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
    const startAt = range?.start ?? 0
    const endAt = range?.end ?? size - 1
    const body = size === 0 ? null : (Readable.toWeb(fs.createReadStream(full, { start: startAt, end: endAt })) as ReadableStream<Uint8Array>)
    return new Response(body, {
      status: range ? 206 : 200,
      headers: { ...base, 'Content-Length': String(size === 0 ? 0 : endAt - startAt + 1), ...(range ? { 'Content-Range': `bytes ${startAt}-${endAt}/${size}` } : {}) },
    })
  }

  const logLines: string[] = []
  const blocked: string[] = []
  const log = (line: string) => {
    if (check && logLines.length < 5000) logLines.push(line)
  }

  let win: BrowserWindowType | null = null

  const runCheck = (contents: WebContents) => {
    const delay = Math.max(1000, Number(process.env.FOLIAGE_GAME_CHECK_MS) || 8000)
    setTimeout(() => {
      void (async () => {
        const out = check!
        fs.mkdirSync(out, { recursive: true })
        let state: unknown = null
        try {
          state = await contents.executeJavaScript(
            `(() => { const g = window.__game; return g ? { scene: g.scenePath, time: g.time, entities: g.entities.length,
              rules: g.world.findByBehavior('GameRules')[0]?.get('GameRules')?.state,
              canvas: !!document.querySelector('canvas') } : null })()`,
            true,
          )
        } catch (error) {
          state = { error: String(error) }
        }
        try {
          const image = await contents.capturePage()
          fs.writeFileSync(path.join(out, 'screenshot.png'), image.toPNG())
        } catch (error) {
          log(`[check] screenshot failed: ${String(error)}`)
        }
        fs.writeFileSync(path.join(out, 'console.log'), logLines.join('\n'))
        fs.writeFileSync(path.join(out, 'check.json'), JSON.stringify({ title: win?.getTitle() ?? null, url: contents.getURL(), state, blocked }, null, 2))
        app.exit(0)
      })()
    }, delay)
  }

  const createWindow = () => {
    const { workAreaSize } = electron.screen.getPrimaryDisplay()
    const width = Math.min(config.width, Math.max(640, workAreaSize.width - 80))
    const height = Math.min(config.height, Math.max(360, workAreaSize.height - 80))
    win = new BrowserWindow({
      title: config.title,
      width,
      height,
      useContentSize: true,
      minWidth: 480,
      minHeight: 270,
      backgroundColor: '#000000',
      show: false,
      skipTaskbar: !!check,
      fullscreenable: true,
      autoHideMenuBar: true,
      ...(config.icon && process.platform !== 'darwin' ? { icon: path.join(here, config.icon) } : {}),
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        autoplayPolicy: 'no-user-gesture-required',
        devTools: !!process.env.FOLIAGE_GAME_DEVTOOLS,
      },
    })
    const contents = win.webContents
    // Full screen is kept between plays (the game's Settings, F11): in the player's app data folder.
    const stateFile = path.join(app.getPath('userData'), 'window.json')
    try {
      if ((JSON.parse(fs.readFileSync(stateFile, 'utf8')) as { fullscreen?: unknown }).fullscreen === true && !check) win.setFullScreen(true)
    } catch {
      // No state yet (the first play) or unreadable: a window.
    }
    const keepState = () => {
      try {
        fs.writeFileSync(stateFile, JSON.stringify({ fullscreen: !!win?.isFullScreen() }))
      } catch {
        // The folder can't be written: it starts as a window next time.
      }
    }
    win.on('enter-full-screen', keepState)
    win.on('leave-full-screen', keepState)
    win.on('page-title-updated', (event) => event.preventDefault())
    win.once('ready-to-show', () => {
      if (!check) return win?.show()
      // A check runs beside someone's work: the game is drawn, but off the screen and without taking the keyboard.
      win?.setPosition(-32000, -32000)
      win?.showInactive()
    })
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (!allowedUrl(url)) event.preventDefault()
    })
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !win) return
      // F11 (and Alt+Enter, Ctrl+Cmd+F on macOS) switches full screen.
      if (input.key === 'F11' || (input.alt && input.key === 'Enter') || (process.platform === 'darwin' && input.meta && input.control && input.key.toLowerCase() === 'f')) {
        event.preventDefault()
        win.setFullScreen(!win.isFullScreen())
      }
    })
    contents.on('console-message', (...args: unknown[]) => {
      const first = args[0] as ElectronEvent & { level?: string; message?: string }
      const level = typeof first?.level === 'string' ? first.level : String(args[1] ?? 'info')
      const message = typeof first?.message === 'string' ? first.message : String(args[2] ?? '')
      log(`[${level}] ${message}`)
    })
    contents.on('render-process-gone', (_event, details) => {
      log(`[crash] ${details.reason}`)
      if (check) return
      dialog.showErrorBox(config.title, `The game stopped unexpectedly (${details.reason}). Please start it again.`)
      app.quit()
    })
    if (check) contents.once('did-finish-load', () => runCheck(contents))
    void win.loadURL(`${ORIGIN}/index.html`)
  }

  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.on('window-all-closed', () => app.quit())

  void app.whenReady().then(() => {
    const ses = session.defaultSession
    protocol.handle(SCHEME, serve)
    // No network: anything that is not the game's own origin (or data:/blob:) is cancelled.
    ses.webRequest.onBeforeRequest((details, callback) => {
      const ok = allowedUrl(details.url)
      if (!ok) {
        blocked.push(details.url.slice(0, 200))
        log(`[blocked] ${details.url.slice(0, 200)}`)
      }
      callback({ cancel: !ok })
    })
    const allowed = new Set(['pointerLock', 'fullscreen', 'keyboardLock'])
    ses.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed.has(permission)))
    ses.setPermissionCheckHandler((_contents, permission) => allowed.has(permission))
    if (config.icon && process.platform === 'darwin') app.dock?.setIcon(electron.nativeImage.createFromPath(path.join(here, config.icon)))
    createWindow()
  })
}

declare const __FOLIAGE_GAME_SHELL__: boolean | undefined
// Runs only as the exported game's main script (the export defines this when compiling the file).
if (typeof __FOLIAGE_GAME_SHELL__ !== 'undefined' && __FOLIAGE_GAME_SHELL__) start()

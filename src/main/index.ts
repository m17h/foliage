import { app, BrowserWindow, Menu, nativeTheme, shell } from 'electron'
import { join } from 'node:path'
import type { AppInfo } from '@shared/ipc'
import { playShortcut } from './app-shortcuts'
import { registerAgentIpc, repliesRunning, shutdownAgents } from './agent'
import { registerConnectionsIpc } from './connections'
import { emit, handle, listen, setMainWindow } from './context'
import { DEV_SEAMS } from './dev-seams'
import { registerEngineRpc } from './engine-rpc'
import { registerEditorCapture } from './editor-capture'
import { registerGame, registerGameScheme, secureGameFrames, stopGameService } from './game'
import { registerExport } from './export'
import { registerMusic, shutdownInstrumentSandbox } from './music'
import { registerPixelIpc, shutdownPaintSandbox } from './pixel'
import { registerMotionIpc } from './motion'
import { registerMyEffectsIpc } from './my-effects'
import { registerProjectIpc } from './project'
import { registerLiveNumbers } from './live-numbers'
import { closeProject } from './project/service'
import { CloseHandshake } from './close-handshake'
import { applyDevDockIcon, devWindowIcon } from './app-icon'
import { migrateUserData } from './user-data-migration'
import { LEGACY } from '@shared/naming'
import { setupPackagedApp } from './packaged'
import { ThumbCache } from './thumbs'
import { registerUpdates } from './updates'
import { hideHostWindow, hostAddress, prepareHostApp, runHost } from './experiments/host-main'

declare const __APP_VERSION__: string

const APP_NAME = 'Foliage'
/** Must match --color-app in the renderer theme to avoid a flash on startup. */
const WINDOW_BACKGROUND = '#0c0d10'
/** Height of the custom title bar; the native window controls are sized to it. */
const TITLE_BAR_HEIGHT = 40

const isDev = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL)
/** Set once the app has committed to quitting; window close is no longer intercepted. */
let quitting = false

// Dev automation (screenshots) can run several instances side by side.
if (DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_USER_DATA) app.setPath('userData', process.env.FOLIAGE_USER_DATA)
// Quiet capture runs live off-screen: Chromium must not treat the window as hidden (frames, workers, uploads keep going).
if (DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_SHOT_QUIET === '1') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

app.setName(APP_NAME)
setupPackagedApp(app)
/** A hidden editor for the main Foliage (experiments/host-main.ts): never shown, no settings of its own to migrate. */
const editorHost = hostAddress()
if (editorHost) prepareHostApp()
// Settings saved under the product's old name are copied over on the first start (automation: only from FOLIAGE_LEGACY_USER_DATA).
if (!editorHost) {
  const automated = DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_USER_DATA
  const legacy = automated ? process.env.FOLIAGE_LEGACY_USER_DATA : join(app.getPath('appData'), LEGACY.productName)
  const migrated = legacy ? migrateUserData(legacy, app.getPath('userData')) : null
  if (migrated?.state === 'failed') console.warn(`Could not copy the settings saved under the old name: ${migrated.error}`)
}
// The game origin must be registered as privileged before the app is ready.
registerGameScheme()

/** How long the renderer gets to flush unsaved work before the window closes anyway (not counting time the user spends answering "Save your changes?"). */
const CLOSE_FLUSH_TIMEOUT_MS = 3000
/** Asks the renderer to save pending edits (and the user about unsaved ones) before closing. */
const closeHandshake = new CloseHandshake(() => emit('app:closeRequested', null), CLOSE_FLUSH_TIMEOUT_MS)

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: APP_NAME,
    ...devWindowIcon(),
    backgroundColor: WINDOW_BACKGROUND,
    // Custom title bar with native window controls on both platforms.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : {
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: '#a3a8b3',
            height: TITLE_BAR_HEIGHT,
          },
        }),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  window.once('ready-to-show', () => {
    if (editorHost) {
      hideHostWindow(window)
      return
    }
    // Automated capture runs (scripts/shot.mjs, FOLIAGE_SHOT_QUIET=1): never take the user's focus or screen:
    // shown without activating, far off-screen, and kept drawing at full speed there.
    if (DEV_SEAMS && process.env.FOLIAGE_SHOT && process.env.FOLIAGE_SHOT_QUIET === '1') {
      window.webContents.setBackgroundThrottling(false)
      window.setPosition(-32000, -32000)
      window.showInactive()
      return
    }
    window.show()
  })

  // Closing waits for the renderer to write unsaved scene edits to disk.
  let closing = false
  window.on('close', (event) => {
    if (quitting || closing) {
      if (!quitting) event.preventDefault()
      return
    }
    event.preventDefault()
    closing = true
    void closeHandshake.request().then((outcome) => {
      closing = false
      if (outcome === 'close' && !window.isDestroyed()) window.destroy()
    })
  })

  // Never navigate the app window away or open child windows; hand links to the OS browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) event.preventDefault()
  })
  window.webContents.on('will-redirect', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  secureGameFrames(window)

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (isDev && devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))

  return window
}

/**
 * The editor draws its own menus in the title bar. Electron's default menu
 * would still claim Ctrl+R / Ctrl+W, so it is removed on Windows and Linux.
 * macOS always has a menu bar; it keeps the standard app, edit and window
 * menus so Cmd+Q, clipboard shortcuts and window management work as expected.
 */
function installApplicationMenu(): void {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
    )
  } else {
    Menu.setApplicationMenu(null)
  }
}

/** With no application menu there are no built-in accelerators; keep DevTools reachable in development. */
function enableDevToolsShortcut(window: BrowserWindow): void {
  if (app.isPackaged) return
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const toggle =
      input.key === 'F12' ||
      (input.key.toLowerCase() === 'i' && input.shift && (input.control || input.meta))
    if (!toggle) return
    event.preventDefault()
    window.webContents.toggleDevTools()
  })
}

/**
 * Mod+K (Find anything) and the play keys from anywhere in the window: text
 * fields, open menus, dialogs and the running game's frame (whose keys never
 * reach the editor page, so F6 pauses a game that has the keyboard). Handled
 * here once, so they behave the same in every state; the page never sees
 * these keys itself.
 */
function forwardAppShortcuts(window: BrowserWindow): void {
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const play = playShortcut(input)
    if (play) {
      event.preventDefault()
      // Holding F7 steps on; the others act once per press.
      if (input.isAutoRepeat && play !== 'play.step') return
      emit('app:shortcut', { command: play })
      return
    }
    if (input.isAutoRepeat) return
    const mod = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
    if (!mod || input.shift || input.alt || input.key.toLowerCase() !== 'k') return
    event.preventDefault()
    emit('app:shortcut', { command: 'palette' })
  })
}

function registerAppIpc(): void {
  handle('app:getInfo', (): AppInfo => ({
    name: APP_NAME,
    // Injected at build time: app.getVersion() reports Electron's own version
    // when the app is launched from a bare script path during development.
    version: __APP_VERSION__,
    platform: process.platform as AppInfo['platform'],
    dev: isDev,
    ...(editorHost ? { host: true } : {}),
  }))
  // Thumbnails drawn once and read back in later sessions (the effect picker's moving pictures).
  const thumbs = new ThumbCache(join(app.getPath('userData'), 'thumbs'))
  handle('thumbs:read', (kind, key) => thumbs.read(kind, key))
  handle('thumbs:write', (kind, key, base64) => thumbs.write(kind, key, base64))
}

void app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark'
  applyDevDockIcon()
  installApplicationMenu()

  registerAppIpc()
  listen('app:closeReady', () => closeHandshake.ready())
  listen('app:closeWaiting', () => closeHandshake.waiting())
  listen('app:closeCancelled', () => closeHandshake.cancelled())
  registerEngineRpc()
  registerEditorCapture()
  registerProjectIpc()
  registerAgentIpc()
  registerConnectionsIpc()
  registerGame()
  registerLiveNumbers()
  registerExport()
  registerMusic()
  registerPixelIpc()
  registerMotionIpc()
  registerMyEffectsIpc()
  registerUpdates({ hidden: Boolean(editorHost), busy: repliesRunning, leave })

  const open = () => {
    const window = createMainWindow()
    enableDevToolsShortcut(window)
    forwardAppShortcuts(window)
    setMainWindow(window)
    window.on('closed', () => setMainWindow(null))
    return window
  }
  const window = open()
  if (editorHost) runHost(editorHost)
  else if (DEV_SEAMS && !app.isPackaged) void import('./dev-automation').then((m) => m.runDevAutomation(window))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) open()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/** Saves the user's work, shuts everything down, then calls `then`. False when they chose to keep working, or Foliage is quitting already. */
async function leave(then: () => void): Promise<boolean> {
  if (quitting) return false
  quitting = true
  if (await closeHandshake.request() === 'cancel') {
    quitting = false
    return false
  }
  shutdownPaintSandbox()
  shutdownInstrumentSandbox()
  void import('./pictures/draw-sandbox').then((m) => m.shutdownDrawSandbox())
  await Promise.allSettled([shutdownAgents(), closeProject(), stopGameService()])
  then()
  return true
}

app.on('before-quit', (event) => {
  if (quitting) return
  event.preventDefault()
  void leave(() => app.quit())
})

/**
 * Play mode in the main process: the game build service, the `age-game://`
 * origin that serves the running game, frame security for that origin, and
 * the main-process engine methods (`game.check`, `game.capture`).
 */
import { protocol, session, webFrameMain, type BrowserWindow, type WebContents } from 'electron'
import { GAME_ORIGIN, GAME_SCHEME } from '@shared/play'
import type { EngineCapture } from '@shared/engine-rpc'
import { getMainWindow, handle, listen } from '../context'
import { invokeEngine, registerLocalEngineMethod } from '../engine-rpc'
import { handleGameRequest } from './protocol'
import { endGameFrames, trackGameFrame } from './processes'
import { setGameRunning } from './keep-running'
import { buildGame, getServedBuild, mapStacks, startGameService, stopGameService } from './service'

/** Must run before the app is ready. */
export function registerGameScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: GAME_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
    },
  ])
}

/** Permissions the game page may use; everything else (camera, mic, location, ...) is denied. */
const GAME_PERMISSIONS = new Set(['pointerLock', 'fullscreen', 'keyboardLock'])

function isGameUrl(url: string | undefined | null): boolean {
  return typeof url === 'string' && (url === GAME_ORIGIN || url.startsWith(`${GAME_ORIGIN}/`))
}

function installPermissionPolicy(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (isGameUrl(details.requestingUrl)) callback(GAME_PERMISSIONS.has(permission))
    else callback(true)
  })
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
    if (isGameUrl(requestingOrigin)) return GAME_PERMISSIONS.has(permission)
    return true
  })
}

/** Keeps the game frame on its own origin (no navigating away; popups are denied for the window already) and tracks its processes. */
export function secureGameFrames(window: BrowserWindow): void {
  const contents: WebContents = window.webContents
  contents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) return
    const url = event.url
    // Game frames (and anything else framed by the editor) may only show the game origin.
    if (!isGameUrl(url) && url !== 'about:blank') event.preventDefault()
  })
  contents.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame, processId, routingId) => {
    if (isMainFrame || !isGameUrl(url)) return
    const frame = webFrameMain.fromId(processId, routingId)
    if (frame?.name && frame.osProcessId !== contents.getOSProcessId()) trackGameFrame(frame.name, frame.osProcessId)
  })
}

const MAX_CAPTURE = 4096

async function captureGame(maxSize = 1280): Promise<EngineCapture> {
  const window = getMainWindow()
  if (!window) throw new Error('The editor window is not available.')
  const rect = await invokeEngine('game.viewRect', {})
  const zoom = window.webContents.getZoomFactor()
  const area = {
    x: Math.max(0, Math.round(rect.x * zoom)),
    y: Math.max(0, Math.round(rect.y * zoom)),
    width: Math.max(1, Math.round(rect.width * zoom)),
    height: Math.max(1, Math.round(rect.height * zoom)),
  }
  let image = await window.webContents.capturePage(area)
  if (image.isEmpty()) throw new Error('The game could not be captured. Is the editor window minimized or hidden?')
  const limit = Math.max(16, Math.min(MAX_CAPTURE, Math.floor(maxSize)))
  const size = image.getSize()
  const scale = Math.min(1, limit / Math.max(size.width, size.height))
  if (scale < 1) {
    image = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'good' })
  }
  const final = image.getSize()
  return { mimeType: 'image/jpeg', base64: image.toJPEG(88).toString('base64'), width: final.width, height: final.height }
}

/** Call once the app is ready. Returns a function that stops the build service. */
export function registerGame(): () => void {
  protocol.handle(GAME_SCHEME, (request) => handleGameRequest(request, { getBuild: getServedBuild }))
  installPermissionPolicy()
  handle('game:build', (options) => buildGame({ force: options?.force === true }))
  handle('game:mapStacks', (buildId, stacks) => mapStacks(buildId, stacks))
  listen('game:running', (value) => {
    const contents = getMainWindow()?.webContents
    if (contents) setGameRunning(contents, value === true)
  })
  // Give the browser a moment to process the frame removal the renderer just made.
  handle('game:endFrames', (names) => endGameFrames(Array.isArray(names) ? names : [], getMainWindow()?.webContents.getOSProcessId() ?? -1))
  registerLocalEngineMethod('game.check', async () => {
    const build = await buildGame({ force: true })
    if (!build) throw new Error('No project is open.')
    const { result } = build
    return {
      ok: result.ok,
      buildId: result.id,
      durationMs: result.durationMs,
      errors: result.errors,
      warnings: result.warnings,
      behaviorFiles: result.behaviorFiles,
    }
  })
  registerLocalEngineMethod('game.capture', (params) => captureGame(params.maxSize))
  return startGameService()
}

export { stopGameService }

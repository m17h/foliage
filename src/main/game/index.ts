/**
 * Play mode in the main process: the game build service, the `age-game://`
 * origin that serves the running game, frame security for that origin, and
 * the main-process engine methods (`game.check` with the type check, `game.capture`).
 */
import { nativeImage, protocol, session, webFrameMain, type BrowserWindow, type WebContents } from 'electron'
import { GAME_ORIGIN, GAME_SCHEME } from '@shared/play'
import type { CaptureColliders, EngineCapture } from '@shared/engine-rpc'
import { emit, getMainWindow, handle, listen } from '../context'
import { invokeEngine, registerLocalEngineMethod } from '../engine-rpc'
import { capturePageWithin, drawsNow, looksBlank } from '../editor-capture'
import { handleGameRequest, routeGameUrl } from './protocol'
import { playUsage } from './play-usage'
import { packStore } from '../motion'
import { endGameFrames, trackGameFrame } from './processes'
import { setGameRunning } from './keep-running'
import { buildGame, getServedBuild, getRuntimeFile, mapStacks, onGameBuilt, startGameService, stopGameService } from './service'
import { checkTypesForBuild, enableGameTypeChecks, typeCheckForConsole } from './type-report'
import { createConsoleTypeChecker } from './type-console'
import { keptStartNotes } from './kept-start'
import { darknessNote, measureDarkness } from './darkness'
import { compositionNote } from './composition'
import { getCurrentProject } from '../project/state'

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
    const project = getCurrentProject()
    if (frame && project && contents === getMainWindow()?.webContents) playUsage.start(project.path, frame.name)
    if (frame?.name && frame.osProcessId !== contents.getOSProcessId()) trackGameFrame(frame.name, frame.osProcessId)
  })
}

const MAX_CAPTURE = 4096

/**
 * The game as the user sees it; `colliders`: with the physics outlines drawn over it (the game draws them
 * on its frames while the picture is taken, then stops).
 */
async function captureGame(maxSize = 1280, colliders?: CaptureColliders, navmesh?: boolean): Promise<EngineCapture> {
  if (navmesh) return captureNavmesh(maxSize)
  if (!colliders) return captureGameView(maxSize)
  await invokeEngine('game.outlines', { on: true, tiles: colliders !== 'objects' })
  try {
    // A frame or two for the game page to draw them and the window to show it.
    await new Promise((resolve) => setTimeout(resolve, 60))
    return await captureGameView(maxSize)
  } finally {
    await invokeEngine('game.outlines', { on: false }).catch(() => undefined)
  }
}

/** A picture with the navmesh over the game (3D: where walkers can go); asking for it bakes one if the scene had none yet. */
async function captureNavmesh(maxSize: number): Promise<EngineCapture> {
  await invokeEngine('game.navmesh', { on: true })
  try {
    // Time to bake (a scene nobody walked in yet) and draw.
    await new Promise((resolve) => setTimeout(resolve, 300))
    return await captureGameView(maxSize)
  } finally {
    await invokeEngine('game.navmesh', { on: false }).catch(() => undefined)
  }
}

async function captureGameView(maxSize = 1280): Promise<EngineCapture> {
  const window = getMainWindow()
  if (!window) throw new Error('The editor window is not available.')
  // Only the game: editor overlays over it (the Sliders panel, play hints, menus, toasts) are hidden for the picture
  // (renderer/src/shell/clean-capture.ts).
  const contents = window.webContents
  await contents.executeJavaScript(`document.documentElement.dataset.cleanCapture = ''; new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(true))); setTimeout(() => r(false), 400) })`, true).catch(() => false)
  let image: Electron.NativeImage
  let subjects: Parameters<typeof compositionNote>[0]
  let current = true
  try {
    // A window that is not being drawn (covered or minimized) gives a black or an out-of-date picture.
    current = await drawsNow(contents)
    // Sample the view after waiting for the compositor, close to the actual picture.
    const rect = await invokeEngine('game.viewRect', {})
    subjects = rect.subjects
    const zoom = contents.getZoomFactor()
    const area = {
      x: Math.max(0, Math.round(rect.x * zoom)),
      y: Math.max(0, Math.round(rect.y * zoom)),
      width: Math.max(1, Math.round(rect.width * zoom)),
      height: Math.max(1, Math.round(rect.height * zoom)),
    }
    image = current ? await capturePageWithin(contents, area) : nativeImage.createEmpty()
  } finally {
    void contents.executeJavaScript('delete document.documentElement.dataset.cleanCapture', true).catch(() => undefined)
  }
  // A window covered, minimized or hidden when play began is not composited: its picture is empty or black
  // although the game runs. Then the game renders a frame and sends its canvas (without its HTML).
  if (!current || image.isEmpty() || looksBlank(image)) {
    const canvas = await invokeEngine('game.canvasCapture', { maxSize: Math.max(16, Math.min(MAX_CAPTURE, Math.floor(maxSize))) }).catch(() => null)
    if (canvas) return { ...canvas, note: ['The editor window is covered or minimized, so this is the picture the game renders, without HTML it draws over it (HUD, menus).', compositionNote(subjects)].filter(Boolean).join(' ') }
    if (image.isEmpty()) throw new Error('The game could not be captured. Is the editor window minimized or hidden?')
  }
  const limit = Math.max(16, Math.min(MAX_CAPTURE, Math.floor(maxSize)))
  const size = image.getSize()
  const scale = Math.min(1, limit / Math.max(size.width, size.height))
  if (scale < 1) {
    image = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'good' })
  }
  const final = image.getSize()
  // A picture mostly near-black (a murky cave or night): said in numbers, since it is easy to miss by eye (darkness.ts).
  const bytes = image.toBitmap()
  const note = darknessNote(measureDarkness(bytes, final.width, final.height)) ?? compositionNote(subjects, { bytes, ...final })
  return { mimeType: 'image/jpeg', base64: image.toJPEG(88).toString('base64'), width: final.width, height: final.height, ...(note ? { note } : {}) }
}

/** Call once the app is ready. Returns a function that stops the build service. */
export function registerGame(): () => void {
  protocol.handle(GAME_SCHEME, (request) => handleGameRequest(request, { getBuild: getServedBuild, getRuntimeFile, readPackFile: (id, file) => packStore().read(id, file) }))
  installPermissionPolicy()
  // Only count requests made by the Play frame, not World thumbnails, the
  // code inspector or an exported game. A range read counts for media too.
  const requests = session.defaultSession.webRequest
  requests.onCompleted({ urls: [GAME_ORIGIN + '/project/*'] }, ({ frame, method, statusCode, url, webContentsId }) => {
    if (!frame || method !== 'GET' || (statusCode !== 200 && statusCode !== 206) || webContentsId !== getMainWindow()?.webContents.id) return
    const project = getCurrentProject()
    const route = routeGameUrl(url)
    if (project && route.kind === 'project') playUsage.loaded(project.path, frame.name, route.path)
  })
  enableGameTypeChecks()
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
      types: await checkTypesForBuild(build.projectPath, result),
      // Behaviors that would pull their object back after a hand move in the paused game (kept-start.ts).
      ...(await keptStartNotes(build.projectPath, result.behaviorFiles).then((notes) => (notes.length ? { notes } : {}), () => ({}))),
    }
  })
  registerLocalEngineMethod('game.capture', (params) => captureGame(params.maxSize, params.colliders, params.navmesh))
  // Type errors reach the user too: the Console lists them after each successful build (type-console.ts).
  const typeChecks = createConsoleTypeChecker(typeCheckForConsole, (types) => emit('game:types', types))
  const stopTypes = onGameBuilt((info) => typeChecks.afterBuild(info))
  handle('game:types', () => {
    const project = getCurrentProject()
    return project ? typeChecks.latest(project.path) : null
  })
  const stopService = startGameService()
  return () => {
    requests.onCompleted(null)
    stopTypes()
    typeChecks.dispose()
    stopService()
  }
}

export { stopGameService }

/**
 * Play mode in the main process: the game build service, the `age-game://`
 * origin that serves the running game, frame security for that origin, and
 * the main-process engine methods (`game.check` with the type check, `game.capture`).
 */
import { protocol, session, webFrameMain, type BrowserWindow, type WebContents } from 'electron'
import { GAME_ORIGIN, GAME_SCHEME } from '@shared/play'
import type { EngineCapture, EngineRpcParams, EngineRpcResult } from '@shared/engine-rpc'
import { PLAYER_VIEW, saneViewSize, type PictureSize, type ViewSize } from '@shared/player-view'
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
import { closeLayout, inTurn, isLaidOut, withLayout } from './picture-layout'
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

/** The size of the last picture taken of the game: `game.pick` reads its points in it. */
let lastSize: PictureSize = PLAYER_VIEW

type CaptureOptions = EngineRpcParams<'game.capture'>

/**
 * The game as a player sees it (`size`: another size, or "panel", as the user sees it now); `colliders`: with
 * the physics outlines drawn over it (the game draws them on its frames while the picture is taken, then stops).
 */
async function captureGame(options: CaptureOptions): Promise<EngineCapture> {
  const { colliders, navmesh } = options
  if (navmesh) return captureNavmesh(options)
  if (!colliders) return captureGameView(options)
  await invokeEngine('game.outlines', { on: true, tiles: colliders !== 'objects' })
  try {
    // A frame or two for the game page to draw them and the window to show it.
    await new Promise((resolve) => setTimeout(resolve, 60))
    return await captureGameView(options)
  } finally {
    await invokeEngine('game.outlines', { on: false }).catch(() => undefined)
  }
}

/** A picture with the navmesh over the game (3D: where walkers can go); asking for it bakes one if the scene had none yet. */
async function captureNavmesh(options: CaptureOptions): Promise<EngineCapture> {
  await invokeEngine('game.navmesh', { on: true })
  try {
    // Time to bake (a scene nobody walked in yet) and draw.
    await new Promise((resolve) => setTimeout(resolve, 300))
    return await captureGameView(options)
  } finally {
    await invokeEngine('game.navmesh', { on: false }).catch(() => undefined)
  }
}

type Subjects = Parameters<typeof compositionNote>[0]
interface Taken {
  image: Electron.NativeImage
  subjects: Subjects
  note?: string
}

const NO_PICTURE = 'The game could not be captured. Is the editor window minimized or hidden?'

/** A busy computer can miss a picture it gives a moment later: asked twice. */
async function captureGameView(options: CaptureOptions): Promise<EngineCapture> {
  try {
    return await captureOnce(options)
  } catch (error) {
    if (!(error instanceof Error) || error.message !== NO_PICTURE) throw error
    await new Promise((resolve) => setTimeout(resolve, 1500))
    return captureOnce(options)
  }
}

async function captureOnce({ maxSize = 1280, size = PLAYER_VIEW, more }: CaptureOptions): Promise<EngineCapture> {
  const window = getMainWindow()
  if (!window) throw new Error('The editor window is not available.')
  const limit = Math.max(16, Math.min(MAX_CAPTURE, Math.floor(maxSize)))
  const asked = size === 'panel' ? size : saneViewSize(size)
  lastSize = asked
  // A window that is not being drawn (covered or minimized) gives a black or an out-of-date picture.
  const drawn = isLaidOut(asked) || (await drawsSoon(window))
  const taken: Taken | null = !drawn ? null : ((asked === 'panel' ? null : await takeLaidOut(window, asked, more === true)) ?? (await takePanel(window, asked)))
  // A window covered, minimized or hidden when play began is not composited: its picture is empty or black
  // although the game runs. Then the game renders a frame and sends its canvas (without its HTML).
  if (!taken || taken.image.isEmpty() || looksBlank(taken.image)) {
    const subjects = taken?.subjects
    const canvas = await invokeEngine('game.canvasCapture', { maxSize: limit, ...(asked === 'panel' ? {} : { size: asked }) }).catch(() => null)
    if (canvas) return { ...canvas, note: ['The editor window is not drawing (covered, minimized or busy), so this is the picture the game renders, without HTML it draws over it (HUD, menus).', compositionNote(subjects)].filter(Boolean).join(' ') }
    if (!taken || taken.image.isEmpty()) throw new Error(NO_PICTURE)
  }
  let { image } = taken
  const whole = image.getSize()
  const scale = Math.min(1, limit / Math.max(whole.width, whole.height))
  if (scale < 1) {
    image = image.resize({ width: Math.max(1, Math.round(whole.width * scale)), height: Math.max(1, Math.round(whole.height * scale)), quality: 'good' })
  }
  const final = image.getSize()
  // A picture mostly near-black (a murky cave or night): said in numbers, since it is easy to miss by eye (darkness.ts).
  const bytes = image.toBitmap()
  const note = [taken.note, darknessNote(measureDarkness(bytes, final.width, final.height)) ?? compositionNote(taken.subjects, { bytes, ...final })].filter(Boolean).join(' ')
  return { mimeType: 'image/jpeg', base64: image.toJPEG(88).toString('base64'), width: final.width, height: final.height, ...(note ? { note } : {}) }
}

/** A window in plain sight that does not draw is busy (a new scene's shaders): asked once more. */
async function drawsSoon(window: BrowserWindow): Promise<boolean> {
  if (await drawsNow(window.webContents)) return true
  if (window.isDestroyed() || window.isMinimized() || !window.isVisible()) return false
  await new Promise((resolve) => setTimeout(resolve, 500))
  return drawsNow(window.webContents)
}

const zoomed = (contents: WebContents, rect: { x: number; y: number; width: number; height: number }): Electron.Rectangle => {
  const zoom = contents.getZoomFactor()
  return {
    x: Math.max(0, Math.round(rect.x * zoom)),
    y: Math.max(0, Math.round(rect.y * zoom)),
    width: Math.max(1, Math.round(rect.width * zoom)),
    height: Math.max(1, Math.round(rect.height * zoom)),
  }
}

/** The game laid out at a player's size where nobody sees it (picture-layout.ts); null when that could not be done. */
async function takeLaidOut(window: BrowserWindow, size: ViewSize, keep: boolean): Promise<Taken | null> {
  const contents = window.webContents
  const laid = await withLayout(window, size, { still: () => panelStill(contents), keep }, async ({ area, subjects }) => ({ image: await capturePageWithin(contents, area), subjects }))
  return laid && !laid.value.image.isEmpty() ? laid.value : null
}

/** What the game's panel shows now, for it to go on showing while the game is laid out elsewhere. */
async function panelStill(contents: WebContents): Promise<string | undefined> {
  const rect = await invokeEngine('game.viewRect', {}).catch(() => null)
  if (!rect) return undefined
  const image = await capturePageWithin(contents, zoomed(contents, rect), 500)
  return image.isEmpty() ? undefined : `data:image/jpeg;base64,${image.toJPEG(92).toString('base64')}`
}

/** The game's panel as the user sees it, without the editor's overlays on it (renderer/src/shell/clean-capture.ts). */
async function takePanel(window: BrowserWindow, asked: PictureSize): Promise<Taken> {
  const contents = window.webContents
  await contents.executeJavaScript(`document.documentElement.dataset.cleanCapture = ''; new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(true))); setTimeout(() => r(false), 400) })`, true).catch(() => false)
  try {
    // Sample the view after waiting for the compositor, close to the actual picture.
    const rect = await invokeEngine('game.viewRect', {})
    const image = await capturePageWithin(contents, zoomed(contents, rect))
    lastSize = 'panel'
    const note = asked === 'panel' ? undefined : `This picture has the shape of the editor's game panel (${Math.round(rect.width)}x${Math.round(rect.height)}): the game could not be laid out at ${asked.width}x${asked.height} just now.`
    return { image, subjects: rect.subjects, ...(note ? { note } : {}) }
  } finally {
    void contents.executeJavaScript('delete document.documentElement.dataset.cleanCapture', true).catch(() => undefined)
  }
}

/** What is at a point of the picture the agent looks at: the HUD and the view must be laid out as in it. */
async function pickInPicture({ x, y, size = lastSize }: EngineRpcParams<'game.pick'>): Promise<EngineRpcResult<'game.pick'>> {
  const window = getMainWindow()
  const here = () => invokeEngine('game.pickHere', { x, y })
  if (size === 'panel' || !window) return here()
  const laid = await withLayout(window, saneViewSize(size), { still: () => panelStill(window.webContents) }, here)
  return laid ? laid.value : here()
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
  registerLocalEngineMethod('game.capture', (params) => inTurn(() => captureGame(params)))
  registerLocalEngineMethod('game.pick', (params) => inTurn(() => pickInPicture(params)))
  // Type errors reach the user too: the Console lists them after each successful build (type-console.ts).
  const typeChecks = createConsoleTypeChecker(typeCheckForConsole, (types) => emit('game:types', types))
  const stopTypes = onGameBuilt((info) => typeChecks.afterBuild(info))
  handle('game:types', () => {
    const project = getCurrentProject()
    return project ? typeChecks.latest(project.path) : null
  })
  const stopService = startGameService()
  return () => {
    void closeLayout()
    requests.onCompleted(null)
    stopTypes()
    typeChecks.dispose()
    stopService()
  }
}

export { stopGameService }

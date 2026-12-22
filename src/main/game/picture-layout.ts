/**
 * Room for a picture of the game at a player's size, whatever the shape of the editor's game panel.
 *
 * The editor's page is made bigger than its window for a moment, and the game's page is laid out in the
 * part past the window's right edge (renderer play/picture.ts): the real game at the real size, HUD and
 * all, and nobody sees it happen. The interface keeps its size and place meanwhile and the game's panel
 * shows a still of itself. Only the compositor's own picture of a page has the game's HTML in it, and
 * only what is on the page can be in that, which is why the page grows.
 *
 * One picture at a time. A layout can be kept for the next picture (`keep`: a strip of frames), and goes
 * by itself when none comes. Whatever fails, the page gets its size back.
 */
import type { BrowserWindow, WebContents } from 'electron'
import type { CaptureSubject } from '@shared/play'
import { sameSize, type PictureSize, type ViewSize } from '@shared/player-view'
import { invokeEngine } from '../engine-rpc'

/** A kept layout goes when no picture comes within this. */
const KEEP_MS = 1500

export interface LaidOut {
  /** Where the game is, in pixels of the window (zoom included), for capturePage. */
  area: Electron.Rectangle
  subjects: (CaptureSubject & { underUi: boolean })[]
}

interface Open {
  window: BrowserWindow
  size: ViewSize
  area: Electron.Rectangle
  attached: boolean
  timer?: ReturnType<typeof setTimeout>
}

let open: Open | null = null
let queue: Promise<unknown> = Promise.resolve()

/** Pictures wait for each other: only one layout fits the page. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work)
  queue = run.catch(() => undefined)
  return run
}

/** The game is laid out at this size now (kept from the picture before). */
export function isLaidOut(size: PictureSize): boolean {
  return !!open && size !== 'panel' && sameSize(open.size, size)
}

async function setPageSize(contents: WebContents, size: ViewSize): Promise<void> {
  await contents.debugger.sendCommand('Emulation.setVisibleSize', { width: Math.ceil(size.width), height: Math.ceil(size.height) })
}

/** Everything back: the game in its panel, the page at the window's size. Never throws. */
export async function closeLayout(): Promise<void> {
  const current = open
  if (!current) return
  open = null
  clearTimeout(current.timer)
  await invokeEngine('game.pictureEnd', {}).catch(() => undefined)
  await pageAsWindow(current)
  // The next picture may be of the panel: the game is drawn in it again first.
  await invokeEngine('game.pictureEnd', { drawn: true }).catch(() => undefined)
}

async function pageAsWindow({ window, attached }: Open): Promise<void> {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return
  const contents = window.webContents
  if (!contents.debugger.isAttached()) return
  const [width, height] = window.getContentSize()
  await setPageSize(contents, { width: width!, height: height! }).catch(() => undefined)
  if (!attached) return
  try {
    contents.debugger.detach()
  } catch {
    // Detached meanwhile.
  }
}

/**
 * Lays the game out at `size` and runs `take` once it is drawn like that. Null when it could not be (the
 * page did not grow, the game did not follow in time): the caller takes the panel's picture then. A game
 * that does not run, and errors of `take`, are the caller's. `still`: a picture of the game's panel, for
 * it to show meanwhile.
 */
export async function withLayout<T>(window: BrowserWindow, size: ViewSize, options: { still?: () => Promise<string | undefined>; keep?: boolean }, take: (laid: LaidOut) => Promise<T>): Promise<{ value: T } | null> {
  try {
    const laid = await layOut(window, size, options.still)
    const current = open
    if (!laid || !current) return null
    const value = await take(laid)
    if (options.keep && open === current) current.timer = setTimeout(() => void inTurn(closeLayout), KEEP_MS)
    return { value }
  } finally {
    if (!options.keep || !open?.timer) await closeLayout()
  }
}

async function layOut(window: BrowserWindow, size: ViewSize, still?: () => Promise<string | undefined>): Promise<LaidOut | null> {
  const contents = window.webContents
  if (open && open.window === window && sameSize(open.size, size)) {
    clearTimeout(open.timer)
    open.timer = undefined
    const ready = await invokeEngine('game.pictureReady', { again: true })
    return ready.ok ? { area: open.area, subjects: ready.subjects } : null
  }
  await closeLayout()
  const picture = await still?.().catch(() => undefined)
  const attached = !contents.debugger.isAttached()
  try {
    if (attached) contents.debugger.attach('1.3')
  } catch {
    return null
  }
  const current: Open = (open = { window, size, area: { x: 0, y: 0, width: 1, height: 1 }, attached })
  const at = await invokeEngine('game.pictureBegin', { size, ...(picture ? { still: picture } : {}) })
  const zoom = contents.getZoomFactor()
  current.area = { x: Math.round(at.x * zoom), y: Math.round(at.y * zoom), width: Math.round(at.width * zoom), height: Math.round(at.height * zoom) }
  try {
    await setPageSize(contents, { width: at.page.width * zoom, height: at.page.height * zoom })
  } catch {
    return null
  }
  const ready = await invokeEngine('game.pictureReady', {})
  return ready.ok ? { area: current.area, subjects: ready.subjects } : null
}

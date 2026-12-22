/**
 * Pictures of the game as a player sees it (main/game/picture-layout.ts takes them): the game's page is
 * laid out at the picture's size past the right edge of the editor's page, in room the main process makes
 * there for the moment (the page becomes bigger than the window, so nobody sees it). Meanwhile
 *   - the rest of the editor keeps its size and place (`pinned`: the page's own size changes, the
 *     interface's does not, and nothing in it hears of a resize);
 *   - the game's panel shows a still of what it showed (`cover`).
 * It ends by itself when nobody ends it (`LONGEST_MS`), and an editor window that changes meanwhile only
 * costs the picture.
 */
import { PLAYER_VIEW, type ViewSize } from '@shared/player-view'
import type { CaptureSubject, UiBox } from '@shared/play'
import { captureSubjects, layOutGame } from './controller'
import { playFrameHome } from './frames'
import { hushResizes } from './picture-quiet'

const LONGEST_MS = 6000
/** The interface has its page back within this, or is told of the new size. */
const SETTLE_MS = 600

interface Pinned {
  width: number
  height: number
  styles: [HTMLElement, string][]
}

interface Laid {
  frame: HTMLIFrameElement
  frameStyle: string
  home: ViewSize
  size: ViewSize
  pinned: Pinned
  cover: HTMLImageElement | null
  drawn: Promise<{ size: ViewSize; boxes: UiBox[] } | null>
  timer: ReturnType<typeof setTimeout>
}

let laid: Laid | null = null
/** The game on its way back into its panel. */
let back: Promise<void> = Promise.resolve()

function pin(): Pinned {
  const width = window.innerWidth
  const height = window.innerHeight
  const root = document.documentElement
  const body = document.body
  const pinned: Pinned = { width, height, styles: [[root, root.style.cssText], [body, body.style.cssText]] }
  // The body keeps its size, and what is fixed to the window stays with the body. What it clips, the page clips now.
  Object.assign(root.style, { overflow: 'hidden' })
  Object.assign(body.style, { width: `${width}px`, height: `${height}px`, contain: 'layout', overflow: 'visible' })
  return pinned
}

function unpin(pinned: Pinned): void {
  for (const [element, css] of pinned.styles) element.style.cssText = css
}

async function coverWith(host: HTMLElement, still: string): Promise<HTMLImageElement | null> {
  const image = document.createElement('img')
  image.alt = ''
  image.dataset.pictureCover = ''
  Object.assign(image.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' })
  image.src = still
  try {
    await image.decode()
  } catch {
    return null
  }
  host.appendChild(image)
  return image
}

/** Where the game is on the page while it is laid out for a picture, and the page size that shows it. */
export interface PicturePlace {
  x: number
  y: number
  width: number
  height: number
  page: ViewSize
}

/** Lays the game out at `size` past the page's right edge. `still`: what its panel shows meanwhile (a data URL). */
export async function beginGamePicture({ size = PLAYER_VIEW, still }: { size?: ViewSize; still?: string }): Promise<PicturePlace> {
  if (laid) endLayout()
  const at = playFrameHome()
  if (!at) throw new Error('The game is not running. Start it with play_game first.')
  const cover = still && at.shown ? await coverWith(at.host, still) : null
  // The game may have stopped (or its view moved) while the still was read.
  const now = playFrameHome()
  if (!now || now.frame !== at.frame) {
    cover?.remove()
    throw new Error('The game changed while capturing it. Try again.')
  }
  const { frame } = now
  const home = { width: now.width, height: now.height }
  const frameStyle = frame.style.cssText
  const drawn = layOutGame(size, home)
  const pinned = pin()
  hushResizes(true)
  const place = { x: pinned.width, y: 0 }
  const put = (x: number, y: number) => Object.assign(frame.style, { position: 'fixed', left: `${x}px`, top: `${y}px`, width: `${size.width}px`, height: `${size.height}px`, zIndex: '0' })
  put(place.x, place.y)
  // Something around it may be its own frame of reference (a panel that slides in): go by where it really is.
  const rect = frame.getBoundingClientRect()
  if (Math.abs(rect.left - place.x) > 0.5 || Math.abs(rect.top - place.y) > 0.5) put(place.x * 2 - rect.left, place.y * 2 - rect.top)
  laid = { frame, frameStyle, home, size: { ...size }, pinned, cover, drawn, timer: setTimeout(endLayout, LONGEST_MS) }
  return { ...place, width: size.width, height: size.height, page: { width: pinned.width + size.width, height: Math.max(pinned.height, size.height) } }
}

export type PictureSubjects = (CaptureSubject & { underUi: boolean })[]

const nextFrames = () =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 300)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    }))
  })

/**
 * Resolves when the game is drawn at the picture's size and the page shows it; `ok` false when it could
 * not be (the page did not grow, the game did not follow). `again`: another picture of the same layout.
 */
export async function gamePictureReady({ again }: { again?: boolean }): Promise<{ ok: boolean; subjects: PictureSubjects }> {
  const current = laid
  if (!current) return { ok: false, subjects: [] }
  clearTimeout(current.timer)
  current.timer = setTimeout(endLayout, LONGEST_MS)
  const answer = await current.drawn
  const fits = !!answer && Math.abs(answer.size.width - current.size.width) <= 1 && Math.abs(answer.size.height - current.size.height) <= 1
  if (!fits) return { ok: false, subjects: [] }
  if (!again) await nextFrames()
  const points = await captureSubjects()
  const page = window.innerWidth + 1 >= current.pinned.width + current.size.width && window.innerHeight + 1 >= current.size.height
  return { ok: laid === current && page, subjects: withUi(points, answer.boxes, answer.size) }
}

/** Which subjects the HUD covers. */
export function withUi(points: readonly CaptureSubject[], boxes: readonly UiBox[] | null, size: ViewSize | null): PictureSubjects {
  return points.map((point) => {
    const x = point.x * (size?.width ?? 0)
    const y = point.y * (size?.height ?? 0)
    return { ...point, underUi: !!size && !!boxes?.some((b) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) }
  })
}

/** Everything back in its place. The panel's still goes once the game is drawn there again. */
function endLayout(): void {
  const current = laid
  if (!current) return
  laid = null
  clearTimeout(current.timer)
  current.frame.style.cssText = current.frameStyle
  unpin(current.pinned)
  const { cover } = current
  back = layOutGame(null, current.home).then(nextFrames).finally(() => cover?.remove())
  // The page gets its size back from the main process a moment later.
  const { width, height } = current.pinned
  const until = performance.now() + SETTLE_MS
  const settle = () => {
    if (laid) return
    const own = window.innerWidth === width && window.innerHeight === height
    if (!own && performance.now() < until) return void setTimeout(settle, 16)
    hushResizes(false)
    // The window itself was resized meanwhile.
    if (!own) window.dispatchEvent(new Event('resize'))
  }
  settle()
}

/** `drawn`: only answers once the game is drawn in its panel again (the next picture may be of the panel). */
export async function endGamePicture({ drawn }: { drawn?: boolean } = {}): Promise<{ ok: true }> {
  endLayout()
  if (drawn) await back
  return { ok: true }
}

/** The size the game is laid out at for a picture now. */
export function pictureSizeNow(): ViewSize | null {
  return laid ? laid.size : null
}

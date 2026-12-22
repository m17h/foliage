/**
 * The iframes that host the game page. The controller owns them; React only
 * provides the place where the play frame is shown (`GameView`). When no
 * GameView is mounted the frame waits in an off-screen parking spot, so
 * re-mounting the view does not restart the game (where `moveBefore` is
 * available, moving an iframe keeps its document alive).
 */
import { GAME_ORIGIN } from '@shared/play'

/** Scripts and the page's own origin (for localStorage), plus pointer lock. Nothing else: no popups, forms, top navigation or modals. */
export const GAME_SANDBOX = 'allow-scripts allow-same-origin allow-pointer-lock'
/** Permissions policy delegated to the game page. */
export const GAME_ALLOW = 'fullscreen; gamepad; autoplay'

export function gameUrl(params: { mode: 'play' | 'inspect'; build: number; scene?: string; replaySeed?: number; fixedReplay?: boolean }): string {
  const query = new URLSearchParams({ mode: params.mode })
  if (params.scene) query.set('scene', params.scene)
  // Play in the editor: the editor keeps the saved progress, and losing focus doesn't pause the game.
  if (params.mode === 'play') query.set('editor', '1')
  if (params.mode === 'play' && params.replaySeed !== undefined) query.set('replay', String(params.replaySeed))
  if (params.mode === 'play' && params.replaySeed !== undefined && params.fixedReplay) query.set('clock', 'fixed')
  query.set('build', String(params.build))
  return `${GAME_ORIGIN}/index.html?${query.toString()}`
}

let frameCount = 0

export function createGameFrame(url: string, purpose: 'play' | 'inspect'): HTMLIFrameElement {
  const frame = document.createElement('iframe')
  // The main process tracks game frames (and their processes) by name.
  frame.name = `age-game-${purpose}-${++frameCount}`
  frame.setAttribute('sandbox', GAME_SANDBOX)
  frame.setAttribute('allow', GAME_ALLOW)
  frame.referrerPolicy = 'no-referrer'
  frame.title = purpose === 'play' ? 'Game' : 'Game code inspector'
  frame.dataset.ageGame = purpose
  frame.tabIndex = purpose === 'play' ? 0 : -1
  Object.assign(frame.style, {
    display: 'block',
    width: '100%',
    height: '100%',
    border: '0',
    margin: '0',
    padding: '0',
    background: '#000',
    colorScheme: 'normal',
  })
  if (purpose === 'inspect') frame.setAttribute('aria-hidden', 'true')
  frame.src = url
  return frame
}

let host: HTMLElement | null = null
let parking: HTMLDivElement | null = null
let inspectHolder: HTMLDivElement | null = null
let playFrame: HTMLIFrameElement | null = null

function holder(kind: 'parking' | 'inspect'): HTMLDivElement {
  const existing = kind === 'parking' ? parking : inspectHolder
  if (existing?.isConnected) return existing
  const div = document.createElement('div')
  div.dataset.ageGameHolder = kind
  div.setAttribute('aria-hidden', 'true')
  // Off screen but with a real size, so a parked game keeps rendering normally.
  Object.assign(div.style, kind === 'parking'
    ? { position: 'fixed', left: '-20000px', top: '0', width: '1280px', height: '720px', overflow: 'hidden', pointerEvents: 'none' }
    : { position: 'fixed', left: '-20000px', top: '0', width: '320px', height: '180px', overflow: 'hidden', pointerEvents: 'none', visibility: 'hidden' })
  document.body.appendChild(div)
  if (kind === 'parking') parking = div
  else inspectHolder = div
  return div
}

type MovableParent = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }

function place(frame: HTMLIFrameElement, parent: MovableParent): void {
  if (frame.parentElement === parent) return
  if (frame.isConnected && parent.isConnected && typeof parent.moveBefore === 'function') {
    try {
      parent.moveBefore(frame, null)
      return
    } catch {
      // Fall back to a plain move (the game page reloads).
    }
  }
  parent.appendChild(frame)
}

/** Shows (or, with null, removes) the play frame. */
export function setPlayFrame(frame: HTMLIFrameElement | null, options: { lingerMs?: number } = {}): void {
  if (playFrame && playFrame !== frame) {
    const old = playFrame
    // `lingerMs`: the stopped game stays (hidden, off screen) a moment to finish what it sends as it
    // closes (its saved progress), then goes.
    if (options.lingerMs && options.lingerMs > 0) {
      place(old, holder('parking'))
      old.style.visibility = 'hidden'
      setTimeout(() => old.remove(), options.lingerMs)
    } else old.remove()
  }
  playFrame = frame
  if (frame) place(frame, host ?? holder('parking'))
}

export function mountInspectFrame(frame: HTMLIFrameElement): void {
  holder('inspect').appendChild(frame)
}

/** Registers the element the game is shown in. Returns a function that unregisters it. */
export function attachGameHost(element: HTMLElement): () => void {
  host = element
  if (playFrame) place(playFrame, element)
  return () => {
    if (host !== element) return
    host = null
    // Runs before React removes the element, so the frame can move out alive.
    if (playFrame && playFrame.parentElement === element) place(playFrame, holder('parking'))
  }
}

/** Where the game is visible on the page; null when it is not shown in a GameView. */
export function playFrameRect(): DOMRect | null {
  if (!playFrame || !host || playFrame.parentElement !== host) return null
  return playFrame.getBoundingClientRect()
}

/** The play frame and how big the game is shown (its panel, or the parking spot while no view shows it); null without a game. */
export function playFrameHome(): { frame: HTMLIFrameElement; host: HTMLElement; shown: boolean; width: number; height: number } | null {
  const parent = playFrame?.parentElement
  if (!playFrame || !parent) return null
  const rect = parent.getBoundingClientRect()
  return { frame: playFrame, host: parent, shown: parent === host, width: rect.width, height: rect.height }
}

export function focusPlayFrame(): void {
  if (!playFrame) return
  playFrame.focus({ preventScroll: true })
  try {
    playFrame.contentWindow?.focus()
  } catch {
    // Cross-origin focus is allowed, but never let it break the caller.
  }
}

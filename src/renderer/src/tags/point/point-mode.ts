/**
 * Pointing at things for the AI (the button by the message box, or F8). While it is on, a click on
 * anything of the game, the world or a panel puts it into the message instead of selecting it:
 * nothing in the scene or the selection changes. Everything else keeps working, so one can look
 * around, zoom, or open another folder on the way.
 *
 * A game that runs is paused the moment pointing starts, so what one just saw stands still. Leaving
 * without pointing at anything lets it run on; after a tag it stays paused, since typing the message
 * would otherwise cost the player a life.
 */
import { create } from 'zustand'
import { editorStore } from '@/store/editor'
import { playStore } from '@/store/play'
import { shellStore } from '@/shell/shell-store'
import { POINT_EVENT } from '@/shell/commands'
import { takePicture } from '../picture'
import { tagForAi } from '../draft'
import { pointable, targetAt, type PointTarget } from './target'

interface PointState {
  on: boolean
  /** What the pointer is over. */
  target: PointTarget | null
  at: { x: number; y: number } | null
  /** Pointing paused the game: leaving empty-handed lets it run on. */
  paused: boolean
  /** Things pointed at since it was turned on. */
  count: number
}

export const usePointing = create<PointState>(() => ({ on: false, target: null, at: null, paused: false, count: 0 }))
export const pointing = (): boolean => usePointing.getState().on

export function startPointing(): void {
  if (pointing()) return
  editorStore.getState().setPanelVisible('agent', true)
  const paused = playStore.getState().status === 'playing'
  if (paused) playStore.getState().pause()
  usePointing.setState({ on: true, target: null, at: null, paused, count: 0 })
  document.documentElement.dataset.aiPointing = ''
}

export function stopPointing(): void {
  const { on, paused, count } = usePointing.getState()
  if (!on) return
  usePointing.setState({ on: false, target: null, at: null, paused: false })
  delete document.documentElement.dataset.aiPointing
  if (paused && !count && playStore.getState().status === 'paused') playStore.getState().resume()
}

export const togglePointing = (): void => (pointing() ? stopPointing() : startPointing())

// --- the pointer ------------------------------------------------------------------------------------

let asking = false
let next: { x: number; y: number; alt: boolean } | null = null

/** One question at a time (the game answers through messages); the latest place wins. */
async function look(x: number, y: number, alt: boolean): Promise<void> {
  if (asking) {
    next = { x, y, alt }
    return
  }
  asking = true
  try {
    const target = await targetAt(x, y, alt).catch(() => null)
    if (pointing()) usePointing.setState({ target, at: { x, y } })
  } finally {
    asking = false
    const wanted = next
    next = null
    if (wanted && pointing()) void look(wanted.x, wanted.y, wanted.alt)
  }
}

async function choose(x: number, y: number, keys: { alt: boolean; more: boolean }): Promise<void> {
  const target = await targetAt(x, y, keys.alt).catch(() => null)
  if (!target || !pointing()) return
  const { box, area } = target
  // The picture is of this moment: taken before anything else changes on screen.
  const picture = area ? takePicture(box, area, { spot: target.spot }) : undefined
  const thing = await target.make()
  if (!thing) return
  usePointing.setState((s) => ({ count: s.count + 1 }))
  tagForAi({ ...thing, picture: thing.picture ?? picture }, { again: true })
  if (!keys.more) stopPointing()
}

/** A press this one takes: the ones that follow it (up, click) are not for the view either. */
let taken = false
const take = (event: Event) => {
  event.preventDefault()
  event.stopImmediatePropagation()
}

function onDown(event: PointerEvent): void {
  if (!pointing() || !event.isPrimary || event.button !== 0) return
  if (event.target instanceof Element && event.target.closest('[data-agent-panel]') && !event.target.closest('[data-point-button]')) return stopPointing()
  if (!pointable(event.clientX, event.clientY)) return
  taken = true
  take(event)
  void choose(event.clientX, event.clientY, { alt: event.altKey, more: event.shiftKey })
}

function onFollowing(event: Event): void {
  if (!taken) return
  take(event)
  if (event.type === 'click') taken = false
  // A press that ends elsewhere makes no click.
  else if (event.type === 'pointerup') setTimeout(() => { taken = false }, 60)
}

function onMove(event: PointerEvent): void {
  // Looking around (a drag with another button) is not pointing.
  if (pointing() && event.buttons === 0) void look(event.clientX, event.clientY, event.altKey)
}

function onKey(event: KeyboardEvent): void {
  if (!pointing() || event.key !== 'Escape') return
  take(event)
  stopPointing()
}

/** Once, at startup: before the view's own listeners, so a click never selects while pointing. */
export function startPointMode(): () => void {
  const options = { capture: true }
  const following = ['mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const
  window.addEventListener('pointerdown', onDown, options)
  window.addEventListener('pointermove', onMove, options)
  window.addEventListener('keydown', onKey, options)
  for (const type of following) window.addEventListener(type, onFollowing, options)
  window.addEventListener(POINT_EVENT, togglePointing)
  // Going on with the game, or stopping it, ends pointing.
  const offPlay = playStore.subscribe((s, p) => {
    if (!pointing() || s.status === p.status) return
    if (s.status === 'playing' || (s.status === 'stopped' && p.status !== 'starting')) {
      usePointing.setState({ paused: false })
      stopPointing()
    }
  })
  const offShell = shellStore.subscribe((s, p) => { if (s.screen !== p.screen) usePointing.setState({ target: null }) })
  return () => {
    window.removeEventListener('pointerdown', onDown, options)
    window.removeEventListener('pointermove', onMove, options)
    window.removeEventListener('keydown', onKey, options)
    for (const type of following) window.removeEventListener(type, onFollowing, options)
    window.removeEventListener(POINT_EVENT, togglePointing)
    offPlay()
    offShell()
  }
}

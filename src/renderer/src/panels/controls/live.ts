/**
 * "Try it": while the Controls screen is open, the keys, mouse and
 * controllers the user presses light up the actions they trigger.
 *
 * Everything here runs outside React: input events fill a small state
 * object, a per-frame loop evaluates the actions and writes the result
 * straight into registered DOM elements (`data-live` on rows, CSS variables
 * on meters). Moving a stick therefore never re-renders the list.
 */
import { isTypingTarget } from '@/shell/shortcuts'
import { controlsStore } from '@/store/controls'
import { combinePads, readActions, type ActionReading, type LiveInput, type PadSnapshot } from './input-model'
import { onFrame } from './gamepad'
import { bindingSources } from './model'

export interface LiveFrame {
  input: LiveInput
  pads: PadSnapshot[]
  readings: Map<string, ActionReading>
}

const down = new Set<string>()
let mouseAt = -Infinity
let wheelAt = -Infinity
let wheelDir = 0

const rows = new Map<string, HTMLElement>()
const meters = new Map<string, HTMLElement>()
const listeners = new Set<(frame: LiveFrame) => void>()

/** `ref` callback for an action row: gets `data-live="on"` while the action is triggered. */
export function liveRowRef(id: string) {
  return (element: HTMLElement | null) => {
    if (element) rows.set(id, element)
    else if (rows.get(id)) rows.delete(id)
  }
}

/** `ref` callback for an action's meter: receives `--live-x`, `--live-y` (direction) or `--live-v` (amount). */
export function liveMeterRef(id: string) {
  return (element: HTMLElement | null) => {
    if (element) meters.set(id, element)
    else if (meters.get(id)) meters.delete(id)
  }
}

/** Calls `listener` every frame while the screen is live. */
export function onLiveFrame(listener: (frame: LiveFrame) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Inputs currently held (keys, mouse buttons). */
export function heldInputs(): ReadonlySet<string> {
  return down
}

/** Keys that would scroll the list or press the focused button when used to try a binding. */
const NAVIGATION_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'])

function isBound(code: string): boolean {
  for (const action of controlsStore.getState().doc.actions) {
    for (const binding of action.bindings) {
      if (bindingSources(action.kind, binding as never).includes(code)) return true
    }
  }
  return false
}

function setLive(element: HTMLElement, on: boolean) {
  if ((element.dataset.live === 'on') !== on) {
    if (on) element.dataset.live = 'on'
    else delete element.dataset.live
  }
}

function frame(pads: PadSnapshot[]) {
  const now = performance.now()
  const input: LiveInput = {
    down,
    pad: combinePads(pads),
    mouseMoving: now - mouseAt < 120,
    wheel: now - wheelAt < 220 ? wheelDir : 0,
  }
  const readings = readActions(controlsStore.getState().doc, input)
  for (const [id, element] of rows) setLive(element, readings.get(id)?.active ?? false)
  for (const [id, element] of meters) {
    const reading = readings.get(id)
    if (reading?.vector) {
      element.style.setProperty('--live-x', reading.vector[0].toFixed(3))
      element.style.setProperty('--live-y', reading.vector[1].toFixed(3))
    } else if (reading?.amount !== undefined) element.style.setProperty('--live-v', reading.amount.toFixed(3))
  }
  const liveFrame = { input, pads, readings }
  for (const listener of listeners) listener(liveFrame)
}

/**
 * Starts tracking input for the screen at `root`. Keyboard input counts
 * when the focus is inside the screen (or nowhere), so typing in the agent
 * panel next to it does not light anything up. Returns a stop function.
 */
export function startLiveInput(root: HTMLElement): () => void {
  const inScreen = (target: EventTarget | null) =>
    target === document.body || target === document.documentElement || (target instanceof Node && root.contains(target))

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.code || isTypingTarget(event.target) || !inScreen(event.target)) return
    down.add(event.code)
    // Trying Space or an arrow key must not press the focused button or scroll the list.
    if (NAVIGATION_KEYS.has(event.code) && !event.ctrlKey && !event.metaKey && !event.altKey && isBound(event.code)) {
      event.preventDefault()
    }
  }
  const onKeyUp = (event: KeyboardEvent) => {
    down.delete(event.code)
    // Keyboards do not report the release of a key while Meta is held on macOS.
    if (event.key === 'Meta') for (const code of [...down]) if (!code.startsWith('Mouse')) down.delete(code)
  }
  const onMouseDown = (event: MouseEvent) => {
    if (root.contains(event.target as Node) && event.button >= 0 && event.button <= 2) down.add(`Mouse${event.button}`)
  }
  const onMouseUp = (event: MouseEvent) => {
    down.delete(`Mouse${event.button}`)
  }
  const onMouseMove = (event: MouseEvent) => {
    if (event.movementX || event.movementY) mouseAt = performance.now()
  }
  const onWheel = (event: WheelEvent) => {
    if (!event.deltaY) return
    wheelAt = performance.now()
    wheelDir = event.deltaY < 0 ? 1 : -1
  }
  const clear = () => {
    down.clear()
    mouseAt = -Infinity
    wheelAt = -Infinity
  }

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('mouseup', onMouseUp, true)
  root.addEventListener('mousemove', onMouseMove, { passive: true })
  root.addEventListener('wheel', onWheel, { passive: true })
  window.addEventListener('blur', clear)
  const stopFrames = onFrame(frame)
  return () => {
    stopFrames()
    window.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('keyup', onKeyUp, true)
    window.removeEventListener('mousedown', onMouseDown, true)
    window.removeEventListener('mouseup', onMouseUp, true)
    root.removeEventListener('mousemove', onMouseMove)
    root.removeEventListener('wheel', onWheel)
    window.removeEventListener('blur', clear)
    clear()
    for (const element of rows.values()) setLive(element, false)
  }
}

/**
 * Controllers in the editor window (Gamepad API, "standard" mapping).
 *
 * - `readPads()` reads the current state; the source is injectable
 *   (`setGamepadSource`) so tests and screenshot runs can feed fake pads.
 *   `window.__foliageGamepads` exposes that for dev automation.
 * - `onFrame(cb)` runs `cb` once per animation frame while anyone listens;
 *   the Controls screen uses it for the live diagram without React state.
 * - `useConnectedPads()` lists connected controllers for the status bar
 *   and the screen; it is updated from connect/disconnect events and
 *   whenever pads are read.
 *
 * Browsers only reveal a controller after its first button press while the
 * page has focus; until then the list is empty.
 */
import { create } from 'zustand'
import type { GamepadLayout } from '@shared/controls'
import { GAMEPAD_BUTTONS, type GamepadButton } from '@shared/controls'
import { snapshotPad, type GamepadLike, type PadSnapshot } from './input-model'
import { DEV_HOOKS } from '@/lib/dev-hooks'

type Source = () => readonly (GamepadLike | null | undefined)[]

const browserSource: Source = () => {
  try {
    return typeof navigator !== 'undefined' && navigator.getGamepads ? (navigator.getGamepads() as unknown as GamepadLike[]) : []
  } catch {
    return []
  }
}

let source: Source = browserSource

export interface ConnectedPad {
  index: number
  name: string
  layout: GamepadLayout
  standard: boolean
}

interface PadListState {
  pads: ConnectedPad[]
}

export const useConnectedPads = create<PadListState>(() => ({ pads: [] }))

function publish(snapshots: readonly PadSnapshot[]) {
  const pads = snapshots.map(({ index, name, layout, standard }) => ({ index, name, layout, standard }))
  const current = useConnectedPads.getState().pads
  const same =
    current.length === pads.length &&
    current.every((p, i) => p.index === pads[i]!.index && p.name === pads[i]!.name && p.standard === pads[i]!.standard)
  if (!same) useConnectedPads.setState({ pads })
}

/** Snapshots of every connected controller, in index order. */
export function readPads(): PadSnapshot[] {
  const out: PadSnapshot[] = []
  for (const pad of source()) if (pad && pad.connected) out.push(snapshotPad(pad))
  publish(out)
  return out
}

/** The live Gamepad objects (for rumble). */
function rawPads(): GamepadLike[] {
  return source().filter((pad): pad is GamepadLike => !!pad && pad.connected)
}

/** Replaces where controllers are read from (null restores the browser). */
export function setGamepadSource(next: Source | null): void {
  source = next ?? browserSource
  readPads()
}

// --- frame loop ---------------------------------------------------------------------

const frameListeners = new Set<(pads: PadSnapshot[]) => void>()
let frame = 0

function tick() {
  frame = 0
  if (!frameListeners.size) return
  const pads = readPads()
  for (const listener of frameListeners) listener(pads)
  frame = requestAnimationFrame(tick)
}

/** Calls `listener` every animation frame with the current controllers. Returns an unsubscribe function. */
export function onFrame(listener: (pads: PadSnapshot[]) => void): () => void {
  frameListeners.add(listener)
  if (!frame) frame = requestAnimationFrame(tick)
  return () => {
    frameListeners.delete(listener)
    if (!frameListeners.size && frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
  }
}

// --- connection events ----------------------------------------------------------------

let watching = false

/** Keeps `useConnectedPads` current while no frame loop runs. Idempotent. */
export function watchGamepadConnections(): void {
  if (watching || typeof window === 'undefined') return
  watching = true
  window.addEventListener('gamepadconnected', () => readPads())
  window.addEventListener('gamepaddisconnected', () => readPads())
  readPads()
}

// --- rumble -----------------------------------------------------------------------------

interface Actuator {
  playEffect?: (type: string, params: Record<string, number>) => Promise<unknown>
}

/** Whether a connected controller says it can rumble. */
export function canRumble(): boolean {
  return rawPads().some((pad) => typeof (pad as { vibrationActuator?: Actuator | null }).vibrationActuator?.playEffect === 'function')
}

/** Short rumble on every connected controller that supports it. Resolves false when none did. */
export async function testRumble(): Promise<boolean> {
  let any = false
  for (const pad of rawPads()) {
    const actuator = (pad as { vibrationActuator?: Actuator | null }).vibrationActuator
    if (typeof actuator?.playEffect !== 'function') continue
    try {
      await actuator.playEffect('dual-rumble', { startDelay: 0, duration: 350, weakMagnitude: 0.6, strongMagnitude: 0.9 })
      any = true
    } catch {
      /* not supported by this controller */
    }
  }
  return any
}

// --- fake controllers (tests, screenshots) ------------------------------------------------

export interface FakePad {
  id?: string
  index?: number
  /** Buttons held fully. */
  pressed?: GamepadButton[]
  /** Analog values, e.g. `{ GamepadRT: 0.6 }`. */
  values?: Partial<Record<GamepadButton, number>>
  /** Left x, left y, right x, right y. */
  axes?: number[]
  mapping?: string
  rumble?: boolean
}

export function fakeGamepad(fake: FakePad, fallbackIndex = 0): GamepadLike {
  const buttons = GAMEPAD_BUTTONS.map((code) => {
    const value = fake.values?.[code] ?? (fake.pressed?.includes(code) ? 1 : 0)
    return { pressed: value >= 0.5, value }
  })
  const pad: GamepadLike & { vibrationActuator?: Actuator } = {
    id: fake.id ?? 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    index: fake.index ?? fallbackIndex,
    connected: true,
    mapping: fake.mapping ?? 'standard',
    buttons,
    axes: fake.axes ?? [0, 0, 0, 0],
  }
  if (fake.rumble) pad.vibrationActuator = { playEffect: async () => 'complete' }
  return pad
}

declare global {
  interface Window {
    /** Dev automation: feed fake controllers (`set([...])`) or go back to real ones (`reset()`). */
    __foliageGamepads?: { set(pads: FakePad[]): void; reset(): void }
  }
}

if (DEV_HOOKS && typeof window !== 'undefined') {
  window.__foliageGamepads = {
    set: (pads) => {
      const list = pads.map((p, i) => fakeGamepad(p, i))
      setGamepadSource(() => list)
    },
    reset: () => setGamepadSource(null),
  }
}

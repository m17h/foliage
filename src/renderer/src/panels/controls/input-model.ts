/**
 * Pure input logic for the Controls screen: controller snapshots, what a
 * press or stick movement binds to while a slot is listening, and which
 * actions the inputs held right now trigger ("Try it"). No DOM, no React.
 */
import {
  GAMEPAD_BUTTONS,
  gamepadLayoutFromId,
  type Action,
  type AmountBinding,
  type ControlSettings,
  type ControlsDoc,
  type DirectionBinding,
  type GamepadButton,
  type GamepadLayout,
} from '@shared/controls'

// --- controllers ----------------------------------------------------------------------

/** The parts of the browser's `Gamepad` this screen reads (so tests and screenshots can fake one). */
export interface GamepadLike {
  id: string
  index: number
  connected: boolean
  mapping: string
  buttons: readonly { pressed: boolean; value: number }[]
  axes: readonly number[]
}

export interface PadSnapshot {
  index: number
  id: string
  /** Readable name: "Xbox Wireless Controller" without the vendor noise. */
  name: string
  layout: GamepadLayout
  /** False when the browser does not know the button layout (positions may differ). */
  standard: boolean
  /** Button values 0..1 in `GAMEPAD_BUTTONS` order. */
  buttons: number[]
  /** Left x, left y, right x, right y (-1..1, y down as the browser reports it). */
  axes: [number, number, number, number]
}

/** "Xbox 360 Controller (XInput STANDARD GAMEPAD)" → "Xbox 360 Controller". */
export function padDisplayName(id: string): string {
  const cleaned = id
    .replace(/\((?:[^()]*?)(?:standard gamepad|vendor|product|xinput)[^()]*\)/gi, '')
    .replace(/\b[0-9a-f]{4}-[0-9a-f]{4}-/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return cleaned || 'Controller'
}

export const LAYOUT_NAMES: Record<GamepadLayout, string> = {
  xbox: 'Xbox-style controller',
  playstation: 'PlayStation controller',
  switch: 'Nintendo Switch controller',
}

export function snapshotPad(pad: GamepadLike): PadSnapshot {
  const buttons = GAMEPAD_BUTTONS.map((_, i) => {
    const button = pad.buttons[i]
    if (!button) return 0
    return Math.max(button.pressed ? 1 : 0, Number.isFinite(button.value) ? button.value : 0)
  })
  // Analog triggers report partial values; `pressed` alone would round them to 0 or 1.
  for (const i of [6, 7]) {
    const value = pad.buttons[i]?.value
    if (value !== undefined && Number.isFinite(value)) buttons[i] = value
  }
  const axis = (i: number) => {
    const value = pad.axes[i] ?? 0
    return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0
  }
  return {
    index: pad.index,
    id: pad.id,
    name: padDisplayName(pad.id),
    layout: gamepadLayoutFromId(pad.id),
    standard: pad.mapping === 'standard',
    buttons,
    axes: [axis(0), axis(1), axis(2), axis(3)],
  }
}

export const PRESS_THRESHOLD = 0.5
const RELEASE_THRESHOLD = 0.3
/** How far a stick must be pushed to count as "moved" while listening. */
export const STICK_CAPTURE_THRESHOLD = 0.6

export function buttonCode(index: number): GamepadButton | undefined {
  return GAMEPAD_BUTTONS[index]
}

// --- capture --------------------------------------------------------------------------

export type CaptureResult =
  | { type: 'cancel' }
  | { type: 'code'; code: string }
  | { type: 'stick'; stick: 'left' | 'right'; axis: 'x' | 'y' }
  | { type: 'dpad' }

/** Keyboard press while a slot listens: Escape cancels, auto-repeat is ignored. */
export function captureKey(event: { code: string; key: string; repeat?: boolean }): CaptureResult | null {
  if (event.repeat) return null
  if (event.code === 'Escape' || event.key === 'Escape') return { type: 'cancel' }
  return event.code ? { type: 'code', code: event.code } : null
}

/** Mouse button press while a slot listens ("Mouse0".."Mouse2"; other buttons are not supported by the game). */
export function captureMouseButton(button: number): CaptureResult | null {
  return button >= 0 && button <= 2 ? { type: 'code', code: `Mouse${button}` } : null
}

export interface PadCaptureOptions {
  /** Report stick movement (direction and amount slots); otherwise sticks are ignored. */
  sticks?: boolean
  /** Report a D-pad press as `{ type: 'dpad' }` instead of a single button (direction slots). */
  dpadAsWhole?: boolean
}

const DPAD = new Set<GamepadButton>(['GamepadUp', 'GamepadDown', 'GamepadLeft', 'GamepadRight'])

/**
 * What changed between two snapshots of the same controller that a
 * listening slot should take: a newly pressed button, or a stick pushed
 * past the threshold. Inputs already held when listening began are part of
 * `base` and must be released first.
 */
export function capturePad(base: PadSnapshot, next: PadSnapshot, options: PadCaptureOptions = {}): CaptureResult | null {
  for (let i = 0; i < next.buttons.length; i++) {
    const was = base.buttons[i] ?? 0
    const now = next.buttons[i] ?? 0
    if (was < RELEASE_THRESHOLD && now >= PRESS_THRESHOLD) {
      const code = buttonCode(i)
      if (!code) continue
      if (options.dpadAsWhole && DPAD.has(code)) return { type: 'dpad' }
      return { type: 'code', code }
    }
  }
  if (options.sticks) {
    let best: { stick: 'left' | 'right'; axis: 'x' | 'y'; amount: number } | null = null
    const sticks = [
      ['left', 0],
      ['right', 2],
    ] as const
    for (const [stick, offset] of sticks) {
      for (const axis of ['x', 'y'] as const) {
        const i = offset + (axis === 'x' ? 0 : 1)
        const rest = Math.abs(base.axes[i] ?? 0)
        const amount = Math.abs(next.axes[i] ?? 0)
        if (rest < STICK_CAPTURE_THRESHOLD / 2 && amount >= STICK_CAPTURE_THRESHOLD && (!best || amount > best.amount)) {
          best = { stick, axis, amount }
        }
      }
    }
    if (best) return { type: 'stick', stick: best.stick, axis: best.axis }
  }
  return null
}

/**
 * The base for the next frame: inputs released since are armed again, held
 * ones stay disarmed (a button held when listening began only counts once
 * it has been let go and pressed again).
 */
export function rebase(base: PadSnapshot, next: PadSnapshot): PadSnapshot {
  return {
    ...next,
    buttons: next.buttons.map((now, i) => (now < RELEASE_THRESHOLD ? now : (base.buttons[i] ?? 0))),
    axes: next.axes.map((now, i) => (Math.abs(now) < STICK_CAPTURE_THRESHOLD / 2 ? now : (base.axes[i] ?? 0))) as PadSnapshot['axes'],
  }
}

// --- live evaluation ("Try it") ---------------------------------------------------------

export interface LiveInput {
  /** Held keys (`KeyboardEvent.code`) and mouse buttons ("Mouse0".."Mouse2"). */
  down: ReadonlySet<string>
  /** Connected controllers, combined: the strongest value per button and the stick furthest out wins. */
  pad: PadSnapshot | null
  /** The mouse moved within the last moment. */
  mouseMoving: boolean
  /** The wheel turned within the last moment: +1 up, -1 down, 0 none. */
  wheel: number
}

export interface ActionReading {
  active: boolean
  /** Direction actions: x right, y up, length ≤ 1 (mouse counts as 1 while moving). */
  vector?: [number, number]
  /** Amount actions: -1..1. */
  amount?: number
}

/** Applies a radial dead zone and rescales the rest to 0..1. */
export function applyDeadzone(x: number, y: number, deadzone: number): [number, number] {
  const length = Math.hypot(x, y)
  if (length <= deadzone || length === 0) return [0, 0]
  const scaled = Math.min(1, (length - deadzone) / (1 - deadzone))
  return [(x / length) * scaled, (y / length) * scaled]
}

/** One axis with a dead zone. */
export function axisWithDeadzone(value: number, deadzone: number): number {
  const magnitude = Math.abs(value)
  if (magnitude <= deadzone) return 0
  return Math.sign(value) * Math.min(1, (magnitude - deadzone) / (1 - deadzone))
}

function stick(pad: PadSnapshot | null, side: 'left' | 'right', settings: ControlSettings): [number, number] {
  if (!pad) return [0, 0]
  const offset = side === 'left' ? 0 : 2
  // The browser reports y down; actions use y up.
  return applyDeadzone(pad.axes[offset]!, -pad.axes[offset + 1]!, settings.stickDeadzone)
}

function inputValue(code: string, input: LiveInput): number {
  const index = (GAMEPAD_BUTTONS as readonly string[]).indexOf(code)
  if (index >= 0) return input.pad?.buttons[index] ?? 0
  return input.down.has(code) ? 1 : 0
}

const pressed = (code: string, input: LiveInput) => inputValue(code, input) >= PRESS_THRESHOLD

function readDirection(binding: DirectionBinding, input: LiveInput, settings: ControlSettings): [number, number] {
  switch (binding.type) {
    case 'keys':
      return [
        (pressed(binding.right, input) ? 1 : 0) - (pressed(binding.left, input) ? 1 : 0),
        (pressed(binding.up, input) ? 1 : 0) - (pressed(binding.down, input) ? 1 : 0),
      ]
    case 'stick':
      return stick(input.pad, binding.stick, settings)
    case 'dpad':
      return [
        (pressed('GamepadRight', input) ? 1 : 0) - (pressed('GamepadLeft', input) ? 1 : 0),
        (pressed('GamepadUp', input) ? 1 : 0) - (pressed('GamepadDown', input) ? 1 : 0),
      ]
    case 'mouse':
      return input.mouseMoving ? [0, 0.0001] : [0, 0]
  }
}

function readAmount(binding: AmountBinding, input: LiveInput, settings: ControlSettings): number {
  switch (binding.type) {
    case 'keys':
      return inputValue(binding.positive, input) - (binding.negative ? inputValue(binding.negative, input) : 0)
    case 'stick': {
      if (!input.pad) return 0
      const offset = binding.stick === 'left' ? 0 : 2
      const raw = binding.axis === 'x' ? input.pad.axes[offset]! : -input.pad.axes[offset + 1]!
      return axisWithDeadzone(raw, settings.stickDeadzone)
    }
    case 'wheel':
      return input.wheel
  }
}

/** Which actions the current inputs trigger, and how strongly. */
export function readAction(action: Action, input: LiveInput, settings: ControlSettings): ActionReading {
  switch (action.kind) {
    case 'button':
      return { active: action.bindings.some((code) => pressed(code, input)) }
    case 'direction': {
      let x = 0
      let y = 0
      let mouse = false
      for (const binding of action.bindings) {
        const [bx, by] = readDirection(binding, input, settings)
        if (binding.type === 'mouse' && (bx || by)) mouse = true
        x += bx
        y += by
      }
      const length = Math.hypot(x, y)
      if (length > 1) {
        x /= length
        y /= length
      }
      return { active: mouse || length > 0.05, vector: [x, y] }
    }
    case 'amount': {
      let value = 0
      for (const binding of action.bindings) value += readAmount(binding, input, settings)
      value = Math.max(-1, Math.min(1, value))
      return { active: Math.abs(value) > 0.05, amount: value }
    }
  }
}

export function readActions(doc: ControlsDoc, input: LiveInput): Map<string, ActionReading> {
  const out = new Map<string, ActionReading>()
  for (const action of doc.actions) out.set(action.id, readAction(action, input, doc.settings))
  return out
}

/** Several controllers held at once count as one (the Controls screen shows the combination). */
export function combinePads(pads: readonly PadSnapshot[]): PadSnapshot | null {
  if (!pads.length) return null
  if (pads.length === 1) return pads[0]!
  const first = pads[0]!
  const buttons = first.buttons.map((_, i) => Math.max(...pads.map((p) => p.buttons[i] ?? 0)))
  const axes = first.axes.map((_, i) =>
    pads.map((p) => p.axes[i] ?? 0).reduce((best, value) => (Math.abs(value) > Math.abs(best) ? value : best), 0),
  ) as PadSnapshot['axes']
  return { ...first, buttons, axes }
}

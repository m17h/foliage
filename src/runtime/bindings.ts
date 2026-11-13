/**
 * Evaluation of the project's controls (`controls.json`, see
 * `@shared/controls`): what each binding contributes to its action, how
 * several bindings combine, and how an action is named in on-screen prompts.
 * Pure functions over a small `InputSource`, so tests can drive them directly.
 *
 *   button     held when any binding is held
 *   direction  bindings add up and the sum is clamped to length 1 (x right, y up);
 *              when the action also has a `mouse` binding the result is screen
 *              pixels like mouse movement (x right, y DOWN):
 *              mouse pixels × mouseSensitivity + the clamped rest × stickLookSpeed × dt
 *   amount     bindings add up, clamped to -1..1; `wheel` adds the notches
 *              scrolled since the last frame on top (up = +1 per notch)
 */
import { Vector2 } from 'three'
import {
  DEFAULT_CONTROL_SETTINGS,
  isGamepadCode,
  type Action,
  type ActionKind,
  type AmountBinding,
  type ControlsDoc,
  type DirectionBinding,
  type GamepadLayout,
} from '@shared/controls'
import { inputDisplayName, type KeyPlatform } from '@shared/key-names'

/** Wheel delta (CSS pixels) that counts as one notch. */
export const WHEEL_NOTCH = 100

/** Applies a radial dead zone and rescales the rest to 0..1, so there is no jump at the edge of the zone. */
export function applyDeadzone(x: number, y: number, out: Vector2, deadzone: number = DEFAULT_CONTROL_SETTINGS.stickDeadzone): Vector2 {
  const length = Math.hypot(x, y)
  if (!(length > deadzone)) return out.set(0, 0)
  const scaled = Math.min(1, (length - deadzone) / (1 - deadzone))
  return out.set((x / length) * scaled, (y / length) * scaled)
}

/** Raw device state the bindings read. */
export interface InputSource {
  /** 1 while a key, mouse button or synthetic code is held; a controller button's analog value 0..1. */
  codeValue(code: string): number
  /** A controller stick after the dead zone: x = right, y = UP (the browser reports up as negative). */
  stick(which: 'left' | 'right'): Vector2
}

/** Synthetic values an agent set for an action (`SyntheticInput` kind "action"). */
export type SyntheticActionValue = boolean | number | readonly [number, number]

export const syntheticAsBoolean = (v: SyntheticActionValue | undefined): boolean =>
  v === true || (typeof v === 'number' && v !== 0) || (Array.isArray(v) && (v[0] !== 0 || v[1] !== 0))

export const syntheticAsNumber = (v: SyntheticActionValue | undefined): number =>
  typeof v === 'number' ? clamp(v, -1, 1) : v === true ? 1 : 0

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Controls prepared for fast lookups. */
export interface CompiledControls {
  doc: ControlsDoc
  byId: Map<string, Action>
  /** Code -> ids of the button actions it triggers. */
  buttonsByCode: Map<string, string[]>
  /** Direction actions with a `mouse` binding (their values are pixels per frame). */
  pointerDirections: Set<string>
  /** Amount actions with a `wheel` binding. */
  wheelAmounts: Set<string>
}

export function compileControls(doc: ControlsDoc): CompiledControls {
  const byId = new Map<string, Action>()
  const buttonsByCode = new Map<string, string[]>()
  const pointerDirections = new Set<string>()
  const wheelAmounts = new Set<string>()
  for (const action of doc.actions) {
    if (byId.has(action.id)) continue
    byId.set(action.id, action)
    if (action.kind === 'button') {
      for (const code of action.bindings) {
        const ids = buttonsByCode.get(code) ?? []
        if (!ids.includes(action.id)) ids.push(action.id)
        buttonsByCode.set(code, ids)
      }
    } else if (action.kind === 'direction') {
      if (action.bindings.some((b) => b.type === 'mouse')) pointerDirections.add(action.id)
    } else if (action.bindings.some((b) => b.type === 'wheel')) {
      wheelAmounts.add(action.id)
    }
  }
  return { doc, byId, buttonsByCode, pointerDirections, wheelAmounts }
}

const scratch = new Vector2()

/**
 * Adds up a direction's bindings other than `mouse` (plus a synthetic value)
 * and clamps the sum to length 1. x = right, y = up/forward.
 */
export function directionBase(bindings: readonly DirectionBinding[], source: InputSource, synthetic: SyntheticActionValue | undefined, out: Vector2): Vector2 {
  out.set(0, 0)
  for (const binding of bindings) {
    switch (binding.type) {
      case 'keys':
        out.x += source.codeValue(binding.right) - source.codeValue(binding.left)
        out.y += source.codeValue(binding.up) - source.codeValue(binding.down)
        break
      case 'stick':
        out.add(source.stick(binding.stick))
        break
      case 'dpad':
        out.x += source.codeValue('GamepadRight') - source.codeValue('GamepadLeft')
        out.y += source.codeValue('GamepadUp') - source.codeValue('GamepadDown')
        break
      case 'mouse':
        break
    }
  }
  if (Array.isArray(synthetic)) out.add(scratch.set(clamp(synthetic[0] ?? 0, -1, 1), clamp(synthetic[1] ?? 0, -1, 1)))
  if (out.lengthSq() > 1) out.normalize()
  return out
}

/** Adds up an amount's bindings other than `wheel` (plus a synthetic value), clamped to -1..1. */
export function amountBase(bindings: readonly AmountBinding[], source: InputSource, synthetic: SyntheticActionValue | undefined): number {
  let sum = 0
  for (const binding of bindings) {
    switch (binding.type) {
      case 'keys':
        sum += source.codeValue(binding.positive) - (binding.negative ? source.codeValue(binding.negative) : 0)
        break
      case 'stick':
        sum += source.stick(binding.stick)[binding.axis]
        break
      case 'wheel':
        break
    }
  }
  return clamp(sum + syntheticAsNumber(synthetic), -1, 1)
}

// --- prompts --------------------------------------------------------------------

export type HintDevice = 'keyboard' | 'gamepad'

interface HintOptions {
  layout: GamepadLayout
  platform: KeyPlatform
}

const name = (code: string, options: HintOptions) => inputDisplayName(code, options)

function fourKeys(up: string, left: string, down: string, right: string, options: HintOptions): string {
  if (up === 'ArrowUp' && left === 'ArrowLeft' && down === 'ArrowDown' && right === 'ArrowRight') return 'Arrow keys'
  if (up === 'GamepadUp' && left === 'GamepadLeft' && down === 'GamepadDown' && right === 'GamepadRight') return 'D-pad'
  const names = [up, left, down, right].map((code) => name(code, options))
  // "WASD", "IJKL": single letters read best run together.
  if (names.every((n) => /^[A-Z0-9]$/.test(n))) return names.join('')
  return names.join(' / ')
}

/** Which device a binding belongs to, for choosing what a prompt shows. */
function bindingDevice(action: Action, index: number): HintDevice {
  if (action.kind === 'button') return isGamepadCode(action.bindings[index]!) ? 'gamepad' : 'keyboard'
  const binding = action.bindings[index]!
  switch (binding.type) {
    case 'stick':
    case 'dpad':
      return 'gamepad'
    case 'mouse':
    case 'wheel':
      return 'keyboard'
    case 'keys': {
      const codes = 'up' in binding ? [binding.up, binding.down, binding.left, binding.right] : [binding.positive]
      return codes.every(isGamepadCode) ? 'gamepad' : 'keyboard'
    }
  }
}

function bindingText(action: Action, index: number, options: HintOptions): string {
  if (action.kind === 'button') return name(action.bindings[index]!, options)
  const binding = action.bindings[index]!
  switch (binding.type) {
    case 'stick':
      return binding.stick === 'left' ? 'Left stick' : 'Right stick'
    case 'dpad':
      return 'D-pad'
    case 'mouse':
      return 'Mouse'
    case 'wheel':
      return 'Mouse wheel'
    case 'keys':
      if ('up' in binding) return fourKeys(binding.up, binding.left, binding.down, binding.right, options)
      return binding.negative ? `${name(binding.positive, options)} / ${name(binding.negative, options)}` : name(binding.positive, options)
  }
}

/**
 * What to show in a prompt for an action on a device: "Space", "A", "Cross",
 * "WASD", "Left stick". The first binding for that device; any binding when
 * the device has none; "Unbound" when the action has no bindings.
 */
export function actionHint(action: Action, device: HintDevice, options: HintOptions): string {
  const count = action.bindings.length
  if (count === 0) return 'Unbound'
  for (let i = 0; i < count; i++) if (bindingDevice(action, i) === device) return bindingText(action, i, options)
  return bindingText(action, 0, options)
}

export const KIND_READERS: Record<ActionKind, string> = {
  button: 'input.down / input.pressed / input.released',
  direction: 'input.direction',
  amount: 'input.amount',
}

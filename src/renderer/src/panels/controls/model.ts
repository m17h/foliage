/**
 * Pure logic of the Controls screen: action ids, binding descriptions,
 * which column a binding belongs to, preset choices, document edits and
 * conflict detection. No React, no DOM (unit-tested in Node).
 */
import {
  gamepadButtonLabel,
  isGamepadCode,
  type Action,
  type ActionKind,
  type AmountBinding,
  type ControlsDoc,
  type DirectionBinding,
  type GamepadLayout,
} from '@shared/controls'
import { keyDisplayName, type KeyPlatform } from '@/components/ui/key-names'

// --- ids --------------------------------------------------------------------------

export const ACTION_ID_PATTERN = /^[a-z][A-Za-z0-9]*$/
export const ACTION_ID_MAX = 40

/** camelCase code name for a label: "Open map" → "openMap", "2nd jump" → "action2ndJump". */
export function idFromLabel(label: string): string {
  const words = label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  if (!words.length) return 'action'
  let id = words
    .map((word, index) => {
      // Keep inner capitals of words like "HUD" readable: "toggleHud".
      const lower = word.toLowerCase()
      return index === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1)
    })
    .join('')
  if (!/^[a-z]/.test(id)) id = `action${id.charAt(0).toUpperCase()}${id.slice(1)}`
  return id.slice(0, ACTION_ID_MAX)
}

/** `base`, or `base2`, `base3`… so that it is not in `taken`. */
export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = String(n)
    const candidate = `${base.slice(0, ACTION_ID_MAX - suffix.length)}${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

/** Unique id derived from a label. */
export function deriveActionId(label: string, taken: Iterable<string>): string {
  return uniqueId(idFromLabel(label), taken)
}

/** Why `id` cannot be used (plain words), or null when it is fine. `self` is the action being renamed. */
export function actionIdProblem(id: string, doc: ControlsDoc, self?: string): string | null {
  if (!id) return 'Enter a code name.'
  if (id.length > ACTION_ID_MAX) return `Use at most ${ACTION_ID_MAX} characters.`
  if (!/^[a-z]/.test(id)) return 'Start with a lowercase letter, like “jump”.'
  if (!ACTION_ID_PATTERN.test(id)) return 'Use only letters and digits, like “openMap”.'
  if (id !== self && doc.actions.some((a) => a.id === id)) return 'Another action already uses this name.'
  return null
}

// --- kinds ------------------------------------------------------------------------

export const KIND_INFO: Record<ActionKind, { label: string; summary: string; examples: string }> = {
  button: { label: 'Button', summary: 'Pressed or not.', examples: 'Jump, interact, shoot' },
  direction: { label: 'Direction', summary: 'Which way, like moving or looking around.', examples: 'Move, look, aim' },
  amount: { label: 'Amount', summary: 'How much, from nothing to full.', examples: 'Throttle, brake, zoom' },
}

// --- columns ----------------------------------------------------------------------

export type Device = 'keyboard' | 'controller'

export type AnyBinding = string | DirectionBinding | AmountBinding

export function bindingDevice(kind: ActionKind, binding: AnyBinding): Device {
  if (kind === 'button') return isGamepadCode(binding as string) ? 'controller' : 'keyboard'
  if (kind === 'direction') {
    const b = binding as DirectionBinding
    if (b.type === 'keys') return [b.up, b.down, b.left, b.right].every(isGamepadCode) ? 'controller' : 'keyboard'
    return b.type === 'mouse' ? 'keyboard' : 'controller'
  }
  const b = binding as AmountBinding
  if (b.type === 'keys') return isGamepadCode(b.positive) && (!b.negative || isGamepadCode(b.negative)) ? 'controller' : 'keyboard'
  return b.type === 'wheel' ? 'keyboard' : 'controller'
}

/** Bindings of one column, with their index in `action.bindings`. */
export function columnBindings(action: Action, device: Device): { binding: AnyBinding; index: number }[] {
  const out: { binding: AnyBinding; index: number }[] = []
  ;(action.bindings as AnyBinding[]).forEach((binding, index) => {
    if (bindingDevice(action.kind, binding) === device) out.push({ binding, index })
  })
  return out
}

// --- describing inputs --------------------------------------------------------------

export interface DescribeOptions {
  layout?: GamepadLayout
  platform?: KeyPlatform
}

/** Name of one key, mouse button or controller button. */
export function inputName(code: string, options: DescribeOptions = {}): string {
  if (isGamepadCode(code)) return gamepadButtonLabel(code, options.layout ?? 'xbox')
  return keyDisplayName(code, options.platform ?? 'other')
}

const WASD = { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' }
const ARROWS = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }
const sameKeys = (b: { up: string; down: string; left: string; right: string }, k: typeof WASD) =>
  b.up === k.up && b.down === k.down && b.left === k.left && b.right === k.right

const STICK_NAME = { left: 'Left stick', right: 'Right stick' } as const

/** Words for one binding, e.g. "Space", "W A S D", "Left stick up/down", "RT / LT". */
export function describeBinding(kind: ActionKind, binding: AnyBinding, options: DescribeOptions = {}): string {
  const name = (code: string) => inputName(code, options)
  if (kind === 'button') return name(binding as string)
  if (kind === 'direction') {
    const b = binding as DirectionBinding
    switch (b.type) {
      case 'keys':
        if (sameKeys(b, WASD)) return 'W A S D'
        if (sameKeys(b, ARROWS)) return 'Arrow keys'
        return [b.up, b.left, b.down, b.right].map(name).join(' ')
      case 'stick':
        return STICK_NAME[b.stick]
      case 'dpad':
        return 'D-pad'
      case 'mouse':
        return 'Mouse movement'
    }
  }
  const b = binding as AmountBinding
  switch (b.type) {
    case 'keys':
      return b.negative ? `${name(b.positive)} / ${name(b.negative)}` : name(b.positive)
    case 'stick':
      return `${STICK_NAME[b.stick]} ${b.axis === 'x' ? 'left/right' : 'up/down'}`
    case 'wheel':
      return 'Mouse wheel'
  }
}

/** One line for an action's bindings in a column ("Space or E"), or null when none. */
export function describeColumn(action: Action, device: Device, options: DescribeOptions = {}): string | null {
  const parts = columnBindings(action, device).map(({ binding }) => describeBinding(action.kind, binding, options))
  return parts.length ? parts.join(', ') : null
}

/** Short summary of all bindings, keyboard first: "Space · A". */
export function summarizeAction(action: Action, options: DescribeOptions = {}): string {
  const keyboard = describeColumn(action, 'keyboard', options)
  const controller = describeColumn(action, 'controller', options)
  const parts = [keyboard, controller].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Not set'
}

// --- presets ------------------------------------------------------------------------

export interface BindingPreset<B> {
  id: string
  label: string
  /** Optional one-line explanation. */
  hint?: string
  binding: B
}

export function directionPresets(device: Device): BindingPreset<DirectionBinding>[] {
  if (device === 'keyboard') {
    return [
      { id: 'wasd', label: 'W A S D', hint: 'The usual keys for moving', binding: { type: 'keys', ...WASD } },
      { id: 'arrows', label: 'Arrow keys', binding: { type: 'keys', ...ARROWS } },
      { id: 'mouse', label: 'Mouse movement', hint: 'For looking around', binding: { type: 'mouse' } },
    ]
  }
  return [
    { id: 'left', label: 'Left stick', binding: { type: 'stick', stick: 'left' } },
    { id: 'right', label: 'Right stick', binding: { type: 'stick', stick: 'right' } },
    { id: 'dpad', label: 'D-pad', binding: { type: 'dpad' } },
  ]
}

export function amountPresets(device: Device, layout: GamepadLayout = 'xbox'): BindingPreset<AmountBinding>[] {
  if (device === 'keyboard') {
    return [{ id: 'wheel', label: 'Mouse wheel', hint: 'Scroll up for more, down for less', binding: { type: 'wheel' } }]
  }
  const rt = gamepadButtonLabel('GamepadRT', layout)
  const lt = gamepadButtonLabel('GamepadLT', layout)
  return [
    {
      id: 'triggers',
      label: 'Both triggers',
      hint: `${rt} for more, ${lt} for less`,
      binding: { type: 'keys', positive: 'GamepadRT', negative: 'GamepadLT' },
    },
    { id: 'rt', label: `Right trigger (${rt})`, hint: 'Press harder for more', binding: { type: 'keys', positive: 'GamepadRT' } },
    { id: 'lt', label: `Left trigger (${lt})`, hint: 'Press harder for more', binding: { type: 'keys', positive: 'GamepadLT' } },
    { id: 'lx', label: 'Left stick left/right', binding: { type: 'stick', stick: 'left', axis: 'x' } },
    { id: 'ly', label: 'Left stick up/down', binding: { type: 'stick', stick: 'left', axis: 'y' } },
    { id: 'rx', label: 'Right stick left/right', binding: { type: 'stick', stick: 'right', axis: 'x' } },
    { id: 'ry', label: 'Right stick up/down', binding: { type: 'stick', stick: 'right', axis: 'y' } },
  ]
}

export function sameBinding(a: AnyBinding, b: AnyBinding): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// --- edits --------------------------------------------------------------------------

function mapAction(doc: ControlsDoc, id: string, fn: (action: Action) => Action): ControlsDoc {
  return { ...doc, actions: doc.actions.map((action) => (action.id === id ? fn(action) : action)) }
}

const withBindings = (action: Action, bindings: AnyBinding[]): Action => ({ ...action, bindings }) as Action

export function addAction(
  doc: ControlsDoc,
  input: { label: string; kind: ActionKind; description?: string; id?: string },
): { doc: ControlsDoc; id: string } {
  const id = input.id ?? deriveActionId(input.label, doc.actions.map((a) => a.id))
  const action = { kind: input.kind, id, label: input.label.trim(), description: input.description?.trim() ?? '', bindings: [] } as Action
  return { doc: { ...doc, actions: [...doc.actions, action] }, id }
}

export function updateAction(doc: ControlsDoc, id: string, patch: { label?: string; description?: string }): ControlsDoc {
  return mapAction(doc, id, (action) => ({ ...action, ...patch }))
}

export function renameActionId(doc: ControlsDoc, id: string, next: string): ControlsDoc {
  return mapAction(doc, id, (action) => ({ ...action, id: next }))
}

export function removeAction(doc: ControlsDoc, id: string): ControlsDoc {
  return { ...doc, actions: doc.actions.filter((a) => a.id !== id) }
}

/** Moves an action `delta` places (clamped). Returns the same doc when nothing moves. */
export function moveAction(doc: ControlsDoc, id: string, delta: number): ControlsDoc {
  const from = doc.actions.findIndex((a) => a.id === id)
  if (from < 0) return doc
  const to = Math.max(0, Math.min(doc.actions.length - 1, from + delta))
  if (to === from) return doc
  const actions = [...doc.actions]
  const [moved] = actions.splice(from, 1)
  actions.splice(to, 0, moved!)
  return { ...doc, actions }
}

/** Adds a binding at the end; a binding the action already has is not added twice. */
export function addBinding(doc: ControlsDoc, id: string, binding: AnyBinding): ControlsDoc {
  return mapAction(doc, id, (action) => {
    const list = action.bindings as AnyBinding[]
    if (list.some((b) => sameBinding(b, binding)) || list.length >= 16) return action
    return withBindings(action, [...list, binding])
  })
}

/** Replaces the binding at `index`; drops another identical binding of the action. */
export function replaceBinding(doc: ControlsDoc, id: string, index: number, binding: AnyBinding): ControlsDoc {
  return mapAction(doc, id, (action) => {
    const list = action.bindings as AnyBinding[]
    if (index < 0 || index >= list.length) return action
    const next = list.map((b, i) => (i === index ? binding : b)).filter((b, i) => i === index || !sameBinding(b, binding))
    return withBindings(action, next)
  })
}

export function removeBinding(doc: ControlsDoc, id: string, index: number): ControlsDoc {
  return mapAction(doc, id, (action) => withBindings(action, (action.bindings as AnyBinding[]).filter((_, i) => i !== index)))
}

// --- conflicts --------------------------------------------------------------------------

/**
 * The physical inputs a binding listens to. Keys, mouse buttons and
 * controller buttons are their codes; sticks are split per axis so a whole
 * stick overlaps a single axis of it.
 */
export function bindingSources(kind: ActionKind, binding: AnyBinding): string[] {
  if (kind === 'button') return [binding as string]
  if (kind === 'direction') {
    const b = binding as DirectionBinding
    switch (b.type) {
      case 'keys':
        return [b.up, b.down, b.left, b.right]
      case 'stick':
        return b.stick === 'left' ? ['LeftStickX', 'LeftStickY'] : ['RightStickX', 'RightStickY']
      case 'dpad':
        return ['GamepadUp', 'GamepadDown', 'GamepadLeft', 'GamepadRight']
      case 'mouse':
        return ['MouseMove']
    }
  }
  const b = binding as AmountBinding
  switch (b.type) {
    case 'keys':
      return b.negative ? [b.positive, b.negative] : [b.positive]
    case 'stick':
      return [`${b.stick === 'left' ? 'Left' : 'Right'}Stick${b.axis.toUpperCase()}`]
    case 'wheel':
      return ['MouseWheel']
  }
}

/** Name of a source from `bindingSources`, merging both axes of a stick. */
export function describeSources(sources: readonly string[], options: DescribeOptions = {}): string {
  const names: string[] = []
  const set = new Set(sources)
  for (const side of ['Left', 'Right'] as const) {
    const x = set.delete(`${side}StickX`)
    const y = set.delete(`${side}StickY`)
    if (x && y) names.push(`${side} stick`)
    else if (x) names.push(`${side} stick left/right`)
    else if (y) names.push(`${side} stick up/down`)
  }
  if (set.delete('MouseMove')) names.push('Mouse movement')
  if (set.delete('MouseWheel')) names.push('Mouse wheel')
  for (const code of set) names.push(inputName(code, options))
  return names.join(', ')
}

export interface Conflict {
  /** Binding of this action that overlaps. */
  index: number
  otherId: string
  otherIndex: number
  /** The shared physical inputs. */
  sources: string[]
  /** Removing the other action's binding would also remove inputs that are not shared (e.g. all of W A S D). */
  otherIsComposite: boolean
  thisIsComposite: boolean
}

/** Every overlap between bindings of different actions, per action id. */
export function findConflicts(doc: ControlsDoc): Map<string, Conflict[]> {
  const users = new Map<string, { id: string; index: number; size: number }[]>()
  for (const action of doc.actions) {
    ;(action.bindings as AnyBinding[]).forEach((binding, index) => {
      const sources = new Set(bindingSources(action.kind, binding))
      for (const source of sources) {
        const list = users.get(source) ?? []
        list.push({ id: action.id, index, size: sources.size })
        users.set(source, list)
      }
    })
  }
  const byPair = new Map<string, Conflict & { id: string; size: number; otherSize: number }>()
  for (const [source, list] of users) {
    for (const a of list) {
      for (const b of list) {
        if (a.id === b.id) continue
        const key = `${a.id}\u0000${a.index}\u0000${b.id}\u0000${b.index}`
        const existing = byPair.get(key)
        if (existing) existing.sources.push(source)
        else
          byPair.set(key, {
            id: a.id,
            index: a.index,
            otherId: b.id,
            otherIndex: b.index,
            sources: [source],
            thisIsComposite: false,
            otherIsComposite: false,
            size: a.size,
            otherSize: b.size,
          })
      }
    }
  }
  const out = new Map<string, Conflict[]>()
  for (const { id, size, otherSize, ...conflict } of byPair.values()) {
    // Composite: removing that binding would also remove inputs that are not shared.
    conflict.thisIsComposite = size > conflict.sources.length
    conflict.otherIsComposite = otherSize > conflict.sources.length
    const list = out.get(id) ?? []
    list.push(conflict)
    out.set(id, list)
  }
  return out
}

/** Binding indexes of an action that take part in a conflict. */
export function conflictedIndexes(conflicts: readonly Conflict[] | undefined): Set<number> {
  return new Set((conflicts ?? []).map((c) => c.index))
}

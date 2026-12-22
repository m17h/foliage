/**
 * Controls: the project's named input actions and what triggers them.
 *
 * Game code never asks "is Space down"; it asks "is `jump` down". Which keys,
 * mouse buttons and controller buttons mean `jump` is decided here, in one
 * place per project (`controls.json`), edited on the Controls screen or by an
 * agent. A project without the file uses `DEFAULT_CONTROLS`, so keyboard,
 * mouse and controllers all work before anyone configures anything.
 */
import { z } from 'zod'
import { formatField } from './naming'
import { stringifyPretty } from './scene'

export const CONTROLS_FILE = 'controls.json'
export const CONTROLS_FORMAT = 'foliage.controls'
export const CONTROLS_VERSION = 1

// --- input codes --------------------------------------------------------------

/**
 * Controller buttons, in the order of the browser's "standard" gamepad
 * mapping (index = button index). Named after the Xbox layout; other
 * controllers map by position, so `GamepadA` is always the bottom face button.
 */
export const GAMEPAD_BUTTONS = [
  'GamepadA',
  'GamepadB',
  'GamepadX',
  'GamepadY',
  'GamepadLB',
  'GamepadRB',
  'GamepadLT',
  'GamepadRT',
  'GamepadBack',
  'GamepadStart',
  'GamepadLS',
  'GamepadRS',
  'GamepadUp',
  'GamepadDown',
  'GamepadLeft',
  'GamepadRight',
] as const
export type GamepadButton = (typeof GAMEPAD_BUTTONS)[number]

export const MOUSE_BUTTONS = ['Mouse0', 'Mouse1', 'Mouse2'] as const

export function isGamepadCode(code: string): code is GamepadButton {
  return (GAMEPAD_BUTTONS as readonly string[]).includes(code)
}

/** Families of controllers whose buttons are labelled differently. */
export const GAMEPAD_LAYOUTS = ['xbox', 'playstation', 'switch'] as const
export type GamepadLayout = (typeof GAMEPAD_LAYOUTS)[number]

const GAMEPAD_LABELS: Record<GamepadLayout, Record<GamepadButton, string>> = {
  xbox: {
    GamepadA: 'A',
    GamepadB: 'B',
    GamepadX: 'X',
    GamepadY: 'Y',
    GamepadLB: 'LB',
    GamepadRB: 'RB',
    GamepadLT: 'LT',
    GamepadRT: 'RT',
    GamepadBack: 'View',
    GamepadStart: 'Menu',
    GamepadLS: 'Left stick click',
    GamepadRS: 'Right stick click',
    GamepadUp: 'D-pad up',
    GamepadDown: 'D-pad down',
    GamepadLeft: 'D-pad left',
    GamepadRight: 'D-pad right',
  },
  playstation: {
    GamepadA: 'Cross',
    GamepadB: 'Circle',
    GamepadX: 'Square',
    GamepadY: 'Triangle',
    GamepadLB: 'L1',
    GamepadRB: 'R1',
    GamepadLT: 'L2',
    GamepadRT: 'R2',
    GamepadBack: 'Create',
    GamepadStart: 'Options',
    GamepadLS: 'L3',
    GamepadRS: 'R3',
    GamepadUp: 'D-pad up',
    GamepadDown: 'D-pad down',
    GamepadLeft: 'D-pad left',
    GamepadRight: 'D-pad right',
  },
  // Switch controllers report by position too: the bottom face button is B.
  switch: {
    GamepadA: 'B',
    GamepadB: 'A',
    GamepadX: 'Y',
    GamepadY: 'X',
    GamepadLB: 'L',
    GamepadRB: 'R',
    GamepadLT: 'ZL',
    GamepadRT: 'ZR',
    GamepadBack: 'Minus',
    GamepadStart: 'Plus',
    GamepadLS: 'Left stick click',
    GamepadRS: 'Right stick click',
    GamepadUp: 'D-pad up',
    GamepadDown: 'D-pad down',
    GamepadLeft: 'D-pad left',
    GamepadRight: 'D-pad right',
  },
}

/** What the button is called on a controller of the given family. */
export function gamepadButtonLabel(code: GamepadButton, layout: GamepadLayout = 'xbox'): string {
  return GAMEPAD_LABELS[layout][code]
}

/** Guesses the controller family from the id the browser reports (`Gamepad.id`). */
export function gamepadLayoutFromId(id: string): GamepadLayout {
  const text = id.toLowerCase()
  if (/054c|dualshock|dualsense|playstation|ps[345]/.test(text)) return 'playstation'
  if (/057e|nintendo|switch|joy-?con|pro controller/.test(text)) return 'switch'
  return 'xbox'
}

// --- actions ------------------------------------------------------------------

/** A key (`KeyboardEvent.code`), mouse button ("Mouse0".."Mouse2") or controller button. */
const InputCode = z.string().min(1).max(40)

/** Ways to produce a direction (x = right, y = up/forward, each -1..1). */
export const DirectionBindingSchema = z.discriminatedUnion('type', [
  /** Four keys or buttons. */
  z.object({ type: z.literal('keys'), up: InputCode, down: InputCode, left: InputCode, right: InputCode }),
  /** A controller stick. */
  z.object({ type: z.literal('stick'), stick: z.enum(['left', 'right']) }),
  /** The controller's D-pad. */
  z.object({ type: z.literal('dpad') }),
  /** Mouse movement (for looking around). Reported in pixels, not -1..1. */
  z.object({ type: z.literal('mouse') }),
])
export type DirectionBinding = z.infer<typeof DirectionBindingSchema>

/** Ways to produce an amount (-1..1, or 0..1 when there is no negative side). */
export const AmountBindingSchema = z.discriminatedUnion('type', [
  /** One key or button for each side; `negative` is optional. Analog triggers give partial amounts. */
  z.object({ type: z.literal('keys'), positive: InputCode, negative: InputCode.optional() }),
  /** One axis of a controller stick. */
  z.object({ type: z.literal('stick'), stick: z.enum(['left', 'right']), axis: z.enum(['x', 'y']) }),
  /** The mouse wheel. */
  z.object({ type: z.literal('wheel') }),
])
export type AmountBinding = z.infer<typeof AmountBindingSchema>

const actionCommon = {
  /**
   * Name used by game code, e.g. "jump". camelCase starting with a lowercase
   * letter, so it can never be confused with a raw input code ("Space").
   */
  id: z.string().regex(/^[a-z][A-Za-z0-9]*$/, 'Use a camelCase name such as "jump" or "openMap"').max(40),
  /** Shown to the user, e.g. "Jump". */
  label: z.string().max(60).default(''),
  /** One plain sentence about what the action does in the game. */
  description: z.string().max(200).default(''),
}

export const ActionSchema = z.discriminatedUnion('kind', [
  /** Pressed or not: jump, interact, attack. Any of the bindings triggers it. */
  z.object({ kind: z.literal('button'), ...actionCommon, bindings: z.array(InputCode).max(16).default([]) }),
  /** A direction: move, look, aim. Bindings add up (clamped to length 1, except mouse). */
  z.object({ kind: z.literal('direction'), ...actionCommon, bindings: z.array(DirectionBindingSchema).max(16).default([]) }),
  /** An amount: throttle, zoom, lean. */
  z.object({ kind: z.literal('amount'), ...actionCommon, bindings: z.array(AmountBindingSchema).max(16).default([]) }),
])
export type Action = z.infer<typeof ActionSchema>
export type ActionKind = Action['kind']

export const ControlSettingsSchema = z.object({
  /** Stick movement below this is ignored (0..0.9), so worn sticks do not drift. */
  stickDeadzone: z.number().min(0).max(0.9).default(0.15),
  /** Multiplier on mouse movement for `mouse` bindings. */
  mouseSensitivity: z.number().positive().max(20).default(1),
  /** Pixels per second a fully tilted stick counts as, when it is added to a direction that also has a `mouse` binding. */
  stickLookSpeed: z.number().positive().max(10000).default(900),
  /** Flips up/down for directions that have a `mouse` binding. */
  invertLookY: z.boolean().default(false),
  /** Allows games to rumble the controller. */
  vibration: z.boolean().default(true),
})
export type ControlSettings = z.infer<typeof ControlSettingsSchema>

export const DEFAULT_CONTROL_SETTINGS: ControlSettings = {
  stickDeadzone: 0.15,
  mouseSensitivity: 1,
  stickLookSpeed: 900,
  invertLookY: false,
  vibration: true,
}

export const ControlsDocSchema = z.object({
  format: formatField(CONTROLS_FORMAT),
  version: z.literal(CONTROLS_VERSION).default(CONTROLS_VERSION),
  settings: ControlSettingsSchema.default(DEFAULT_CONTROL_SETTINGS),
  /** In display order. Ids are unique. */
  actions: z.array(ActionSchema).max(1000).default([]),
})
export type ControlsDoc = z.infer<typeof ControlsDocSchema>

/** What every project has until it defines its own controls. */
export const DEFAULT_CONTROLS: ControlsDoc = {
  format: CONTROLS_FORMAT,
  version: CONTROLS_VERSION,
  settings: { ...DEFAULT_CONTROL_SETTINGS },
  actions: [
    {
      kind: 'direction',
      id: 'move',
      label: 'Move',
      description: 'Walk, run or steer.',
      bindings: [
        { type: 'keys', up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' },
        { type: 'keys', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' },
        { type: 'stick', stick: 'left' },
        { type: 'dpad' },
      ],
    },
    {
      kind: 'direction',
      id: 'look',
      label: 'Look',
      description: 'Turn the camera.',
      bindings: [{ type: 'mouse' }, { type: 'stick', stick: 'right' }],
    },
    { kind: 'button', id: 'jump', label: 'Jump', description: 'Jump up, or over a gap.', bindings: ['Space', 'GamepadA'] },
    { kind: 'button', id: 'sprint', label: 'Sprint', description: 'Hold to move faster.', bindings: ['ShiftLeft', 'GamepadLS'] },
    { kind: 'button', id: 'interact', label: 'Interact', description: 'Use, talk, pick up.', bindings: ['KeyE', 'GamepadX'] },
    { kind: 'button', id: 'primary', label: 'Primary action', description: 'Attack, shoot or use the held item.', bindings: ['Mouse0', 'GamepadRT'] },
    { kind: 'button', id: 'secondary', label: 'Secondary action', description: 'Aim, block or alternate use.', bindings: ['Mouse2', 'GamepadLT'] },
    { kind: 'button', id: 'crouch', label: 'Crouch', description: 'Hold to crouch and sneak.', bindings: ['KeyC', 'GamepadB'] },
    { kind: 'button', id: 'dodge', label: 'Dodge', description: 'Roll or dash out of the way.', bindings: ['KeyQ', 'GamepadRB'] },
    { kind: 'button', id: 'pause', label: 'Pause', description: 'Open the pause menu.', bindings: ['Escape', 'GamepadStart'] },
  ],
}

export type ControlsParseResult = { ok: true; doc: ControlsDoc } | { ok: false; error: string }

/** Validate an already-parsed value as a controls document. */
export function validateControls(value: unknown): ControlsParseResult {
  const parsed = ControlsDocSchema.safeParse(value)
  if (!parsed.success) {
    const error = parsed.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`)
      .join('\n')
    return { ok: false, error }
  }
  const seen = new Set<string>()
  for (const action of parsed.data.actions) {
    if (seen.has(action.id)) return { ok: false, error: `Duplicate action "${action.id}".` }
    seen.add(action.id)
  }
  return { ok: true, doc: parsed.data }
}

/** Parse `controls.json` text. Never throws. */
export function parseControls(text: string): ControlsParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return validateControls(raw)
}

export function serializeControls(doc: ControlsDoc): string {
  const validated = validateControls(doc)
  if (!validated.ok) throw new Error(`Cannot serialize controls: ${validated.error}`)
  return stringifyPretty(doc)
}

export function findAction(doc: ControlsDoc, id: string): Action | undefined {
  return doc.actions.find((action) => action.id === id)
}

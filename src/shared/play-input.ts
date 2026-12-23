/**
 * The steps of a play test (play_game `input`): what is held, where the mouse
 * goes, code run inside the game, and for how long. One schema for the agent's
 * tool (main) and the editor that plays the steps (renderer), so the two never
 * disagree about what a step may be.
 *
 * The limits only keep a call from hanging the editor: a longer test is two calls.
 */
import { z } from 'zod'
import { ACTION_ID_PATTERN, GAME_INPUT_LIMITS, KEY_CODE_PATTERN, type GameInputStep } from './engine-rpc'

const axis = z.number().finite().min(-1).max(1)
/**
 * Where to point: words for a thing in the game (a button's text, a UI piece "ui/shop.ui.json#buy" or
 * "#buy", an object's id or name), a place in the world [x, y, z], or a point of the picture [x, y] (0..1).
 */
export const PointAt = z.union([z.string().min(1).max(300), z.tuple([z.number().finite(), z.number().finite()]), z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])])
export type PointAt = z.infer<typeof PointAt>

export const MOUSE_BUTTONS = ['left', 'right', 'middle'] as const

export const GameMouse = z.strictObject({
  at: PointAt.optional(),
  to: PointAt.optional(),
  button: z.enum(MOUSE_BUTTONS).optional(),
  wheel: z.number().finite().optional(),
})
export type GameMouse = z.infer<typeof GameMouse>

export const GameLook = z.union([
  z.strictObject({ dx: z.number().finite().min(-GAME_INPUT_LIMITS.maxLook).max(GAME_INPUT_LIMITS.maxLook).default(0), dy: z.number().finite().min(-GAME_INPUT_LIMITS.maxLook).max(GAME_INPUT_LIMITS.maxLook).default(0) }),
  z.strictObject({ at: PointAt }),
])

export const GameInputStepSchema = z.strictObject({
  actions: z.record(z.string().regex(ACTION_ID_PATTERN), z.union([z.boolean(), axis, z.tuple([axis, axis])])).optional(),
  keys: z.array(z.string().regex(KEY_CODE_PATTERN)).max(GAME_INPUT_LIMITS.maxKeys).optional(),
  look: GameLook.optional(),
  mouse: GameMouse.optional(),
  run: z.string().min(1).max(100_000).optional(),
  until: z.string().min(1).max(10_000).optional(),
  picture: z.boolean().optional(),
  ms: z.number().finite().min(0).max(GAME_INPUT_LIMITS.maxStepMs).default(0),
}) satisfies z.ZodType<GameInputStep, unknown>

export const GameInputSteps = z.array(GameInputStepSchema).max(GAME_INPUT_LIMITS.maxSteps).refine(
  (steps) => steps.reduce((total, step) => total + step.ms, 0) <= GAME_INPUT_LIMITS.maxTotalMs,
  `The steps may last at most ${GAME_INPUT_LIMITS.maxTotalMs / 1000} s in total: play the rest in another call (the game goes on running).`,
)

const NAMED: Record<string, string> = {
  esc: 'Escape', escape: 'Escape', enter: 'Enter', return: 'Enter', space: 'Space', spacebar: 'Space', ' ': 'Space', tab: 'Tab', backspace: 'Backspace', delete: 'Delete',
  shift: 'ShiftLeft', ctrl: 'ControlLeft', control: 'ControlLeft', alt: 'AltLeft', meta: 'MetaLeft', cmd: 'MetaLeft',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
  mouse: 'Mouse0', leftmouse: 'Mouse0', mouseleft: 'Mouse0', click: 'Mouse0', rightmouse: 'Mouse2', mouseright: 'Mouse2', middlemouse: 'Mouse1', mousemiddle: 'Mouse1',
}

/** A key as people write it ("w", "esc", "Left mouse") as its KeyboardEvent.code; codes stay as they are. */
export function keyCode(name: string): string {
  if (KEY_CODE_PATTERN.test(name) && name.length > 1 && !(name.toLowerCase() in NAMED)) return name
  if (/^[a-z]$/i.test(name)) return `Key${name.toUpperCase()}`
  if (/^[0-9]$/.test(name)) return `Digit${name}`
  return NAMED[name.toLowerCase().replace(/[\s_-]+/g, '')] ?? NAMED[name.toLowerCase()] ?? name
}

/** The step as it was meant: keys written as names or as {"Enter": true}, one key without a list, times left out. */
export function readableStep(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const step = { ...(raw as Record<string, unknown>) }
  if (typeof step.keys === 'string') step.keys = step.keys.split('+').filter(Boolean)
  else if (step.keys && typeof step.keys === 'object' && !Array.isArray(step.keys)) step.keys = Object.entries(step.keys).filter(([, on]) => on).map(([key]) => key)
  if (Array.isArray(step.keys)) step.keys = step.keys.map((key) => (typeof key === 'string' ? keyCode(key) : key))
  if (step.actions === null) delete step.actions
  if (step.keys === null) delete step.keys
  return step
}

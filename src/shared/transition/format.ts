/**
 * Scene transitions: how the view goes from one scene to the next (a restart,
 * the next level, a Teleport to another scene, Continue, game code's
 * `game.loadScene(path, { transition })`), and the cover game code and
 * sequences draw over the view.
 *
 *   fade      the view fades to a color and back (what every game did before)
 *   dissolve  the view breaks into dots of the color: in pixel-art scenes an
 *             ordered (Bayer) dither in whole art pixels, else fine noise
 *   iris      a circle closes on the player (or an object, or a point of the
 *             view) and opens again on the new scene at its player
 *   wipe      the color sweeps across the view in a direction, soft or hard
 *   pixelate  the picture gets blockier and darker, then the new one sharpens
 *   shutter   stripes close like blinds, then open
 *
 * Each has a color, the time going out and coming in, an easing and (iris,
 * wipe, shutter) a soft or hard edge. In pixel-art scenes every edge falls on
 * whole art pixels. The game draws it above everything it draws itself
 * (runtime/transition) and below the editor's own overlays.
 *
 * Two kinds are the project's own: a picture (`picture`: a project image whose
 * dark parts are covered first, given by its path wherever a kind goes) and one
 * drawn by game code (`own`: `game.transition.add('ink', draw)`, then by name).
 *
 * Pure: parsing loose input (game code, behavior settings, Claude) into a
 * full spec. Unit tested.
 */

import { isImagePath } from '../sprite'

export const TRANSITION_KINDS = ['fade', 'dissolve', 'iris', 'wipe', 'pixelate', 'shutter'] as const
export type TransitionKind = (typeof TRANSITION_KINDS)[number]

/** The words the editor shows for each kind. */
export const TRANSITION_INFO: Record<TransitionKind, { label: string; hint: string }> = {
  fade: { label: 'Fade', hint: 'The view fades to the color and back.' },
  dissolve: { label: 'Dissolve', hint: 'The view breaks into dots of the color (whole art pixels in pixel art).' },
  iris: { label: 'Iris', hint: 'A circle closes on the player, then opens on the new scene.' },
  wipe: { label: 'Wipe', hint: 'The color sweeps across the view.' },
  pixelate: { label: 'Pixelate', hint: 'The picture gets blockier and darker, then the new one sharpens.' },
  shutter: { label: 'Shutter', hint: 'Stripes close like blinds, then open.' },
}

/** What a drawn transition gets each frame (`game.transition.add`). */
export interface OwnTransitionMoment {
  /** 'out': covering (p rises 0 to 1); 'in': uncovering (p falls 1 to 0). */
  phase: 'out' | 'in'
  p: number
  /** The canvas over the view, device pixels. */
  width: number
  height: number
  /** Device pixels per CSS pixel, and per art pixel in pixel art (else 0). */
  scale: number
  artPixel: number
  color: string
  /** Where the transition's `at` is (the player by default), device pixels. */
  x: number
  y: number
  /** A picture of the view as it was when covering began (null coming in). */
  view: CanvasImageSource | null
}
export type OwnTransitionDraw = (context: CanvasRenderingContext2D, moment: OwnTransitionMoment) => void

/** Transitions the game's code draws, by name. They outlive the scene that added them, so one can go in on the next. */
export const OWN_TRANSITIONS = new Map<string, OwnTransitionDraw>()

/** Whether a value names a picture to use as a transition. */
export function isTransitionPicture(v: unknown): v is string {
  return typeof v === 'string' && isImagePath(v.trim())
}

/**
 * What a transition's name stands for: a kind, a picture's path, or one the game's code draws. Null: nothing
 * by that name.
 */
export function transitionLook(v: unknown): Pick<TransitionSpec, 'kind' | 'picture' | 'own'> | null {
  if (isTransitionKind(v)) return { kind: v }
  if (isTransitionPicture(v)) return { kind: 'picture', picture: v.trim() }
  if (typeof v === 'string' && OWN_TRANSITIONS.has(v)) return { kind: 'own', own: v }
  return null
}

const withLook = (spec: TransitionSpec, look: Pick<TransitionSpec, 'kind' | 'picture' | 'own'>): TransitionSpec => {
  const { picture: _picture, own: _own, ...rest } = spec
  return { ...rest, ...look }
}

export const TRANSITION_EASES = ['smooth', 'linear', 'both', 'steps'] as const
export type TransitionEase = (typeof TRANSITION_EASES)[number]
export const TRANSITION_EASE_LABELS: Record<TransitionEase, string> = {
  smooth: 'Smooth',
  linear: 'Even',
  both: 'Gentle',
  steps: 'Steps (retro)',
}

/** The 8 directions a wipe or shutter can move, as screen angles (degrees clockwise from right, y down). */
export const TRANSITION_DIRECTIONS = {
  right: 0,
  'down-right': 45,
  down: 90,
  'down-left': 135,
  left: 180,
  'up-left': 225,
  up: 270,
  'up-right': 315,
} as const
export type TransitionDirection = keyof typeof TRANSITION_DIRECTIONS
export const TRANSITION_DIRECTION_LABELS: Record<TransitionDirection, string> = {
  right: 'Right',
  'down-right': 'Down and right',
  down: 'Down',
  'down-left': 'Down and left',
  left: 'Left',
  'up-left': 'Up and left',
  up: 'Up',
  'up-right': 'Up and right',
}

/**
 * Where an iris closes (going out) and opens (coming in): the player (default;
 * the middle of the view without one), the middle of the view, an object of
 * the scene (its id or name; the player when it is not there), or a point of
 * the view (`x`, `y` from its top-left corner, 0..1).
 */
export type TransitionPoint = 'player' | 'center' | { object: string } | { x: number; y: number }

export interface TransitionSpec {
  kind: TransitionKind | 'picture' | 'own'
  /** 'picture': the project image (dark parts are covered first). */
  picture?: string
  /** 'own': the name of a transition the game's code draws. */
  own?: string
  /** Hex color the view is covered with. */
  color: string
  /** Seconds going out (covering) and coming in (uncovering). */
  out: number
  in: number
  ease: TransitionEase
  /** Iris, wipe, shutter and picture: a soft (dithered in pixel art) or hard edge. */
  edge: 'soft' | 'hard'
  /** Wipe and shutter: the way the color moves, degrees clockwise from right on screen. */
  angle: number
  /** Iris: where it closes and opens. */
  at: TransitionPoint
}

/** Every game's scene change before transitions existed: half a second of black fade. */
export const DEFAULT_TRANSITION: TransitionSpec = { kind: 'fade', color: '#000000', out: 0.25, in: 0.25, ease: 'smooth', edge: 'soft', angle: 0, at: 'player' }
export const MAX_TRANSITION_SECONDS = 10

/** A fade as the kit stored it before (total seconds, half out and half in). */
export interface LegacyFade {
  seconds: number
  color: string
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const seconds = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_TRANSITION_SECONDS, Math.max(0, v)) : null)

export function isTransitionKind(v: unknown): v is TransitionKind {
  return typeof v === 'string' && (TRANSITION_KINDS as readonly string[]).includes(v)
}

/** Whether a value is a full spec (made by `transitionOf`), not loose input. */
export function isTransitionSpec(v: unknown): v is TransitionSpec {
  return isRecord(v) && (isTransitionKind(v.kind) || (v.kind === 'picture' && typeof v.picture === 'string') || (v.kind === 'own' && typeof v.own === 'string')) && typeof v.out === 'number' && typeof v.in === 'number' && typeof v.color === 'string' && typeof v.angle === 'number'
}

/** A legacy fade as a spec (exactly what the old fade did: half out, half in, smooth). */
export function fadeTransition(fade: LegacyFade): TransitionSpec {
  const total = seconds(fade.seconds) ?? DEFAULT_TRANSITION.out + DEFAULT_TRANSITION.in
  return { ...DEFAULT_TRANSITION, out: total / 2, in: total / 2, color: typeof fade.color === 'string' && fade.color.trim() ? fade.color.trim() : DEFAULT_TRANSITION.color }
}

/** A screen angle from a direction name or degrees; null when it is neither. */
export function angleOf(direction: unknown, angle?: unknown): number | null {
  if (typeof angle === 'number' && Number.isFinite(angle)) return ((angle % 360) + 360) % 360
  if (typeof direction === 'string' && direction in TRANSITION_DIRECTIONS) return TRANSITION_DIRECTIONS[direction as TransitionDirection]
  return null
}

/** The direction name nearest a screen angle. */
export function directionOf(angle: number): TransitionDirection {
  const a = ((Math.round(angle / 45) * 45) % 360 + 360) % 360
  return (Object.keys(TRANSITION_DIRECTIONS) as TransitionDirection[]).find((d) => TRANSITION_DIRECTIONS[d] === a) ?? 'right'
}

function pointOf(v: unknown, fallback: TransitionPoint): TransitionPoint {
  if (v === 'player' || v === 'center') return v
  if (typeof v === 'string' && v.trim()) return { object: v.trim() }
  if (isRecord(v)) {
    if (typeof v.x === 'number' && typeof v.y === 'number' && Number.isFinite(v.x) && Number.isFinite(v.y)) return { x: Math.min(1, Math.max(0, v.x)), y: Math.min(1, Math.max(0, v.y)) }
    if (typeof v.object === 'string' && v.object.trim()) return { object: v.object.trim() }
    // An entity from game code (its id).
    if (typeof v.id === 'string' && v.id) return { object: v.id }
  }
  return fallback
}

/**
 * Loose input as a full spec, or null for none (a cut). What isn't said comes
 * from `base` (the scene's own transition, else the default fade):
 *   - `true` the base; `false`, `null`, `"none"` no transition;
 *   - a kind ("iris"), a picture's path ("art/swirl.png") or the name of a drawn one: the base with that look;
 *   - seconds: the base taking that long (half out, half in);
 *   - `{ kind, color, seconds, out, in, ease, edge, direction | angle, at }`.
 * `warn` hears what was not understood (a kind that doesn't exist becomes a fade).
 */
export function transitionOf(input: unknown, base: TransitionSpec | null = DEFAULT_TRANSITION, warn?: (message: string) => void): TransitionSpec | null {
  const from = base ?? DEFAULT_TRANSITION
  if (input === undefined || input === true) return { ...from }
  if (input === false || input === null || input === 'none') return null
  if (typeof input === 'string') {
    const look = transitionLook(input)
    if (look) return withLook(from, look)
    warn?.(unknownTransition(input))
    return withLook(from, { kind: 'fade' })
  }
  if (typeof input === 'number') {
    const s = seconds(input)
    return s && s > 0 ? { ...from, out: s / 2, in: s / 2 } : null
  }
  if (!isRecord(input)) {
    warn?.('A transition is a name ("iris"), seconds, or { kind, color, seconds, out, in, ease, edge, direction, at }.')
    return { ...from }
  }
  let out: TransitionSpec = { ...from }
  const kind = input.kind === 'picture' || input.kind === undefined ? (input.picture ?? input.kind ?? input.type) : (input.kind ?? input.type)
  if (kind === 'none') return null
  if (kind !== undefined) {
    const look = transitionLook(kind)
    if (!look) warn?.(unknownTransition(kind))
    out = withLook(out, look ?? { kind: 'fade' })
  }
  if (typeof input.color === 'string') {
    if (HEX.test(input.color.trim())) out.color = input.color.trim()
    else warn?.(`A transition's color is a hex color like "#000000" (got "${input.color}").`)
  }
  const total = seconds(input.seconds)
  if (total !== null) {
    out.out = total / 2
    out.in = total / 2
  }
  const o = seconds(input.out)
  if (o !== null) out.out = o
  const i = seconds(input.in)
  if (i !== null) out.in = i
  if (input.ease !== undefined) {
    if ((TRANSITION_EASES as readonly unknown[]).includes(input.ease)) out.ease = input.ease as TransitionEase
    else warn?.(`A transition's ease is one of ${TRANSITION_EASES.join(', ')} (got "${String(input.ease)}").`)
  }
  if (input.edge === 'soft' || input.edge === 'hard') out.edge = input.edge
  const angle = angleOf(input.direction, input.angle)
  if (angle !== null) out.angle = angle
  else if (input.direction !== undefined) warn?.(`A transition's direction is one of ${Object.keys(TRANSITION_DIRECTIONS).join(', ')} (got "${String(input.direction)}").`)
  if (input.at !== undefined) out.at = pointOf(input.at, out.at)
  return out.out + out.in > 0 ? out : null
}

function unknownTransition(name: unknown): string {
  return `There is no transition "${String(name)}"; it fades. Transitions: ${TRANSITION_KINDS.join(', ')}, none, the path of a picture (dark parts are covered first), or a name given to game.transition.add(name, draw).`
}

/** Whether a spec looks exactly like the fade every game had before (so it is drawn exactly as before). */
export function isPlainFade(spec: TransitionSpec): boolean {
  return spec.kind === 'fade' && spec.ease === 'smooth'
}

/**
 * Easing curves: pure functions from 0..1 (time) to 0..1 (amount), shared by
 * the runtime's tweens (`game.tween`), the editor's previews and sequences.
 *
 * Every curve starts at exactly 0 and ends at exactly 1. `back` and `elastic`
 * go past the ends on the way (an overshoot); the rest stay within 0..1.
 *
 * Names: `linear`, `smooth` (smoothstep, the engine's default), `easeIn`,
 * `easeOut`, `easeInOut` (gentle, quad), and a family with a direction:
 * `sineIn`, `quadOut`, `cubicInOut`, `quartIn`, `quintOut`, `expoIn`,
 * `circOut`, `backOut`, `elasticOut`, `bounceOut`... Other spellings people
 * know from GSAP, CSS and easings.net are understood too (`back.out`,
 * `easeOutBack`, `power2.inOut`, `ease-in-out`).
 */

export const EASE_FAMILIES = ['sine', 'quad', 'cubic', 'quart', 'quint', 'expo', 'circ', 'back', 'elastic', 'bounce'] as const
export type EaseFamily = (typeof EASE_FAMILIES)[number]
export type EaseDirection = 'In' | 'Out' | 'InOut'

/** A named easing curve. */
export type EaseName = 'linear' | 'smooth' | 'easeIn' | 'easeOut' | 'easeInOut' | `${EaseFamily}${EaseDirection}`

/** A curve from 0..1 to 0..1 (0 at 0, 1 at 1). */
export type EaseFunction = (t: number) => number

/** Every canonical name, for pickers and error messages. */
export const EASE_NAMES: readonly EaseName[] = [
  'linear',
  'smooth',
  'easeIn',
  'easeOut',
  'easeInOut',
  ...EASE_FAMILIES.flatMap((f) => (['In', 'Out', 'InOut'] as const).map((d) => `${f}${d}` as EaseName)),
]

const C1 = 1.70158
const C3 = C1 + 1
const C4 = (2 * Math.PI) / 3

function bounceOut(t: number): number {
  const n1 = 7.5625
  const d1 = 2.75
  if (t < 1 / d1) return n1 * t * t
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375
  return n1 * (t -= 2.625 / d1) * t + 0.984375
}

/** The "in" form of each family (slow start); "out" and "inOut" are made from it. */
const IN: Record<EaseFamily, EaseFunction> = {
  sine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  quad: (t) => t * t,
  cubic: (t) => t * t * t,
  quart: (t) => t * t * t * t,
  quint: (t) => t * t * t * t * t,
  expo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  circ: (t) => 1 - Math.sqrt(Math.max(0, 1 - t * t)),
  back: (t) => C3 * t * t * t - C1 * t * t,
  elastic: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * C4)),
  bounce: (t) => 1 - bounceOut(1 - t),
}

/** Exactly 0 and 1 at the ends, whatever rounding the formula has. */
function pinned(fn: EaseFunction): EaseFunction {
  return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : fn(t))
}

function make(family: EaseFamily, direction: EaseDirection): EaseFunction {
  const f = IN[family]
  if (direction === 'In') return pinned(f)
  if (direction === 'Out') return pinned((t) => 1 - f(1 - t))
  return pinned((t) => (t < 0.5 ? f(2 * t) / 2 : 1 - f(2 - 2 * t) / 2))
}

const CURVES = new Map<string, EaseFunction>()
CURVES.set('linear', pinned((t) => t))
CURVES.set('smooth', pinned((t) => t * t * (3 - 2 * t)))
CURVES.set('easeIn', make('quad', 'In'))
CURVES.set('easeOut', make('quad', 'Out'))
CURVES.set('easeInOut', make('quad', 'InOut'))
for (const family of EASE_FAMILIES) for (const d of ['In', 'Out', 'InOut'] as const) CURVES.set(`${family}${d}`, make(family, d))

/** Family words people use, by their letters only (lowercase). */
const FAMILY_WORDS: Record<string, EaseFamily | 'linear'> = {
  sine: 'sine', sin: 'sine',
  quad: 'quad', quadratic: 'quad', power1: 'quad',
  cubic: 'cubic', power2: 'cubic',
  quart: 'quart', quartic: 'quart', power3: 'quart',
  quint: 'quint', quintic: 'quint', power4: 'quint', strong: 'quint',
  expo: 'expo', exponential: 'expo',
  circ: 'circ', circular: 'circ',
  back: 'back', elastic: 'elastic', bounce: 'bounce',
  linear: 'linear', none: 'linear', power0: 'linear',
}

const normalized = new Map<string, EaseName | null>()

/**
 * The canonical name for a spelling ("back.out", "easeOutBack", "power2.inOut",
 * "ease-in-out", "BounceOut"), or null when it is not a curve.
 */
export function easeNameOf(name: string): EaseName | null {
  if (CURVES.has(name)) return name as EaseName
  const cached = normalized.get(name)
  if (cached !== undefined) return cached
  const found = parseName(name)
  normalized.set(name, found)
  return found
}

function parseName(name: string): EaseName | null {
  let s = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (s === 'linear' || s === 'none' || s === 'power0') return 'linear'
  if (s === 'smooth' || s === 'smoothstep' || s === 'ease' || s === 'default') return 'smooth'
  if (s.startsWith('ease') && s.length > 4) s = s.slice(4)
  // A direction at either end ("outback", "backout", "inoutsine"); none means "out" (as GSAP's "back").
  let direction: EaseDirection | null = null
  let family = s
  for (const [word, d] of [['inout', 'InOut'], ['in', 'In'], ['out', 'Out']] as const) {
    if (s.startsWith(word) && FAMILY_WORDS[s.slice(word.length)]) {
      direction = d
      family = s.slice(word.length)
      break
    }
    if (s.endsWith(word) && FAMILY_WORDS[s.slice(0, s.length - word.length)]) {
      direction = d
      family = s.slice(0, s.length - word.length)
      break
    }
  }
  if (direction === null) {
    // Only a direction: the gentle (quad) curve.
    if (s === 'inout') return 'easeInOut'
    if (s === 'in') return 'easeIn'
    if (s === 'out') return 'easeOut'
    if (!FAMILY_WORDS[s]) return null
    direction = 'Out'
  }
  const f = FAMILY_WORDS[family]
  if (!f) return null
  if (f === 'linear') return 'linear'
  return `${f}${direction}` as EaseName
}

/** The curve for a name (any known spelling) or a function; null for an unknown name. */
export function easeFunction(ease: EaseName | string | EaseFunction | undefined | null, fallback: EaseName = 'smooth'): EaseFunction | null {
  if (typeof ease === 'function') return ease
  if (ease === undefined || ease === null || ease === '') return CURVES.get(fallback)!
  const name = easeNameOf(ease)
  return name ? CURVES.get(name)! : null
}

/** The curve's amount at time `t` (0..1; clamped). Unknown names are linear. */
export function ease(name: EaseName | string | EaseFunction, t: number): number {
  const fn = easeFunction(name) ?? CURVES.get('linear')!
  return fn(t <= 0 ? 0 : t >= 1 ? 1 : t)
}

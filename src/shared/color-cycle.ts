/**
 * Color cycling: the classic pixel-art trick where a picture is drawn once
 * and only its colors move along a ramp, so water flows, lava churns, runes
 * pulse and conveyor belts run without extra frames.
 *
 * A cycle is an ordered list of colors (a ramp). Every pixel whose color
 * matches one of them shows the color `step` places further along the list,
 * and `step` advances with game time: a pattern drawn with the colors in
 * order (1, 2, 3, 1, 2, 3...) moves from the first color's pixels towards the
 * last's. Swaps are exact, whole colors (pixel art keeps its palette);
 * `smooth` blends between steps for painted art.
 *
 * Cycles live in sprite sheets (`*.sprite.json` `cycles`, written by Pixel
 * Studio from ramps marked to cycle), on a sprite component (`cycles`, for any
 * image, imported PNGs included), and on tile maps and tilesets. The step
 * maths here is shared by the renderer (shader uniforms), Pixel Studio's live
 * preview and the agent's contact sheets, so all of them agree.
 */
import { z } from 'zod'

/** At most this many cycles act on one sprite or tile map (sheet and own together). */
export const MAX_CYCLES = 8
/** At most this many colors in one cycle. */
export const MAX_CYCLE_COLORS = 32
/** At most this many colors in all cycles of one sprite or tile map together (the shader's table). */
export const MAX_CYCLE_TABLE = 64
/** Default color match: color steps (of 255) a pixel may differ from a cycle color and still cycle. */
export const DEFAULT_CYCLE_TOLERANCE = 2
/** Steps per second of a new cycle. */
export const DEFAULT_CYCLE_SPEED = 8

export const CYCLE_MODES = ['loop', 'back-and-forth'] as const
export type CycleMode = (typeof CYCLE_MODES)[number]

const CycleHex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

export const ColorCycleSchema = z.object({
  /** A name to tell cycles apart ("water", "runes"); game code turns cycles on and off by it. */
  name: z.string().min(1).max(60).optional(),
  /** The ramp, in the order the colors move: pixels of each color show the next ones in turn. */
  colors: z.array(CycleHex).min(2).max(MAX_CYCLE_COLORS),
  /** Steps per second (0 holds still). */
  speed: z.number().min(0).max(60).default(DEFAULT_CYCLE_SPEED),
  /** `loop` runs round and round (water, conveyor belts); `back-and-forth` runs to the end and back (pulsing runes, breathing lava). */
  mode: z.enum(CYCLE_MODES).default('loop'),
  /** 0 steady beats .. 1 very uneven timing (fire, flicker), so it never looks mechanical. */
  unevenness: z.number().min(0).max(1).default(0),
  /** Blend between steps instead of whole-color swaps (painted, non-pixel art). */
  smooth: z.boolean().default(false),
  /** How close (color steps of 255 per channel) a pixel must be to a cycle color to cycle. Default 2: exact pixel-art colors. Raise it for imported or compressed art. */
  tolerance: z.number().int().min(0).max(64).optional(),
  /** Off: the colors stay as drawn. */
  on: z.boolean().default(true),
})
export type ColorCycle = z.infer<typeof ColorCycleSchema>
/** A cycle as written in files (defaults may be missing). */
export type ColorCycleInput = z.input<typeof ColorCycleSchema>

export const ColorCyclesSchema = z.array(ColorCycleSchema).max(MAX_CYCLES)

/** A full cycle with every default filled in. */
export function colorCycle(input: ColorCycleInput): ColorCycle {
  return ColorCycleSchema.parse(input)
}

/** The name shown and used by game code: its own, else "cycle 1", "cycle 2"... by position. */
export function cycleName(cycle: Pick<ColorCycle, 'name'>, index: number): string {
  return cycle.name || `cycle ${index + 1}`
}

// --- timing --------------------------------------------------------------------------

/** Which colors a cycle shows at one moment: pixel k shows colors[k - a], blending towards colors[k - b] by `mix`. */
export interface CycleStep {
  a: number
  b: number
  mix: number
}

const STILL: CycleStep = Object.freeze({ a: 0, b: 0, mix: 0 })

/** Deterministic hash of an integer to [0, 1). */
function hash1(n: number): number {
  let h = Math.imul(n | 0, 0x27d4eb2d) ^ 0x165667b1
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smooth value noise in [-0.5, 0.5]; its slope never exceeds 1.5. */
function noise(u: number, seed: number): number {
  const i = Math.floor(u)
  const f = u - i
  const s = f * f * (3 - 2 * f)
  const a = hash1(i * 7919 + seed * 104729)
  const b = hash1((i + 1) * 7919 + seed * 104729)
  return a + (b - a) * s - 0.5
}

/**
 * Steps a cycle has moved by `time` seconds (fractional). Unevenness warps
 * time by smooth noise (never backwards: the warp's slope stays above -0.9),
 * so some steps last longer than others, differently per cycle (`seed`).
 */
export function cyclePosition(cycle: Pick<ColorCycle, 'speed' | 'unevenness'>, time: number, seed = 0): number {
  const speed = cycle.speed
  if (!(speed > 0) || !Number.isFinite(time)) return 0
  const uneven = Math.max(0, Math.min(1, cycle.unevenness || 0))
  const u = time * speed
  return uneven > 0 ? u + 0.6 * uneven * noise(u, seed + 1) : u
}

/** The offset shown after `whole` whole steps: round and round, or to the end and back. */
function offsetAt(whole: number, count: number, mode: CycleMode): number {
  if (mode === 'back-and-forth') {
    const period = 2 * (count - 1)
    const q = ((whole % period) + period) % period
    return q <= count - 1 ? q : period - q
  }
  return ((whole % count) + count) % count
}

/** What a cycle shows at `time` seconds of game time. */
export function cycleStep(cycle: Pick<ColorCycle, 'colors' | 'speed' | 'mode' | 'unevenness' | 'smooth' | 'on'>, time: number, seed = 0): CycleStep {
  const count = cycle.colors.length
  if (!cycle.on || count < 2) return STILL
  const p = cyclePosition(cycle, time, seed)
  const whole = Math.floor(p)
  const a = offsetAt(whole, count, cycle.mode)
  const b = offsetAt(whole + 1, count, cycle.mode)
  return { a, b, mix: cycle.smooth ? p - whole : 0 }
}

/** Whole steps before a cycle repeats exactly (loop: its length; back-and-forth: there and back). */
export function cyclePeriod(cycle: Pick<ColorCycle, 'colors' | 'mode'>): number {
  const n = cycle.colors.length
  if (n < 2) return 1
  return cycle.mode === 'back-and-forth' ? 2 * (n - 1) : n
}

/** Index of the color pixel k (a position in the cycle) shows at offset `a`. */
export function shiftedIndex(k: number, a: number, count: number): number {
  return (((k - a) % count) + count) % count
}

// --- colors -------------------------------------------------------------------------

/** "#abc" / "#aabbcc" to [r, g, b] bytes. */
export function cycleRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, '')
  if (h.length === 3) h = [...h].map((c) => c + c).join('')
  const n = parseInt(h.slice(0, 6), 16)
  if (!Number.isFinite(n)) return [0, 0, 0]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** [r, g, b] bytes to "#rrggbb". */
export function cycleHex(r: number, g: number, b: number): string {
  const part = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

type CycleLists = readonly (readonly ColorCycle[] | undefined | null)[]

/**
 * The cycles that act together (a sheet's, then a sprite's own), as the
 * renderer takes them: switched-on cycles with at least two colors, at most
 * `MAX_CYCLES`, and only cycles whose colors still fit the shared table of
 * `MAX_CYCLE_TABLE` (one that does not fit is left out; later, smaller ones may).
 */
export function activeCycles(...lists: CycleLists): ColorCycle[] {
  const out: ColorCycle[] = []
  let colors = 0
  for (const list of lists) {
    for (const cycle of list ?? []) {
      if (!cycle.on || cycle.colors.length < 2) continue
      if (out.length >= MAX_CYCLES) return out
      if (colors + cycle.colors.length > MAX_CYCLE_TABLE) continue
      out.push(cycle)
      colors += cycle.colors.length
    }
  }
  return out
}

/**
 * What is wrong when switched-on cycles are left out because together they pass the limits
 * (`MAX_CYCLES` cycles, `MAX_CYCLE_TABLE` colors in all, the sheet's and the sprite's own
 * together), naming them; null when every one acts. `what` names the owner ("Sprite sheet ...").
 */
export function cycleLimitProblem(what: string, ...lists: CycleLists): string | null {
  const active = new Set(activeCycles(...lists))
  const left: string[] = []
  let on = 0
  let colors = 0
  for (const list of lists) {
    ;(list ?? []).forEach((cycle, i) => {
      if (!cycle.on || cycle.colors.length < 2) return
      on++
      colors += cycle.colors.length
      if (!active.has(cycle)) left.push(`"${cycleName(cycle, i)}" (${cycle.colors.length} colors)`)
    })
  }
  if (!left.length) return null
  return `${what}: ${on} color cycles with ${colors} colors in all are on, but at most ${MAX_CYCLES} cycles and ${MAX_CYCLE_TABLE} colors in all act on one sprite or tile map (its sheet's or tileset's and its own together), so ${left.join(', ')} ${left.length === 1 ? 'does' : 'do'} not cycle. Use fewer or shorter cycles, or switch some off ("on": false).`
}

/**
 * Recolors RGBA pixels in place as the cycles show them at `time` (the CPU
 * twin of the shader: previews, contact sheets, tests). Each pixel takes the
 * closest cycle color within its tolerance; alpha is kept.
 */
export function applyCyclesToRgba(data: Uint8ClampedArray | Uint8Array, cycles: readonly ColorCycle[], time: number): void {
  if (!cycles.length) return
  const table = cycles.map((cycle, index) => ({
    rgb: cycle.colors.map(cycleRgb),
    step: cycleStep(cycle, time, index),
    tolerance: cycle.tolerance ?? DEFAULT_CYCLE_TOLERANCE,
  }))
  const cache = new Map<number, number>()
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] === 0) continue
    const key = (data[p]! << 16) | (data[p + 1]! << 8) | data[p + 2]!
    let out = cache.get(key)
    if (out === undefined) {
      out = -1
      let best = Infinity
      let bestCycle = -1
      let bestK = 0
      const r = data[p]!
      const g = data[p + 1]!
      const b = data[p + 2]!
      table.forEach((t, c) => {
        t.rgb.forEach((rgb, k) => {
          const d = Math.max(Math.abs(rgb[0] - r), Math.abs(rgb[1] - g), Math.abs(rgb[2] - b))
          if (d <= t.tolerance && d < best) {
            best = d
            bestCycle = c
            bestK = k
          }
        })
      })
      if (bestCycle >= 0) {
        const t = table[bestCycle]!
        const n = t.rgb.length
        const ca = t.rgb[shiftedIndex(bestK, t.step.a, n)]!
        const cb = t.rgb[shiftedIndex(bestK, t.step.b, n)]!
        const m = t.step.mix
        out = (Math.round(ca[0] + (cb[0] - ca[0]) * m) << 16) | (Math.round(ca[1] + (cb[1] - ca[1]) * m) << 8) | Math.round(ca[2] + (cb[2] - ca[2]) * m)
      }
      cache.set(key, out)
    }
    if (out < 0) continue
    data[p] = (out >> 16) & 255
    data[p + 1] = (out >> 8) & 255
    data[p + 2] = out & 255
  }
}

/** Whether a color (bytes) is one of the cycles' colors, within each cycle's tolerance. */
export function cycleMatches(cycles: readonly ColorCycle[], r: number, g: number, b: number): boolean {
  for (const cycle of cycles) {
    const tolerance = cycle.tolerance ?? DEFAULT_CYCLE_TOLERANCE
    for (const hex of cycle.colors) {
      const c = cycleRgb(hex)
      if (Math.max(Math.abs(c[0] - r), Math.abs(c[1] - g), Math.abs(c[2] - b)) <= tolerance) return true
    }
  }
  return false
}

/**
 * Index-exact cycling for indexed art (Pixel Studio): which palette value
 * each value shows at `time`. `ramps` are lists of palette values in cycle
 * order; values in no cycling ramp map to themselves.
 */
export function cycleValueMap(ramps: readonly { values: readonly number[]; cycle: Pick<ColorCycle, 'speed' | 'mode' | 'unevenness' | 'on'> }[], time: number): Uint8Array {
  const map = new Uint8Array(256)
  const taken = new Uint8Array(256)
  for (let v = 0; v < 256; v++) map[v] = v
  ramps.forEach((ramp, index) => {
    const n = ramp.values.length
    if (n < 2 || !ramp.cycle.on) return
    const step = cycleStep({ ...ramp.cycle, colors: ramp.values as never, smooth: false }, time, index)
    ramp.values.forEach((v, k) => {
      if (v <= 0 || v >= 256 || taken[v]) return
      taken[v] = 1
      map[v] = ramp.values[shiftedIndex(k, step.a, n)]!
    })
  })
  return map
}

/** One line for people and the agent: "water: 4 colors, 8 steps/s, loop". */
export function describeCycle(cycle: ColorCycle, index: number): string {
  const parts = [`${cycle.colors.length} colors`, `${cycle.speed} steps/s`, cycle.mode]
  if (cycle.unevenness > 0) parts.push(`unevenness ${cycle.unevenness}`)
  if (cycle.smooth) parts.push('smooth')
  if (cycle.tolerance !== undefined && cycle.tolerance !== DEFAULT_CYCLE_TOLERANCE) parts.push(`match ±${cycle.tolerance}`)
  if (!cycle.on) parts.push('off')
  return `${cycleName(cycle, index)}: ${parts.join(', ')}`
}

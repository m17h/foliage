/**
 * The `splat` component: a Gaussian splat (a captured or generated place or
 * object made of soft coloured blobs) drawn at the object.
 *
 *   "splat": { "file": "assets/splats/room.spz" }
 *   "splat": { "file": "assets/splats/statue.ply", "fix": { "up": "-y", "scale": 0.5 }, "tint": "#ffeedd" }
 *
 * The file is kept exactly as it is on disk; everything that makes it sit
 * right in the scene is stored here:
 * - `fix` is the coordinate correction, applied before the object's own
 *   transform: which axis of the file points up (most trainers' PLY files are
 *   y-down, so "-y"), a turn around the up axis, a mirror, a scale to real
 *   size, and an offset that puts the splat's base centre at the object's
 *   origin (set on import, "Recentre" sets it again). `splatFixMatrix` gives
 *   the 4x4 matrix (file frame -> object local frame) every system uses:
 *   the renderer, collision, picking, placing.
 * - `followMood` (default on): the scene's mood light colour and brightness
 *   tint the splat so a night mood is night. Off for splats whose light is
 *   already the scene's own (made from the project's content). Fog, exposure,
 *   tone mapping and the grade apply either way, like for everything else.
 * - Look: `tint`, `brightness`, `saturation`, `opacity`.
 * - `detail` scales the splat budget the scene's Quality level gives it.
 * - Splat worlds fields: `collision` (default on: use the splat's collision
 *   file when it exists), `lightObjects` (default on: meshes inside its bounds
 *   take light from it), `surface` (footstep surface, default "stone").
 * - `edits`: the splat's non-destructive edits file (`*.edits.json`,
 *   `foliage.splat-edits`, see src/shared/splat/edit-ops.ts). Omitted: the
 *   file next to the splat with the same name, when it exists.
 */
import { z } from 'zod'

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

/** Axis of the file that points up. */
export const SPLAT_UP_AXES = ['y', '-y', 'z', '-z', 'x', '-x'] as const
export type SplatUpAxis = (typeof SPLAT_UP_AXES)[number]

export const SplatFixSchema = z.object({
  /** Which axis of the file points up ("-y" for most PLY files from trainers, "y" for SPZ). */
  up: z.enum(SPLAT_UP_AXES).default('y'),
  /** Turn around the up axis, in degrees, after `up`. */
  turn: z.number().default(0),
  /** Mirror left-right (some tools write left-handed files). */
  mirror: z.boolean().default(false),
  /** Uniform scale to real size (1 = the file's units are metres). */
  scale: z.number().positive().max(10000).default(1),
  /** Moves the corrected splat so its base centre sits at the object's origin (metres, after up/turn/scale). */
  offset: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
})
export type SplatFix = z.infer<typeof SplatFixSchema>

export const SplatComponentSchema = z.object({
  /** Project-relative path of the splat file (.ply, .spz, .splat, .ksplat). */
  file: z.string().min(1).max(500),
  /** The coordinate correction (see file header). */
  fix: SplatFixSchema.default({ up: 'y', turn: 0, mirror: false, scale: 1, offset: [0, 0, 0] }),
  /** The scene's mood light tints the splat (default on). */
  followMood: z.boolean().default(true),
  /** Colour multiplied in (white = as captured). */
  tint: HexColor.default('#ffffff'),
  /** 1 = as captured. */
  brightness: z.number().min(0).max(8).default(1),
  /** 1 = as captured, 0 = grey. */
  saturation: z.number().min(0).max(3).default(1),
  /** 1 = as captured, 0 = invisible. */
  opacity: z.number().min(0).max(1).default(1),
  /** Multiplies the share of the Quality level's splat budget this splat gets (0.1..4). */
  detail: z.number().min(0.1).max(4).default(1),
  /** The edits file; omitted = `<file name>.edits.json` next to the splat when it exists. */
  edits: z.string().min(1).max(500).optional(),
  /** Splat worlds: use the splat's collision file when it exists (default true). */
  collision: z.boolean().optional(),
  /** Splat worlds: meshes inside the splat's bounds are lit by it (default true). */
  lightObjects: z.boolean().optional(),
  /** Splat worlds: footstep surface (default "stone"). */
  surface: z.string().min(1).max(40).optional(),
})
export type SplatComponent = z.infer<typeof SplatComponentSchema>
export type SplatComponentInput = z.input<typeof SplatComponentSchema>

export const DEFAULT_SPLAT_FIX: SplatFix = { up: 'y', turn: 0, mirror: false, scale: 1, offset: [0, 0, 0] }

/** The component with every default filled in (accepts a partial or untrusted value). */
export function normalizeSplat(value: unknown): SplatComponent | null {
  const r = SplatComponentSchema.safeParse(value)
  return r.success ? r.data : null
}

/** Rotation (column-major 3x3 as 4x4) that turns the file's `up` axis into +Y, keeping a right-handed frame. */
function upRotation(up: SplatUpAxis): number[] {
  // Columns are where file x, y, z end up.
  switch (up) {
    case 'y':
      return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    case '-y': // 180 degrees around X: y -> -y, z -> -z
      return [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]
    case 'z': // -90 degrees around X: z -> y, y -> -z
      return [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]
    case '-z': // +90 degrees around X: -z -> y, y -> z
      return [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]
    case 'x': // +90 degrees around Z: x -> y, y -> -x
      return [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    case '-x': // -90 degrees around Z: -x -> y, y -> x
      return [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  }
}

/** a * b for column-major 4x4. */
export function mat4Multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!
      out[c * 4 + r] = s
    }
  }
  return out
}

/** Applies a column-major 4x4 to a point. */
export function mat4Apply(m: ArrayLike<number>, p: readonly [number, number, number]): [number, number, number] {
  const [x, y, z] = p
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ]
}

/** The rotation/mirror/scale part of the fix, without the offset. */
export function splatFixLinear(fix: Partial<SplatFix> | undefined): number[] {
  const f = { ...DEFAULT_SPLAT_FIX, ...(fix ?? {}) }
  const mirror = f.mirror ? [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] : null
  const a = (f.turn * Math.PI) / 180
  const c = Math.cos(a), s = Math.sin(a)
  const turn = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]
  const k = f.scale
  const scale = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1]
  let m = upRotation(f.up)
  if (mirror) m = mat4Multiply(m, mirror)
  m = mat4Multiply(turn, m)
  m = mat4Multiply(scale, m)
  return m
}

/**
 * File frame -> object local frame, column-major 4x4 (three.js
 * `Matrix4.fromArray` order): mirror, then up-axis rotation, then turn, then
 * scale, then offset. World = object world matrix * this.
 */
export function splatFixMatrix(component: { fix?: Partial<SplatFix> } | Partial<SplatFix> | undefined): number[] {
  const fix = component && 'fix' in component ? component.fix : (component as Partial<SplatFix> | undefined)
  const m = splatFixLinear(fix)
  const off = fix?.offset ?? [0, 0, 0]
  m[12] = off[0]
  m[13] = off[1]
  m[14] = off[2]
  return m
}

/**
 * The `offset` that puts the base centre of a box given in the FILE frame at
 * the object origin once up/turn/mirror/scale apply (for import and "Recentre").
 */
export function baseCentreOffset(
  fix: Partial<SplatFix> | undefined,
  bounds: { min: readonly [number, number, number]; max: readonly [number, number, number] },
): [number, number, number] {
  const m = splatFixLinear(fix)
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
  for (let i = 0; i < 8; i++) {
    const p = mat4Apply(m, [i & 1 ? bounds.max[0] : bounds.min[0], i & 2 ? bounds.max[1] : bounds.min[1], i & 4 ? bounds.max[2] : bounds.min[2]])
    x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0])
    y0 = Math.min(y0, p[1])
    z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2])
  }
  const r = (v: number) => Math.round(v * 1000) / 1000
  return [r(-(x0 + x1) / 2), r(-y0), r(-(z0 + z1) / 2)]
}

/**
 * The fix with a new `turn` and/or `scale`, its offset moved so the splat
 * keeps standing where it stood: it turns about the object's origin (its
 * base centre after import) and grows from it. Turn and scale act after the
 * up axis and mirror, so the offset just turns and scales with them. The
 * inspector, Turn 90° and sliders all change them through this.
 */
export function withTurnOrScale(fix: SplatFix, change: { turn?: number; scale?: number }): SplatFix {
  const turn = change.turn ?? fix.turn
  const scale = change.scale ?? fix.scale
  if (!(scale > 0) || !Number.isFinite(turn) || !(fix.scale > 0)) return fix
  const k = scale / fix.scale
  const d = ((turn - fix.turn) * Math.PI) / 180
  const c = Math.cos(d), s = Math.sin(d)
  const [x, y, z] = fix.offset
  const r = (v: number) => Math.round(v * 1e5) / 1e5 + 0
  return { ...fix, turn, scale, offset: [r(k * (c * x + s * z)), r(k * y), r(k * (c * z - s * x))] }
}

/** Default up axis for a file, from what the reader says about it. */
export function upFromHint(hint: 'y' | '-y' | 'z' | 'unknown' | undefined): SplatUpAxis {
  return hint === '-y' ? '-y' : hint === 'z' ? 'z' : 'y'
}

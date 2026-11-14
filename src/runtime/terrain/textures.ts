/**
 * Built-in ground materials, made procedurally (no files), so painting
 * works in an empty project: grass, meadow, forest floor, dirt, mud, sand,
 * gravel, rock, cliff, snow. Each is a seamless tile: sRGB color in RGB and
 * a height in A (used to blend layers by height, so rock pokes through grass
 * at its cracks, and for bump detail).
 *
 * They are drawn with the same generators as the engine's built-in
 * materials (render/surfaces/surface-textures.ts: blades of grass, leaves,
 * clods, ripples, fractured rock...) over the ground's own tile size (the
 * default tiling, in meters), so a rock on a rocky slope and the slope are
 * one family. Cliffs get their own strata, joints and ledges; meadows add
 * flowers and clover; forest floors moss and damp patches. Every material is
 * brought to a chosen mean color (value structure between layers is set
 * here, not by chance) keeping its own detail.
 *
 * Generating one takes 20-250 ms: the terrain view shows a flat stand-in
 * (`groundPlaceholderPixels`) and gets them through ground-cache.ts (kept
 * in IndexedDB, made in the editor's worker).
 */
import type { BuiltinGroundMaterial } from '@shared/terrain/format'
import type { BuiltinMaterial } from '@shared/material'
import { fbmTile, rng } from '../render/world/noise'
import { cellsTile, stretch, stroke, surfaceField, type Field } from '../render/surfaces/surface-textures'

export const GROUND_TEXTURE_SIZE = 512
/** Bumped whenever the generators change what they draw (kept copies in IndexedDB are made again). */
export const GROUND_TEXTURE_VERSION = 4

/** Surface response of a material: roughness and how strongly its height shows as bumps. */
export const GROUND_SURFACE: Record<BuiltinGroundMaterial, { roughness: number; bump: number }> = {
  grass: { roughness: 0.95, bump: 0.7 },
  meadow: { roughness: 0.95, bump: 0.6 },
  'forest-floor': { roughness: 0.92, bump: 0.9 },
  dirt: { roughness: 0.93, bump: 1.0 },
  mud: { roughness: 0.66, bump: 0.6 },
  sand: { roughness: 0.92, bump: 0.35 },
  gravel: { roughness: 0.88, bump: 1.3 },
  rock: { roughness: 0.84, bump: 1.7 },
  cliff: { roughness: 0.86, bump: 2.0 },
  snow: { roughness: 0.62, bump: 0.45 },
}

/** Meters one texture covers (the layer's default tiling): sizes of blades, stones and leaves are real at it. */
export const GROUND_TILE_METERS: Record<BuiltinGroundMaterial, number> = {
  grass: 5,
  meadow: 6,
  'forest-floor': 4,
  dirt: 4,
  mud: 4,
  sand: 4,
  gravel: 5,
  rock: 8,
  cliff: 12,
  snow: 6,
}

type RGB = [number, number, number]

/** Mean linear color of each material: lawn green, warm earth, pale sand, gray-brown rock... */
const MEAN: Record<BuiltinGroundMaterial, RGB> = {
  grass: [0.15, 0.235, 0.07],
  meadow: [0.215, 0.27, 0.095],
  // Olive-brown litter (warm reds read maroon in blue shade).
  'forest-floor': [0.15, 0.122, 0.068],
  dirt: [0.235, 0.165, 0.1],
  mud: [0.13, 0.1, 0.074],
  sand: [0.5, 0.415, 0.29],
  gravel: [0.27, 0.255, 0.23],
  // The same as the engine's built-in rock (#878178): rocks scattered on a slope match it.
  rock: [0.242, 0.216, 0.188],
  cliff: [0.235, 0.21, 0.185],
  snow: [0.8, 0.84, 0.9],
}

/** How much a material's own detail is kept around its mean (1 as generated). */
const CONTRAST: Record<BuiltinGroundMaterial, number> = {
  grass: 1.25,
  meadow: 1.15,
  'forest-floor': 1.1,
  dirt: 1.4,
  mud: 1.2,
  sand: 1.2,
  gravel: 1.15,
  rock: 1.2,
  cliff: 1.2,
  snow: 1.2,
}

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const fract = (v: number) => v - Math.floor(v)
const wrap = (v: number, S: number) => ((v % S) + S) % S

/** A built-in's generator over a tile of `meters` (smaller than the ground tile: its details drawn bigger). */
function base(name: BuiltinMaterial, S: number, meters: number): Field {
  return surfaceField(name, S, [meters, meters])
}

/** Round spots (flowers, clover leaves) laid on top. */
function dot(f: Field, S: number, cx: number, cy: number, r: number, col: RGB, level: number): void {
  const m = Math.ceil(r + 1)
  for (let dy = -m; dy <= m; dy++) {
    for (let dx = -m; dx <= m; dx++) {
      const d = Math.hypot(dx + 0.5 - fract(cx), dy + 0.5 - fract(cy))
      const cov = clamp(r - d + 0.5)
      if (cov <= 0) continue
      const i = wrap(Math.floor(cy) + dy, S) * S + wrap(Math.floor(cx) + dx, S)
      const shade = 1 - (d / Math.max(r, 0.5)) * 0.25
      f.r[i] = mix(f.r[i]!, col[0] * shade, cov)
      f.g[i] = mix(f.g[i]!, col[1] * shade, cov)
      f.b[i] = mix(f.b[i]!, col[2] * shade, cov)
      f.height[i] = mix(f.height[i]!, level, cov)
    }
  }
}

function grass(S: number, meters: number, meadow: boolean): Field {
  // Blades over soil at about 1.4x real size (they read from standing height), then lusher and drier patches.
  const f = base('grass', S, meters / 1.4)
  const lush = stretch(fbmTile(S, { cells: 3, octaves: 4, seed: meadow ? 611 : 601 }))
  const clumps = stretch(fbmTile(S, { cells: 12, octaves: 3, seed: meadow ? 612 : 602 }))
  for (let i = 0; i < S * S; i++) {
    // Lush: deeper, bluer green; dry: yellower. Clumps: light tops and darker gaps between.
    const l = lush[i]!
    const k = 0.84 + clumps[i]! * 0.3
    f.r[i] = f.r[i]! * k * mix(1.18, 0.86, l)
    f.g[i] = f.g[i]! * k * mix(1.04, 1.0, l)
    f.b[i] = f.b[i]! * k * mix(0.8, 1.12, l)
    f.height[i] = f.height[i]! + clumps[i]! * 0.2
  }
  const next = rng(meadow ? 621 : 631)
  const pxm = S / meters
  if (meadow) {
    // Clover, then small flowers in loose drifts (white, yellow, a little violet).
    const drift = stretch(fbmTile(S, { cells: 4, octaves: 3, seed: 641 }))
    for (let k = 0; k < Math.round(70 * meters * meters); k++) {
      const x = next() * S
      const y = next() * S
      const c: RGB = [0.11 + next() * 0.04, 0.22 + next() * 0.06, 0.06]
      for (let leaf = 0; leaf < 3; leaf++) {
        const a = (leaf / 3) * Math.PI * 2 + next()
        dot(f, S, x + Math.cos(a) * 0.012 * pxm, y + Math.sin(a) * 0.012 * pxm, 0.011 * pxm, c, 0.75)
      }
    }
    const colors: RGB[] = [[0.85, 0.84, 0.78], [0.86, 0.68, 0.12], [0.85, 0.84, 0.78], [0.42, 0.26, 0.6], [0.86, 0.7, 0.16]]
    for (let k = 0; k < Math.round(60 * meters * meters); k++) {
      const x = next() * S
      const y = next() * S
      if (drift[wrap(Math.floor(y), S) * S + wrap(Math.floor(x), S)]! < 0.45 + next() * 0.3) continue
      const c = colors[Math.floor(next() * colors.length)]!
      const r = (0.006 + next() * 0.006) * pxm
      dot(f, S, x, y, Math.max(0.7, r), c, 0.98)
      dot(f, S, x, y, Math.max(0.4, r * 0.35), [0.8, 0.62, 0.15], 1)
    }
  } else {
    // A few brown dead blades and bare spots of soil.
    for (let k = 0; k < Math.round(40 * meters * meters); k++) {
      stroke(f, S, next() * S, next() * S, next() * Math.PI * 2, (0.04 + next() * 0.05) * pxm, Math.max(1, 0.004 * pxm), [0.3, 0.24, 0.12], 0.9, { rise: 0.1, dark: 0.3 })
    }
  }
  return f
}

function forestFloor(S: number, meters: number): Field {
  const f = base('leaves', S, meters / 1.3)
  const moss = stretch(fbmTile(S, { cells: 5, octaves: 5, seed: 651 }))
  const damp = stretch(fbmTile(S, { cells: 3, octaves: 4, seed: 652 }))
  const fuzz = fbmTile(S, { cells: 160, octaves: 2, seed: 653 })
  for (let i = 0; i < S * S; i++) {
    // Moss in the hollows, darker damp patches, the litter drier on top.
    const m = smooth(0.62, 0.8, moss[i]!) * smooth(0.75, 0.3, f.height[i]!)
    const c: RGB = [0.07 + fuzz[i]! * 0.04, 0.12 + fuzz[i]! * 0.06, 0.035]
    f.r[i] = mix(f.r[i]!, c[0], m * 0.85)
    f.g[i] = mix(f.g[i]!, c[1], m * 0.85)
    f.b[i] = mix(f.b[i]!, c[2], m * 0.85)
    const d = 1 - smooth(0.55, 0.9, damp[i]!) * 0.3
    f.r[i] = f.r[i]! * d
    f.g[i] = f.g[i]! * d
    f.b[i] = f.b[i]! * d
    f.height[i] = f.height[i]! + m * 0.15
    // Fewer red leaves: pull reds toward brown-olive.
    const avg = (f.r[i]! + f.g[i]!) * 0.5
    f.r[i] = mix(f.r[i]!, avg, 0.35)
    f.g[i] = f.g[i]! * 1.04
  }
  return f
}

/** Cliff rock: sediment strata of uneven thickness (horizontal: the texture's V is up on steep ground), vertical joints, ledges, lichen. */
function cliff(S: number): Field {
  const f = base('rock', S, 6)
  const warp = fbmTile(S, { cells: 4, octaves: 4, seed: 661 })
  const fine = fbmTile(S, { cells: 90, octaves: 3, seed: 662 })
  const lichen = stretch(fbmTile(S, { cells: 6, octaves: 4, seed: 663 }))
  const joints = cellsTile(S, 7, 664, 1)
  const next = rng(665)
  // Bands: random thicknesses summing to the tile.
  const edges: number[] = [0]
  while (edges[edges.length - 1]! < 1) edges.push(edges[edges.length - 1]! + 0.035 + next() * 0.11)
  const scale = 1 / edges[edges.length - 1]!
  const bands = edges.map((e) => e * scale)
  const tones = bands.map(() => 0.86 + next() * 0.28)
  const hues = bands.map(() => next())
  const hard = bands.map(() => next())
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x
      // Bands bend a little; a band's own position 0 (top) .. 1 (bottom) makes a ledge at its top.
      const v = fract(y / S + (warp[i]! - 0.5) * 0.06)
      let b = 0
      while (b < bands.length - 2 && v >= bands[b + 1]!) b++
      const t = (v - bands[b]!) / (bands[b + 1]! - bands[b]!)
      const ledge = smooth(0.0, 0.12, t) * (1 - smooth(0.7, 1.0, t) * (0.6 - hard[b]! * 0.4))
      const seam = smooth(0.06, 0.0, Math.min(t, 1 - t) * (bands[b + 1]! - bands[b]!) * 8)
      // Joints: a network of cracks, only in harder bands.
      const jx = Math.abs(joints.f2[i]! - joints.f1[i]! + (fine[i]! - 0.5) * 0.05)
      const joint = smooth(0.03, 0.0, jx) * smooth(0.45, 0.75, hard[b]!) * smooth(0.45, 0.65, lichen[(i + S * (S >> 1)) % (S * S)]!)
      const h = f.height[i]! * 0.45 + ledge * 0.45 + fine[i]! * 0.1 - seam * 0.3 - joint * 0.35
      f.height[i] = h
      const tone = tones[b]! * (0.86 + ledge * 0.18) * (1 - seam * 0.22) * (1 - joint * 0.32) * (0.9 + fine[i]! * 0.2)
      const warm = hues[b]! * 0.12
      f.r[i] = f.r[i]! * tone * (1 + warm)
      f.g[i] = f.g[i]! * tone * (1 + warm * 0.5)
      f.b[i] = f.b[i]! * tone * (1 - warm * 0.4)
      // Lichen on the ledges' tops: pale gray-green and a little ochre.
      const l = smooth(0.66, 0.82, lichen[i]!) * smooth(0.4, 0.8, ledge)
      f.r[i] = mix(f.r[i]!, fine[i]! > 0.55 ? 0.42 : 0.3, l * 0.5)
      f.g[i] = mix(f.g[i]!, fine[i]! > 0.55 ? 0.38 : 0.33, l * 0.5)
      f.b[i] = mix(f.b[i]!, fine[i]! > 0.55 ? 0.18 : 0.24, l * 0.5)
    }
  }
  return f
}

/** Earth (dirt, mud): mottled at the meter scale, damp darker hollows, pebbles 2-6 cm. */
/** Mud drying out: on its higher, drier parts the crust cracks into plates; the hollows stay wet and smooth. */
function mudCracks(f: Field, S: number, meters: number): Field {
  const plates = cellsTile(S, Math.round(meters * 4), 761, 0.9)
  const small = cellsTile(S, Math.round(meters * 9), 762, 1)
  const wobble = fbmTile(S, { cells: 30, octaves: 2, seed: 763 })
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < S * S; i++) {
    lo = Math.min(lo, f.height[i]!)
    hi = Math.max(hi, f.height[i]!)
  }
  for (let i = 0; i < S * S; i++) {
    const h = (f.height[i]! - lo) / Math.max(1e-4, hi - lo)
    const dry = smooth(0.22, 0.45, h)
    const w = (wobble[i]! - 0.5) * 0.06
    const crack = Math.max(smooth(0.09, 0.0, plates.f2[i]! - plates.f1[i]! + w), smooth(0.06, 0.0, small.f2[i]! - small.f1[i]! + w) * 0.55) * dry
    // Plates: lighter, dusty, a little curled up at their edges.
    const plate = dry * (1 - crack)
    const k = (1 + plate * 0.18 + smooth(0.12, 0.02, plates.f2[i]! - plates.f1[i]!) * dry * 0.08) * (1 - crack * 0.7)
    f.r[i] = f.r[i]! * k * (1 + plate * 0.04)
    f.g[i] = f.g[i]! * k
    f.b[i] = f.b[i]! * k * (1 - plate * 0.04)
    f.height[i] = f.height[i]! - crack * 0.35 * (hi - lo)
    f.rough[i] = mix(f.rough[i]!, 1.15, plate)
  }
  return f
}

function earth(f: Field, S: number, meters: number, seed: number): Field {
  const mottle = stretch(fbmTile(S, { cells: 4, octaves: 5, seed }))
  const hollows = stretch(fbmTile(S, { cells: 9, octaves: 4, seed: seed + 1 }))
  for (let i = 0; i < S * S; i++) {
    const k = (0.82 + mottle[i]! * 0.34) * (1 - smooth(0.6, 0.95, 1 - hollows[i]!) * 0.16)
    f.r[i] = f.r[i]! * k * (1 + (mottle[i]! - 0.5) * 0.08)
    f.g[i] = f.g[i]! * k
    f.b[i] = f.b[i]! * k * (1 - (mottle[i]! - 0.5) * 0.08)
    f.height[i] = f.height[i]! * 0.7 + hollows[i]! * 0.3
  }
  const next = rng(seed + 2)
  const pxm = S / meters
  const avg = [0, 0, 0]
  for (let i = 0; i < S * S; i++) { avg[0] = avg[0]! + f.r[i]!; avg[1] = avg[1]! + f.g[i]!; avg[2] = avg[2]! + f.b[i]! }
  for (let k = 0; k < Math.round(12 * meters * meters); k++) {
    const r = (0.006 + next() * next() * 0.02) * pxm
    const g = (0.9 + next() * 0.6) / (S * S)
    dot(f, S, next() * S, next() * S, r, [avg[0]! * g, avg[1]! * g, avg[2]! * g * 0.97], 0.9 + next() * 0.1)
  }
  return f
}

/** Sand: ripples a little stronger, darker damp streaks, a few shells and pebbles. */
function sand(S: number, meters: number): Field {
  const f = base('sand', S, meters)
  const damp = stretch(fbmTile(S, { cells: 3, octaves: 5, seed: 721 }))
  for (let i = 0; i < S * S; i++) {
    const k = 1 - smooth(0.55, 0.95, damp[i]!) * 0.12
    f.r[i] = f.r[i]! * k
    f.g[i] = f.g[i]! * k * 0.99
    f.b[i] = f.b[i]! * k * 0.97
  }
  const next = rng(722)
  const pxm = S / meters
  for (let k = 0; k < Math.round(5 * meters * meters); k++) {
    const pale = next() < 0.6
    dot(f, S, next() * S, next() * S, (0.004 + next() * 0.007) * pxm, pale ? [0.72, 0.68, 0.6] : [0.42, 0.36, 0.3], 0.9)
  }
  return f
}

/** Loose gravel and scree: stones 3-12 cm of mixed tones, lit tops, darker grit and gaps between (not paving). */
function gravel(S: number, meters: number): Field {
  const f = base('dirt', S, meters / 2)
  const pxm = S / meters
  const big = cellsTile(S, Math.round(meters * 6), 731, 1)
  const small = cellsTile(S, Math.round(meters * 15), 732, 1)
  const fine = fbmTile(S, { cells: 120, octaves: 2, seed: 733 })
  for (let i = 0; i < S * S; i++) {
    f.r[i] = f.r[i]! * 0.75
    f.g[i] = f.g[i]! * 0.75
    f.b[i] = f.b[i]! * 0.78
    f.height[i] = f.height[i]! * 0.2
    for (const [cells, keep, lift] of [[small, 0.35, 0.55], [big, 0.45, 1]] as const) {
      if (cells.id[i]! < keep) continue
      const r = 0.48 + cells.id[i]! * 0.16
      const dome = smooth(r, r * 0.35, cells.f1[i]! + (fine[i]! - 0.5) * 0.08)
      if (dome <= 0) continue
      const tone = 0.2 + fract(cells.id[i]! * 13.7) * 0.2
      const warm = fract(cells.id[i]! * 7.1) < 0.35 ? 1.1 : 1.02
      const lit = 0.75 + dome * 0.35 + (fine[i]! - 0.5) * 0.15
      const cov = smooth(0, 0.25, dome)
      f.r[i] = mix(f.r[i]!, tone * warm * lit, cov)
      f.g[i] = mix(f.g[i]!, tone * lit, cov)
      f.b[i] = mix(f.b[i]!, tone * (2 - warm) * 0.9 * lit, cov)
      f.height[i] = Math.max(f.height[i]!, dome * lift)
    }
  }
  void pxm
  return f
}

/** Ground rock: weathered, ridged rock at several scales, crevices darker, scattered cracks, lichen (no paving plates). */
function rock(S: number): Field {
  const n = S * S
  const f: Field = { r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n), height: new Float32Array(n), rough: new Float32Array(n).fill(1), bump: 3.6 }
  const broad = stretch(fbmTile(S, { cells: 3, octaves: 6, seed: 746, gain: 0.55 }))
  const ridgeN = stretch(fbmTile(S, { cells: 7, octaves: 6, seed: 747, gain: 0.55 }))
  const cracks = cellsTile(S, 14, 741, 1)
  const keep = stretch(fbmTile(S, { cells: 5, octaves: 3, seed: 742 }))
  const mottle = stretch(fbmTile(S, { cells: 10, octaves: 5, seed: 743 }))
  const lichen = stretch(fbmTile(S, { cells: 14, octaves: 3, seed: 744 }))
  const fine = fbmTile(S, { cells: 140, octaves: 2, seed: 745 })
  for (let i = 0; i < n; i++) {
    const ridge = 1 - Math.abs(ridgeN[i]! * 2 - 1)
    const crack = smooth(0.03, 0.0, Math.abs(cracks.f2[i]! - cracks.f1[i]! + (fine[i]! - 0.5) * 0.05)) * smooth(0.45, 0.7, keep[i]!)
    const h = broad[i]! * 0.35 + ridge * 0.4 + mottle[i]! * 0.15 + fine[i]! * 0.1 - crack * 0.35
    f.height[i] = h
    const k = (0.62 + h * 0.6) * (1 - crack * 0.45) * (0.93 + fine[i]! * 0.14)
    const warm = (mottle[i]! - 0.5) * 0.12
    f.r[i] = 0.242 * k * (1 + warm)
    f.g[i] = 0.216 * k
    f.b[i] = 0.188 * k * (1 - warm)
    const l = smooth(0.72, 0.84, lichen[i]!) * smooth(0.45, 0.7, h)
    f.r[i] = mix(f.r[i]!, 0.36, l * 0.45)
    f.g[i] = mix(f.g[i]!, 0.35, l * 0.45)
    f.b[i] = mix(f.b[i]!, 0.2, l * 0.45)
  }
  return f
}

/** Snow: drifts and wind crust, hollows a little blue, brighter crests. */
function snow(S: number, meters: number): Field {
  const f = base('snow', S, meters)
  const crest = stretch(fbmTile(S, { cells: 6, octaves: 4, seed: 751 }))
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < S * S; i++) {
    lo = Math.min(lo, f.height[i]!)
    hi = Math.max(hi, f.height[i]!)
  }
  for (let i = 0; i < S * S; i++) {
    const h = (f.height[i]! - lo) / Math.max(1e-4, hi - lo)
    const k = 0.9 + h * 0.12 + crest[i]! * 0.04
    const blue = smooth(0.45, 0.1, h)
    f.r[i] = f.r[i]! * k * (1 - blue * 0.035)
    f.g[i] = f.g[i]! * k * (1 - blue * 0.015)
    f.b[i] = f.b[i]! * k
  }
  return f
}

function generate(material: BuiltinGroundMaterial, S: number): Field {
  const m = GROUND_TILE_METERS[material]
  switch (material) {
    case 'grass': return grass(S, m, false)
    case 'meadow': return grass(S, m, true)
    case 'forest-floor': return forestFloor(S, m)
    // Clods, stones and twigs about 1.3x real size: they read from standing height.
    case 'dirt': return earth(base('dirt', S, m / 1.3), S, m, 701)
    case 'mud': return mudCracks(earth(base('mud', S, m / 1.2), S, m, 711), S, m)
    case 'sand': return sand(S, m)
    case 'gravel': return gravel(S, m)
    case 'rock': return rock(S)
    case 'cliff': return cliff(S)
    case 'snow': return snow(S, m)
  }
}

const cache = new Map<string, Uint8Array>()

/** Puts pixels made elsewhere (a worker, the page's storage) into the cache. */
export function rememberGroundPixels(material: BuiltinGroundMaterial, size: number, pixels: Uint8Array): void {
  cache.set(`${material}:${size}`, pixels)
}

/** True when a material's pixels are made already (asking for them costs nothing). */
export function groundMaterialReady(material: BuiltinGroundMaterial, size = GROUND_TEXTURE_SIZE): boolean {
  return cache.has(`${material}:${size}`)
}

/** RGBA bytes (RGB sRGB color, A height) of a built-in material, `size` x `size`, cached. */
export function groundMaterialPixels(material: BuiltinGroundMaterial, size = GROUND_TEXTURE_SIZE): Uint8Array {
  const key = `${material}:${size}`
  const hit = cache.get(key)
  if (hit) return hit
  const f = generate(material, size)
  const n = size * size
  // Bring the mean to the material's color; contrast around it as chosen.
  let sr = 0
  let sg = 0
  let sb = 0
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < n; i++) {
    sr += f.r[i]!
    sg += f.g[i]!
    sb += f.b[i]!
    lo = Math.min(lo, f.height[i]!)
    hi = Math.max(hi, f.height[i]!)
  }
  const target = MEAN[material]
  const mean: RGB = [sr / n, sg / n, sb / n]
  const k = CONTRAST[material]
  const span = Math.max(1e-5, hi - lo)
  const out = new Uint8Array(n * 4)
  const enc = (v: number) => Math.round(Math.pow(clamp(v), 1 / 2.2) * 255)
  for (let i = 0; i < n; i++) {
    const c = [f.r[i]!, f.g[i]!, f.b[i]!]
    for (let ch = 0; ch < 3; ch++) {
      const rel = c[ch]! / Math.max(1e-4, mean[ch]!)
      out[i * 4 + ch] = enc(target[ch]! * Math.max(0, 1 + (rel - 1) * k))
    }
    out[i * 4 + 3] = Math.round(((f.height[i]! - lo) / span) * 255)
  }
  cache.set(key, out)
  return out
}

/** A flat stand-in (the material's mean color, mid height) shown while its pixels are made. */
export function groundPlaceholderPixels(material: BuiltinGroundMaterial, size = GROUND_TEXTURE_SIZE): Uint8Array {
  const out = new Uint8Array(size * size * 4)
  const c = MEAN[material].map((v) => Math.round(Math.pow(clamp(v), 1 / 2.2) * 255))
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = c[0]!
    out[i * 4 + 1] = c[1]!
    out[i * 4 + 2] = c[2]!
    out[i * 4 + 3] = 128
  }
  return out
}

/** Average color (sRGB hex) of a built-in material, for maps and swatches (no pixels needed). */
export function groundMaterialColor(material: BuiltinGroundMaterial): string {
  const hex = (v: number) => Math.round(Math.pow(clamp(v), 1 / 2.2) * 255).toString(16).padStart(2, '0')
  const [r, g, b] = MEAN[material]
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

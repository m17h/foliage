/**
 * Colors of a bake: the model's own colors grouped into a few "color
 * classes" (one per flat material or vertex color, textures clustered), each
 * with a ramp of tones (hue-shifted: shadows cool, highlights warm). Light
 * only ever chooses a STEP along a class's ramp; the lit render is never
 * snapped to the nearest palette color, so hues cannot drift and frame to
 * frame changes are whole ramp steps.
 *
 * Ramp layout per class, darkest first:
 *   [line, shadow bands..., base (fully lit), highlight]
 * so with B light bands a ramp has B + 2 tones, band b (0 darkest) uses
 * step 1 + b, the outline uses step 0 and highlights step B + 1.
 */
import { colorDistance, makeRamp, oklabToRgb as oklab, parseHex, rgbToOklab, rgbToOklch, toHex, type Rgba } from '../pixel/color'

export interface ColorClass {
  /** 1-based id used in class maps (0 = empty). */
  id: number
  /** The model's color this class stands for ("#2fa7a0"). */
  key: string
  base: Rgba
  /** Share of covered samples (0..1) in the analysis renders. */
  weight: number
  /** Material it mostly came from. */
  material: string
  emissive: boolean
}

/** Histogram entry: an exact albedo color and how often (and in which material) it was seen. */
export interface ColorSample {
  rgb: number
  weight: number
  material: string
}

export const packRgb = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b
const unpackRgb = (v: number): Rgba => [(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]

/**
 * Collects albedo colors of covered samples (`albedo` RGBA, `ids` RGBA with
 * the material id in R) into a histogram. Colors are kept exact (vertex
 * colors and flat materials are few); a later clustering merges textures.
 */
export function addToHistogram(hist: Map<number, ColorSample>, albedo: Uint8Array, ids: Uint8Array | null, materials: readonly string[], step = 1): void {
  for (let i = 0; i < albedo.length; i += 4 * step) {
    if (albedo[i + 3]! < 128) continue
    const key = packRgb(albedo[i]!, albedo[i + 1]!, albedo[i + 2]!)
    const entry = hist.get(key)
    const material = ids ? (materials[ids[i]! - 1] ?? '') : ''
    if (entry) entry.weight++
    else hist.set(key, { rgb: key, weight: 1, material })
  }
}

export interface ClusterOptions {
  /** Most classes to keep (detail): low 6, medium 10, high 16. */
  maxClasses: number
  /** Colors closer than this (OKLab distance) are one class. Default 0.045. */
  merge?: number
  /** Classes covering less than this share are merged into their nearest unless very distinct (eyes, gems). Default 0.002. */
  minWeight?: number
  /** Exact colors (packed RGB) whose classes are never merged away (the metal of a blade drawn as a line). */
  protect?: readonly number[]
}

/**
 * Groups exact colors into classes: greedy by weight (each color joins the
 * nearest class within `merge`, else starts one), then the closest pair is
 * merged until at most `maxClasses` remain. A small but very different
 * color (eyes, a gem) survives; a small, similar one (texture noise, an
 * anti-aliased seam) does not. The class keeps its heaviest exact color as
 * its base, so the user's chosen color is used as-is.
 */
export function clusterColors(samples: Iterable<ColorSample>, options: ClusterOptions): ColorClass[] {
  const list = [...samples].sort((a, b) => b.weight - a.weight || a.rgb - b.rgb)
  const total = list.reduce((n, s) => n + s.weight, 0) || 1
  const merge = options.merge ?? 0.045
  const minWeight = options.minWeight ?? 0.002
  type Group = { base: Rgba; lab: [number, number, number]; weight: number; material: string; materials: Map<string, number> }
  const groups: Group[] = []
  for (const s of list) {
    const c = unpackRgb(s.rgb)
    const lab = rgbToOklab(c[0], c[1], c[2])
    let best: Group | null = null
    let bestD = merge
    for (const g of groups) {
      const d = Math.hypot(g.lab[0] - lab[0], g.lab[1] - lab[1], g.lab[2] - lab[2])
      if (d < bestD) {
        bestD = d
        best = g
      }
    }
    if (best) {
      best.weight += s.weight
      best.materials.set(s.material, (best.materials.get(s.material) ?? 0) + s.weight)
    } else groups.push({ base: c, lab, weight: s.weight, material: s.material, materials: new Map([[s.material, s.weight]]) })
  }
  const distance = (a: Group, b: Group) => Math.hypot(a.lab[0] - b.lab[0], a.lab[1] - b.lab[1], a.lab[2] - b.lab[2])
  const absorb = (into: Group, from: Group) => {
    into.weight += from.weight
    for (const [m, w] of from.materials) into.materials.set(m, (into.materials.get(m) ?? 0) + w)
    groups.splice(groups.indexOf(from), 1)
  }
  // Tiny groups that look like their neighbour are noise.
  for (const g of [...groups].sort((a, b) => a.weight - b.weight)) {
    if (g.weight / total >= minWeight || groups.length <= 1) continue
    const others = groups.filter((o) => o !== g)
    const nearest = others.reduce((a, b) => (distance(g, a) <= distance(g, b) ? a : b))
    if (distance(g, nearest) < merge * 3) absorb(nearest, g)
  }
  // At most maxClasses: merge the closest pair (the lighter one into the heavier), weighting distance by size.
  // Small but very distinct groups (eyes, a gem) are never merged away: they are what makes a face read.
  const protectedLabs = (options.protect ?? []).map((v) => { const c = unpackRgb(v); return rgbToOklab(c[0], c[1], c[2]) })
  const isProtected = (g: Group) => protectedLabs.some((l) => Math.hypot(l[0] - g.lab[0], l[1] - g.lab[1], l[2] - g.lab[2]) < merge)
  const distinct = (g: Group) => isProtected(g) || (g.weight / total < 0.015 && groups.every((o) => o === g || o.weight <= g.weight || distance(o, g) > 0.2))
  while (groups.length > Math.max(1, options.maxClasses)) {
    let pair: [Group, Group] | null = null
    let best = Infinity
    for (let a = 0; a < groups.length; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        const ga = groups[a]!
        const gb = groups[b]!
        if ((distinct(ga) || distinct(gb)) && groups.length > 2) continue
        // Two big colors (skin and hair) are the last to merge: they are what the character is made of.
        const big = Math.min(ga.weight, gb.weight) / total > 0.06 ? 3 : 1
        const d = distance(ga, gb) * Math.sqrt(Math.min(ga.weight, gb.weight) / total + 0.002) * big
        if (d < best) {
          best = d
          pair = ga.weight >= gb.weight ? [ga, gb] : [gb, ga]
        }
      }
    }
    if (!pair) break
    absorb(pair[0], pair[1])
  }
  return groups
    .sort((a, b) => b.weight - a.weight)
    .map((g, i) => ({
      id: i + 1,
      key: toHex(g.base),
      base: g.base,
      weight: g.weight / total,
      material: [...g.materials.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
      emissive: false,
    }))
}

/**
 * Small, high-contrast classes worth keeping at any size (eyes, buttons,
 * gems): under 1.5% of the model and far (OKLab) from every larger class.
 */
export function detailClasses(classes: readonly ColorClass[]): Uint8Array {
  const out = new Uint8Array(256)
  const labs = classes.map((c) => rgbToOklab(c.base[0], c.base[1], c.base[2]))
  classes.forEach((c, i) => {
    if (c.weight > 0.015) return
    let nearest = Infinity
    classes.forEach((o, j) => {
      if (j === i || o.weight <= c.weight) return
      nearest = Math.min(nearest, Math.hypot(labs[i]![0] - labs[j]![0], labs[i]![1] - labs[j]![1], labs[i]![2] - labs[j]![2]))
    })
    if (nearest > 0.2) out[c.id] = 1
  })
  return out
}

/** Class of an albedo color: the nearest class (cached per exact color). Returns 1-based ids. */
export function makeClassifier(classes: readonly ColorClass[]): (r: number, g: number, b: number) => number {
  const labs = classes.map((c) => rgbToOklab(c.base[0], c.base[1], c.base[2]))
  const cache = new Map<number, number>()
  return (r, g, b) => {
    const key = packRgb(r, g, b)
    let id = cache.get(key)
    if (id !== undefined) return id
    const lab = rgbToOklab(r, g, b)
    let best = 0
    let bestD = Infinity
    labs.forEach((l, i) => {
      const d = (l[0] - lab[0]) ** 2 + (l[1] - lab[1]) ** 2 + (l[2] - lab[2]) ** 2
      if (d < bestD) {
        bestD = d
        best = i + 1
      }
    })
    id = best
    cache.set(key, id)
    return id
  }
}

// --- ramps ------------------------------------------------------------------------------

/** A style's palette as the bake uses it: ramps of colors (darkest first) and an outline color. */
export interface StylePalette {
  ramps: Rgba[][]
  outline: Rgba | null
}

export interface RampOptions {
  /** Light bands (1 = flat). */
  bands: number
  /** Hue rotation across a derived ramp in degrees (default 34). */
  hueShift?: number
  /** Use the style's ramps instead of deriving them from the model's colors. */
  style?: StylePalette | null
  /** Per-class overrides by key ("#hex") or "material:<name>". */
  overrides?: Readonly<Record<string, { becomes?: string; ramp?: readonly string[]; emissive?: boolean }>>
  /** Classes covering less than this share use only line, one shadow and base (small accents stay simple). */
  minorWeight?: number
  /** Only the N largest classes get a highlight tone (the rest repeat their base). */
  highlightClasses?: number
  /** One shared dark line tone for every part (small sprites: one outline color, as drawn). */
  sharedLine?: boolean
  /** That shared line tone, when it must match another palette's (gear baked for a character uses the character's). */
  lineColor?: Rgba | null
}

export interface BakePalette {
  /** Pixel value v (1-based) -> color. */
  colors: Rgba[]
  /** Per class (index id - 1): pixel values darkest first, length bands + 2. */
  ramps: number[][]
  bands: number
  /** Value of the single outline color (the darkest line tone, or the style's outline). */
  outline: number
  /** Classes after overrides (emissive flags). */
  classes: ColorClass[]
}

/**
 * A ramp of `bands + 2` tones around a base color: [line, shadows..., base,
 * highlight]. Shadows rotate toward cool, the highlight toward warm (pixel
 * core `makeRamp`); the line tone is a deep, saturated shadow, not black.
 */
export function deriveRamp(base: Rgba, bands: number, hueShift = 34): Rgba[] {
  const B = Math.max(1, bands)
  const [L] = rgbToOklch(base[0], base[1], base[2])
  // Each shadow band drops ~0.1 in lightness; the line tone one more, deeper step.
  const darkest = Math.max(0.12, L - 0.1 * B - 0.1)
  const lightest = Math.min(0.97, L + Math.max(0.06, Math.min(0.13, (1 - L) * 0.55)))
  return makeRamp(base, { steps: B + 2, baseIndex: B, hueShift, darkest, lightest, endSaturation: 0.7 })
}

/**
 * Colors a character of this size should use at most: about 12 at 24 px,
 * 15 at 32 px, 20 at 48 px (detail scales it).
 */
export function paletteBudget(heightPx: number, detail: 'low' | 'medium' | 'high' = 'medium'): number {
  const base = heightPx <= 24 ? 12 : heightPx <= 32 ? 15 : heightPx <= 48 ? 20 : 26
  return Math.round(base * (detail === 'low' ? 0.8 : detail === 'high' ? 1.3 : 1))
}

/** Lightness cap of the line tone: every outline and inner line reads as one continuous dark line. */
const LINE_LIGHTNESS = 0.3

/**
 * Builds the palette. Similar colors share one ramp (a "family": the darker
 * shirt and the shirt are two steps of the same ramp, not two ramps), near
 * duplicates are merged, and line tones are kept dark so outlines stay
 * continuous across parts. Styles map each class to the style's nearest ramp.
 */
export function buildPalette(classesIn: readonly ColorClass[], options: RampOptions): BakePalette {
  const B = Math.max(1, Math.round(options.bands))
  const colors: Rgba[] = []
  const labs: [number, number, number][] = []
  const add = (c: Rgba) => {
    const lab = rgbToOklab(c[0], c[1], c[2])
    for (let i = 0; i < labs.length; i++) {
      const l = labs[i]!
      if (Math.hypot(l[0] - lab[0], l[1] - lab[1], l[2] - lab[2]) < 0.018) return i + 1
    }
    colors.push([c[0], c[1], c[2], 255])
    labs.push(lab)
    return colors.length
  }
  const darkLine = (c: Rgba) => {
    const L = rgbToOklab(c[0], c[1], c[2])[0]
    return L > LINE_LIGHTNESS ? darkenTo(c, LINE_LIGHTNESS) : c
  }
  const classes = classesIn.map((c) => ({ ...c }))
  const ramps: number[][] = new Array(classes.length)
  // The shared line: a deep tone of the largest color, or the style's outline.
  let shared: Rgba | null = null
  const sharedLineColor = (): Rgba => (shared ??= options.lineColor ?? options.style?.outline ?? darkenTo(classes[0]?.base ?? [60, 50, 70, 255], 0.2))
  let darkestLine: Rgba | null = null
  /** Derived ramp families: a long ramp (2 extra steps each way) and its base hue. */
  type Family = { long: Rgba[]; lab: [number, number, number][]; at: number; hue: number; chroma: number }
  const families: Family[] = []
  const order = classes.map((_, i) => i).sort((a, b) => classes[b]!.weight - classes[a]!.weight)
  for (const i of order) {
    const cls = classes[i]!
    const o = options.overrides?.[cls.key] ?? options.overrides?.[cls.key.toLowerCase()] ?? (cls.material ? options.overrides?.[`material:${cls.material}`] : undefined)
    if (o?.emissive) cls.emissive = true
    let tones: Rgba[]
    if (o?.ramp && o.ramp.length >= 2) tones = restep(o.ramp.map(parseHex), B, Math.max(1, o.ramp.length - 2))
    else if (options.style && !o?.becomes) tones = styleRamp(cls.base, options.style, B)
    else {
      const base = o?.becomes ? parseHex(o.becomes) : cls.base
      const [L, C, H] = rgbToOklch(base[0], base[1], base[2])
      const lab = rgbToOklab(base[0], base[1], base[2])
      // Join a family whose ramp already has (nearly) this color, with a similar hue.
      let joined: { family: Family; at: number } | null = null
      for (const f of families) {
        const neutral = C < 0.035 && f.chroma < 0.035
        const dh = Math.abs(((H - f.hue + 540) % 360) - 180)
        // Only shades of one material share a ramp (a shirt and its darker panel), never two materials (hair and skin).
        if (!neutral && (C < 0.035 || f.chroma < 0.035 || dh > 14 || C / f.chroma > 1.6 || f.chroma / C > 1.6)) continue
        let best = -1
        let bestD = 0.05
        f.lab.forEach((t, k) => {
          const d = Math.hypot(t[0] - lab[0], t[1] - lab[1], t[2] - lab[2])
          if (d < bestD) {
            bestD = d
            best = k
          }
        })
        if (best >= 0) {
          joined = { family: f, at: best }
          break
        }
      }
      if (joined) {
        const { family, at } = joined as { family: Family; at: number }
        const pick = (k: number) => family.long[Math.max(0, Math.min(family.long.length - 1, k))]!
        tones = [pick(at - B), ...Array.from({ length: B }, (_, b) => pick(at - B + 1 + b)), pick(at + 1)]
      } else {
        const extra = 2
        const long = makeRamp(base, {
          steps: B + 2 + extra * 2,
          baseIndex: B + extra,
          hueShift: (options.hueShift ?? 34) * 1.4,
          darkest: Math.max(0.1, L - 0.1 * (B + extra) - 0.06),
          lightest: Math.min(0.97, L + Math.max(0.1, Math.min(0.24, (1 - L) * 0.85))),
          endSaturation: 0.7,
        })
        long[B + extra] = [base[0], base[1], base[2], 255]
        const family: Family = { long, lab: long.map((t) => rgbToOklab(t[0], t[1], t[2])), at: B + extra, hue: H, chroma: C }
        families.push(family)
        const at = B + extra
        tones = [long[at - B]!, ...Array.from({ length: B }, (_, b) => long[at - B + 1 + b]!), long[at + 1]!]
      }
    }
    tones[0] = options.sharedLine ? sharedLineColor() : darkLine(tones[0]!)
    // Small accents: line, one shadow, base (shadow bands merge, no highlight).
    if (options.minorWeight && cls.weight < options.minorWeight && !o?.ramp && B >= 2) {
      const base = tones[B]!
      const shadow = tones[B - 1]!
      tones = [tones[0]!, ...Array.from({ length: B }, (_, b) => (b === B - 1 ? base : shadow)), base]
    }
    if (options.highlightClasses !== undefined && order.indexOf(i) >= options.highlightClasses) tones[B + 1] = tones[B]!
    ramps[i] = tones.map(add)
    const line = tones[0]!
    if (!darkestLine || rgbToOklab(line[0], line[1], line[2])[0] < rgbToOklab(darkestLine[0], darkestLine[1], darkestLine[2])[0]) darkestLine = line
  }
  const outlineColor = options.lineColor ?? options.style?.outline ?? darkenTo(darkestLine ?? [40, 32, 48, 255], 0.2)
  const outline = add(outlineColor)
  return { colors, ramps, bands: B, outline, classes }
}

/** Nearest style ramp to a color, re-stepped to [line, B shadows/base, highlight]. */
function styleRamp(base: Rgba, style: StylePalette, B: number): Rgba[] {
  let best: { ramp: Rgba[]; at: number } | null = null
  let bestD = Infinity
  for (const ramp of style.ramps) {
    ramp.forEach((c, at) => {
      const d = colorDistance(c, base)
      if (d < bestD) {
        bestD = d
        best = { ramp, at }
      }
    })
  }
  if (!best) return deriveRamp(base, B)
  const { ramp, at } = best as { ramp: Rgba[]; at: number }
  return restep(ramp, B, at, style.outline)
}

/**
 * Picks `B + 2` tones from an existing ramp around its step `at` (the base):
 * shadows walk down the ramp (repeating the darkest when it runs out), the
 * line tone is one below the darkest shadow (or `line`), the highlight one up.
 */
function restep(ramp: readonly Rgba[], B: number, at: number, line?: Rgba | null): Rgba[] {
  const clamp = (i: number) => ramp[Math.max(0, Math.min(ramp.length - 1, i))]!
  const out: Rgba[] = []
  const lowest = at - (B - 1)
  out.push(line && lowest - 1 < 0 ? line : lowest - 1 < 0 ? darkenTo(clamp(0), Math.max(0.1, rgbToOklab(...rgb(clamp(0)))[0] - 0.12)) : clamp(lowest - 1))
  for (let b = 0; b < B; b++) out.push(clamp(lowest + b))
  out.push(clamp(at + 1))
  return out
}

const rgb = (c: Rgba): [number, number, number] => [c[0], c[1], c[2]]

/** The color at OKLab lightness `L`, same hue (a little more saturated). */
function darkenTo(c: Rgba, L: number): Rgba {
  const [, C, H] = rgbToOklch(c[0], c[1], c[2])
  const lab = [L, Math.cos((H * Math.PI) / 180) * C * 1.1, Math.sin((H * Math.PI) / 180) * C * 1.1] as const
  const out = oklab(lab[0], lab[1], lab[2])
  return [out[0], out[1], out[2], 255]
}

// --- light bands -------------------------------------------------------------------------

/** Share of lit pixels per band, darkest first (base tone dominant, one shadow side). */
const BAND_SHARES: Record<number, number[]> = {
  1: [1],
  2: [0.4, 0.6],
  3: [0.18, 0.32, 0.5],
  4: [0.12, 0.2, 0.28, 0.4],
}

/**
 * Thresholds between light bands, calibrated once per bake from the light
 * values of the analysis renders (so every frame and direction uses the same
 * thresholds): quantiles giving the shares above, at least `minGap` apart.
 */
export function calibrateBands(light: ArrayLike<number>, bands: number, minGap = 0.07): number[] {
  const B = Math.max(1, Math.min(4, Math.round(bands)))
  if (B === 1) return []
  const values = Float32Array.from(light).sort()
  const shares = BAND_SHARES[B]!
  const out: number[] = []
  let acc = 0
  for (let b = 0; b < B - 1; b++) {
    acc += shares[b]!
    const q = values.length ? values[Math.min(values.length - 1, Math.floor(acc * values.length))]! : (b + 1) / B
    out.push(q)
  }
  // Spread thresholds that crowd together (a flat-lit model) to keep bands readable and stable.
  for (let i = 1; i < out.length; i++) if (out[i]! - out[i - 1]! < minGap) out[i] = out[i - 1]! + minGap
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i]!, 0.98 - (out.length - 1 - i) * minGap)
  return out.map((v) => Math.round(v * 1000) / 1000)
}

/** Band of a light value (0 darkest). */
export function bandOf(light: number, thresholds: readonly number[]): number {
  let b = 0
  while (b < thresholds.length && light >= thresholds[b]!) b++
  return b
}

/**
 * Band with hysteresis: a pixel keeps its previous band unless the light
 * has moved past that band's edge by more than `delta`. This is what stops
 * shading from "boiling" when a surface hovers near a threshold.
 */
export function bandWithHysteresis(light: number, previous: number, thresholds: readonly number[], delta: number): number {
  if (previous < 0) return bandOf(light, thresholds)
  const lo = previous > 0 ? thresholds[previous - 1]! - delta : -Infinity
  const hi = previous < thresholds.length ? thresholds[previous]! + delta : Infinity
  if (light >= lo && light < hi) return previous
  return bandOf(light, thresholds)
}

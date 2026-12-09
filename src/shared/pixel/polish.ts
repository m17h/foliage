/**
 * The polish pass: re-shades a rough sprite the way a pixel artist would.
 *
 * Input can be an agent's draft, the first pass from a reference or a
 * converted image. Steps:
 *  1. Clean-up: orphans and noise go (they would seed false clusters).
 *  2. Lines: the outline and inner contour lines are found and kept aside.
 *  3. Flatten: each connected region of one ramp collapses to one base tone
 *     (the gradient bands of a converted image disappear).
 *  4. Volume: each region gets a height from its distance to the silhouette
 *     (boundaries with other parts count as softer edges), so wide parts are
 *     domes and thin parts cylinders.
 *  5. Light: Lambert from the style's light gives bands along the ramp: most
 *     of the form stays in its base tone, a shadow band on the far side, a
 *     core shadow inside it, reflected light on the far rim, a highlight
 *     cluster facing the light and one hot spot on large forms.
 *  6. Clusters: a same-region majority filter and minimum cluster size turn
 *     bands into clean shapes (no 1 px stripes, no specks).
 *  7. Occlusion: parts tucked under another part get one step darker at the
 *     contact (under a cap, a hat brim, an arm).
 *  8. Outline: an existing outline is re-colored selectively (darkest of the
 *     neighbouring ramp in shadow, softer on the lit side); art without one
 *     gets a selective outline when there is room.
 *
 * Entry points: `polishRaster(raster, model, options)` on one indexed image;
 * `ensureRampsFor(palette, ramps, values)` adds missing shades first.
 */
import { colorDistance, makeRamp, oklchToRgb as oklch, rgbToOklab, rgbToOklch, type Rgba } from './color'
import { cleanupRaster, components, distanceToEdge, edgeMask, isOutlineValue } from './craft'
import type { PaletteModel } from './palette-model'
import type { Raster } from './raster'

export interface PolishOptions {
  /** Light direction in image space (default [-1, -1], top-left). */
  light?: [number, number]
  /** `auto` (default): keep and re-color an existing outline, else add a selective one when there is room. */
  outline?: 'auto' | 'selective' | 'dark' | 'keep' | 'none'
  /** Shadow depth in ramp steps: 1 = one shadow tone, 2 (default) adds a core shadow where the ramp allows. */
  strength?: number
  highlights?: boolean
  /** Reflected light on the shadowed rim (default true). */
  reflected?: boolean
  /** Ambient occlusion where a part tucks under another (default true). */
  occlusion?: boolean
  /** Collapse existing shading before re-shading (default true). */
  flatten?: boolean
  /** Smallest cluster of one tone (default 3; 2 for sprites under 20 px). */
  minCluster?: number
  /** Values never changed (eyes, accents). Colors outside the document's ramps are kept too. */
  keep?: number[]
  mask?: Uint8Array | null
  /** Most extra rounds while the art keeps changing (default 40; 0 = a single pass). */
  rounds?: number
}

export interface PolishResult {
  changed: number
  regions: number
  outline: 'kept' | 'recolored' | 'added' | 'none'
}

const N4: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const N8: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]

export function polishRaster(r: Raster, model: PaletteModel, options: PolishOptions = {}): PolishResult {
  // Polishing is repeated until the art stops changing, so the result is a fixed point and polishing it again
  // changes nothing. When rounds settle into a cycle of a few states instead, the cycle's canonical member (the
  // one with the smallest checksum) is returned; polishing that member walks the same cycle and returns it again.
  const before = r.data.slice()
  const states: Uint8Array[] = [r.data.slice()]
  let result = polishOnce(r, model, options)
  const limit = options.rounds ?? 40
  for (let round = 0; round < limit; round++) {
    const seen = states.findIndex((st) => sameBytes(st, r.data))
    if (seen >= 0) {
      const cycle = states.slice(seen)
      const canon = cycle.reduce((best, st) => (checksum(st) < checksum(best) ? st : best))
      r.data.set(canon)
      break
    }
    states.push(r.data.slice())
    const again = polishOnce(r, model, options)
    result = { ...again, outline: result.outline }
  }
  let changed = 0
  for (let i = 0; i < before.length; i++) if (before[i] !== r.data[i]) changed++
  return { ...result, changed }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function checksum(a: Uint8Array): number {
  let h = 0x811c9dc5
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i]!, 0x01000193)
  return h >>> 0
}

function polishOnce(r: Raster, model: PaletteModel, options: PolishOptions = {}): PolishResult {
  const { width: w, height: h } = r
  const before = r.data.slice()
  const inMask = (i: number) => !options.mask || options.mask[i] === 1
  // 1. Clean-up first.
  cleanupRaster(r, model, { keep: options.keep, mask: options.mask })
  const src = r.data.slice()
  const keep = new Set(options.keep ?? [])
  if (model.hasExplicit) for (let v = 1; v < 256; v++) if (model.colors[v] && !model.explicit[v]) keep.add(v)
  const rampLen = (v: number) => model.ramps[model.rampOf[v]!]?.length ?? 0

  // 2. Lines: dark pixels that are thin (no 2x2 block of dark) are lines; on the silhouette they are the outline.
  const edge = edgeMask({ width: w, height: h, data: src })
  const dark = new Uint8Array(w * h)
  for (let i = 0; i < src.length; i++) if (src[i] && isOutlineValue(model, src[i]!)) dark[i] = 1
  const line = new Uint8Array(w * h)
  for (let i = 0; i < src.length; i++) {
    if (!dark[i]) continue
    if (!edge[i] && src[i] !== model.darkest && model.light[src[i]!]! >= 0.25 && rampLen(src[i]!) >= 3) continue
    const x = i % w
    const y = (i - x) / w
    let block = false
    for (const [ox, oy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const x0 = x + ox!
      const y0 = y + oy!
      if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) continue
      if (dark[y0 * w + x0] && dark[y0 * w + x0 + 1] && dark[(y0 + 1) * w + x0] && dark[(y0 + 1) * w + x0 + 1]) block = true
    }
    if (!block || edge[i]) line[i] = 1
  }
  // A selective outline is lighter on the lit side but still darker than the form just inside it: count it.
  for (let i = 0; i < src.length; i++) {
    if (!edge[i] || line[i]) continue
    const x = i % w
    const y = (i - x) / w
    for (const [dx, dy] of N4) {
      const xx = x + dx
      const yy = y + dy
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
      const q = yy * w + xx
      if (!src[q] || edge[q]) continue
      const sameRamp = model.rampOf[src[q]!] === model.rampOf[src[i]!]
      if ((sameRamp && model.posOf[src[i]!]! < model.posOf[src[q]!]! - 1) || (!sameRamp && model.light[src[i]!]! < model.light[src[q]!]! - 0.15)) line[i] = 1
    }
  }
  let edgeCount = 0
  let edgeLine = 0
  for (let i = 0; i < src.length; i++) if (edge[i]) {
    edgeCount++
    if (line[i]) edgeLine++
  }
  const outlined = edgeCount > 8 && edgeLine / edgeCount > 0.55
  const ring = new Uint8Array(w * h)
  if (outlined) for (let i = 0; i < src.length; i++) if (edge[i] && line[i]) ring[i] = 1

  // 3. Regions: materials, grown over neighbours of similar hue and chroma (lightness may differ: that is
  // shading). A rough sprite often paints one material with colors from several ramps; the region's ramp is
  // the ramp of its most used color.
  const seg = mergeShadingIslands(segmentMaterials({ width: w, height: h, data: src }, model, (i) => !line[i] && !keep.has(src[i]!) && rampLen(src[i]!) >= 2 && inMask(i)), model, w, h)
  const region = seg.region
  const regionPixels = seg.lists
  const strength = options.strength ?? 2
  const small = Math.max(w, h) < 20
  const minCluster = options.minCluster ?? (small ? 2 : 3)
  const base = new Int32Array(regionPixels.length)
  const rampOfRegion = new Int32Array(regionPixels.length)
  regionPixels.forEach((list, id) => {
    const dom = seg.dominant[id]!
    const ramp = model.ramps[model.rampOf[dom]!]!
    rampOfRegion[id] = model.rampOf[dom]!
    // Base: the most used color's position (pixels from other ramps map by lightness when not flattening).
    // The upper-median tone of the region's own ramp: flat art keeps its color, already shaded art keeps its
    // base instead of sliding into its shadow tone (so polishing twice changes little).
    const own = regionPixels[id]!.map((i) => model.posOf[src[i]!]!).filter((_, k) => model.rampOf[src[regionPixels[id]![k]!]!] === model.rampOf[dom]).sort((a, b) => a - b)
    let p = options.flatten === false ? -1 : own.length ? own[Math.min(own.length - 1, Math.floor(own.length * 0.65))]! : model.posOf[dom]!
    // Leave room for one (or two) darker tones and one lighter.
    const minBase = Math.min(ramp.length - 1, strength >= 2 && ramp.length >= 5 ? 2 : 1)
    const maxBase = Math.max(minBase, ramp.length - 2)
    if (p >= 0) p = Math.max(minBase, Math.min(maxBase, p))
    base[id] = p
  })

  // Decals (spots, buttons, stripes): small regions mostly surrounded by one bigger region take its volume.
  const host = new Int32Array(regionPixels.length).map((_, id) => id)
  regionPixels.forEach((list, id) => {
    if (list.length > 30) return
    const around = new Map<number, number>()
    let border = 0
    for (const p of list) {
      const px = p % w
      const py = (p - px) / w
      for (const [dx, dy] of N4) {
        const nx = px + dx
        const ny = py + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = ny * w + nx
        if (region[q] === id) continue
        border++
        if (region[q]! >= 0) around.set(region[q]!, (around.get(region[q]!) ?? 0) + 1)
      }
    }
    const best = [...around.entries()].sort((a, b) => b[1] - a[1])[0]
    if (best && best[1] >= border * 0.6 && regionPixels[best[0]]!.length >= list.length * 4) host[id] = best[0]
  })
  const vol = new Int32Array(w * h).fill(-1)
  for (let i = 0; i < vol.length; i++) if (region[i]! >= 0) vol[i] = host[region[i]!]!
  for (let i = 0; i < vol.length; i++) if (vol[i]! >= 0 && host[vol[i]!] !== vol[i]) vol[i] = host[vol[i]!]!
  // Kept accents (eyes, spots) inside a form belong to its volume (they are not edges of it).
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < vol.length; i++) {
      if (vol[i]! >= 0 || !src[i] || ring[i] || (!line[i] && !keep.has(src[i]!))) continue
      const x = i % w
      const y = (i - x) / w
      const counts = new Map<number, number>()
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const q = yy * w + xx
        if (vol[q]! >= 0) counts.set(vol[q]!, (counts.get(vol[q]!) ?? 0) + 1)
      }
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
      if (best) vol[i] = best[0]
    }
  }

  // 4. Volume: distance to the silhouette (transparent or the outline ring = 0, other parts = soft wall).
  const d = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = vol[i]! >= 0 ? 1e6 : 0
  const wall = (i: number, q: number) => {
    // Distance seed of a neighbour that is not in this pixel's form.
    if (q < 0 || !src[q] || ring[q]) return 0
    return vol[q] === vol[i] ? null : 0.9
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < d.length; k++) {
      const i = pass === 0 ? k : d.length - 1 - k
      if (vol[i]! < 0) continue
      const x = i % w
      const y = (i - x) / w
      const nb: [number, number, number][] = pass === 0 ? [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.4], [1, -1, 1.4]] : [[1, 0, 1], [0, 1, 1], [1, 1, 1.4], [-1, 1, 1.4]]
      let best = d[i]!
      for (const [dx, dy, c] of nb) {
        const xx = x + dx
        const yy = y + dy
        const q = xx < 0 || yy < 0 || xx >= w || yy >= h ? -1 : yy * w + xx
        const seed = wall(i, q)
        const v = seed === null ? d[q]! : seed
        best = Math.min(best, v + c)
      }
      d[i] = best
    }
  }
  const maxD = new Float32Array(regionPixels.length)
  for (let i = 0; i < d.length; i++) if (vol[i]! >= 0) maxD[vol[i]!] = Math.max(maxD[vol[i]!]!, d[i]!)
  const height = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) {
    const id = vol[i]!
    if (id < 0) continue
    const bevel = Math.max(1.5, Math.min(7, maxD[id]! * 0.85))
    const t = Math.min(1, d[i]! / bevel)
    height[i] = Math.sqrt(1 - (1 - t) * (1 - t)) * bevel
  }

  // 5. Light.
  const [lx0, ly0] = norm2(options.light ?? [-1, -1])
  const L = norm3([lx0, ly0, 0.75])
  const flat = L[2]
  const tval = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) {
    const id = vol[i]!
    if (id < 0) continue
    const x = i % w
    const y = (i - x) / w
    const hAt = (xx: number, yy: number) => {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) return 0
      const q = yy * w + xx
      return vol[q] === id ? height[q]! : vol[q]! >= 0 ? height[i]! * 0.55 : 0
    }
    const gx = (hAt(x + 1, y) - hAt(x - 1, y)) / 2
    const gy = (hAt(x, y + 1) - hAt(x, y - 1)) / 2
    const n = norm3([-gx, -gy, 1])
    const lam = n[0] * L[0] + n[1] * L[1] + n[2] * L[2]
    tval[i] = (lam - flat) / (1 - flat + 1e-6)
  }
  const step = new Int8Array(w * h)
  const hot = new Uint8Array(w * h)
  regionPixels.forEach((list, id) => {
    const ramp = model.ramps[rampOfRegion[id]!]!
    const len = ramp.length
    const area = regionPixels[host[id]!]!.length
    // Small forms read best with a rim of shadow, not a terminator through the middle.
    const damp = 0.3 * (1 - Math.min(1, area / 80))
    const classify = (i: number, b: number) => {
      const t0 = tval[i]!
      const t = t0 < 0 ? Math.min(0, t0 + damp) : t0 - damp * 0.5
      let s = 0
      if (t < -0.08) s = -1
      if (t < -0.42 && strength >= 2 && d[i]! >= 2 && b >= 2) s = -2
      if (t > 0.3 && options.highlights !== false) s = 1
      // Reflected light: the far rim of a shadowed form is one step lighter than the core.
      if (s === -2 && options.reflected !== false && d[i]! < 1.5) s = -1
      if (b >= 0 && b + s > len - 1) s = len - 1 - b
      return s
    }
    // The base tone that best explains the pixels as drawn: on flat or banded art that is the main color; on
    // art polished before it is the base it had, so polishing again reproduces it.
    let b = base[id]!
    if (b >= 0) {
      const minBase = Math.min(len - 1, strength >= 2 && len >= 5 ? 2 : 1)
      const maxBase = Math.max(minBase, len - 2)
      let bestScore = -1
      for (let cand = minBase; cand <= maxBase; cand++) {
        let score = 0
        for (const i of list) if (ramp[Math.max(0, Math.min(len - 1, cand + classify(i, cand)))] === src[i]) score++
        if (score > bestScore || (score === bestScore && cand === base[id])) {
          bestScore = score
          b = cand
        }
      }
      // Stay with the most used tone unless another base explains the pixels clearly better (keeps repeated
      // polishing from flipping between two nearly equal bases).
      const counts = new Map<number, number>()
      for (const i of list) if (model.rampOf[src[i]!] === rampOfRegion[id]) counts.set(model.posOf[src[i]!]!, (counts.get(model.posOf[src[i]!]!) ?? 0) + 1)
      const mode = [...counts.entries()].sort((p, q) => q[1] - p[1] || q[0] - p[0])[0]?.[0]
      if (mode !== undefined && mode >= minBase && mode <= maxBase && mode !== b) {
        let modeScore = 0
        for (const i of list) if (ramp[Math.max(0, Math.min(len - 1, mode + classify(i, mode)))] === src[i]) modeScore++
        if (modeScore >= bestScore * 0.95) b = mode
      }
      base[id] = b
    }
    for (const i of list) step[i] = classify(i, b)
    // Hot spot: the brightest few pixels of a large form.
    if (options.highlights !== false && area >= 40 && b + 2 <= len - 1) {
      const lit = list.filter((i) => step[i] === 1).sort((p, q) => tval[q]! - tval[p]!)
      const n = Math.max(1, Math.min(4, Math.round(area / 90)))
      for (const i of lit.slice(0, n)) hot[i] = 1
    }
  })

  // 6. Clusters: majority filter within each region, then minimum cluster size.
  for (let pass = 0; pass < 2; pass++) {
    const prev = step.slice()
    for (let i = 0; i < d.length; i++) {
      const id = region[i]!
      if (id < 0 || hot[i]) continue
      const x = i % w
      const y = (i - x) / w
      const counts = new Map<number, number>()
      let total = 0
      for (const [dx, dy] of N8) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const q = yy * w + xx
        if (region[q] !== id) continue
        total++
        counts.set(prev[q]!, (counts.get(prev[q]!) ?? 0) + 1)
      }
      if (total < 3) continue
      const mine = counts.get(prev[i]!) ?? 0
      const [bestS, bestN] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!
      if (mine <= 1 && bestN >= Math.ceil(total * 0.6)) step[i] = bestS
    }
  }
  regionPixels.forEach((list) => {
    const seen = new Uint8Array(list.length)
    const idx = new Map(list.map((p, k) => [p, k]))
    for (let k = 0; k < list.length; k++) {
      if (seen[k]) continue
      const s = step[list[k]!]!
      const comp: number[] = []
      const stack = [list[k]!]
      seen[k] = 1
      while (stack.length) {
        const p = stack.pop()!
        comp.push(p)
        const px = p % w
        const py = (p - px) / w
        for (const [dx, dy] of N4) {
          const q = (py + dy) * w + px + dx
          if (px + dx < 0 || px + dx >= w || py + dy < 0 || py + dy >= h) continue
          const kq = idx.get(q)
          if (kq === undefined || seen[kq] || step[q] !== s) continue
          seen[kq] = 1
          stack.push(q)
        }
      }
      if (comp.length >= minCluster || comp.some((p) => hot[p])) continue
      // Merge into the most common neighbouring tone of the same region.
      const counts = new Map<number, number>()
      for (const p of comp) {
        const px = p % w
        const py = (p - px) / w
        for (const [dx, dy] of N4) {
          if (px + dx < 0 || px + dx >= w || py + dy < 0 || py + dy >= h) continue
          const q = (py + dy) * w + px + dx
          if (region[q] === region[p] && step[q] !== s) counts.set(step[q]!, (counts.get(step[q]!) ?? 0) + 1)
        }
      }
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
      if (best) for (const p of comp) step[p] = best[0]
    }
  })

  // Small features (eyes, mouths, spots, buttons) and a 1 px ring around them are not form-shaded: their
  // surroundings take the tone most of the nearby form has, so no light or dark halo forms around them.
  const feature = new Uint8Array(w * h)
  {
    const comps = components({ width: w, height: h, data: src })
    regionPixels.forEach((list, id) => {
      const domL = model.light[seg.dominant[id]!]!
      // Tones of the form's own ramp are shading, never features (so polished art is not mistaken for details).
      for (const i of list) if (model.rampOf[src[i]!] !== rampOfRegion[id] && Math.abs(model.light[src[i]!]! - domL) > 0.2 && comps.size[comps.id[i]!]! <= Math.max(6, list.length * 0.04)) feature[i] = 1
    })
    for (let i = 0; i < src.length; i++) if (src[i] && region[i]! < 0 && !ring[i]) feature[i] = 1
  }
  const near = new Uint8Array(w * h)
  for (let i = 0; i < src.length; i++) {
    if (!feature[i]) continue
    const x = i % w
    const y = (i - x) / w
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx
      const yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) near[yy * w + xx] = 1
    }
  }
  {
    const prev = step.slice()
    for (let i = 0; i < src.length; i++) {
      if (!near[i] || region[i]! < 0 || hot[i]) continue
      const x = i % w
      const y = (i - x) / w
      const counts = new Map<number, number>()
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const q = yy * w + xx
        if (near[q] || region[q] !== region[i]) continue
        counts.set(prev[q]!, (counts.get(prev[q]!) ?? 0) + 1)
      }
      step[i] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0
    }
  }
  // Small forms: one shadow shape and one highlight, not several patches.
  regionPixels.forEach((list, id) => {
    if (regionPixels[host[id]!]!.length >= 150) return
    for (const i of list) if (step[i]! < -1) step[i] = -1
    for (const tone of [-1, 1]) {
      const inTone = list.filter((i) => step[i] === tone)
      if (!inTone.length) continue
      const set = new Set(inTone)
      const seen = new Set<number>()
      const groups: number[][] = []
      for (const start of inTone) {
        if (seen.has(start)) continue
        const g: number[] = []
        const stack = [start]
        seen.add(start)
        while (stack.length) {
          const p = stack.pop()!
          g.push(p)
          const px = p % w
          for (const q of [p - 1, p + 1, p - w, p + w]) {
            if (q < 0 || q >= w * h || seen.has(q) || !set.has(q)) continue
            if ((q === p - 1 && px === 0) || (q === p + 1 && px === w - 1)) continue
            seen.add(q)
            stack.push(q)
          }
        }
        groups.push(g)
      }
      groups.sort((a, b) => b.length - a.length)
      for (const g of groups.slice(1)) for (const p of g) if (!hot[p]) step[p] = 0
    }
  })

  // 7. Occlusion: where a part sits under another along a run of 3+ px (a cap over a stem, hair over a face),
  // the first row under it is one step darker.
  if (options.occlusion !== false) {
    const oy = ly0 > 0.3 ? 1 : -1
    const occ = new Int32Array(w * h).fill(-1)
    for (let i = 0; i < d.length; i++) {
      const id = region[i]!
      if (id < 0) continue
      const y = Math.floor(i / w)
      if (y + oy < 0 || y + oy >= h) continue
      const other = region[i + oy * w]!
      if (other >= 0 && other !== id && regionPixels[other]!.length >= regionPixels[id]!.length * 0.25) occ[i] = other
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w;) {
        const o = occ[y * w + x]!
        if (o < 0) {
          x++
          continue
        }
        let e = x
        while (e < w && occ[y * w + e] === o) e++
        if (e - x >= 3) for (let k = x; k < e; k++) if (step[y * w + k]! > -1) step[y * w + k] = step[y * w + k]! - 1
        x = e
      }
    }
  }

  // Write tones. Small features far in lightness from the base (a mouth, a button) stay as drawn.
  const valueComps = components({ width: w, height: h, data: src })
  regionPixels.forEach((list, id) => {
    const ramp = model.ramps[rampOfRegion[id]!]!
    const domL = model.light[seg.dominant[id]!]!
    if (seg.detail[id]) {
      for (const i of list) r.data[i] = src[i]!
      return
    }
    for (const i of list) {
      if (options.flatten !== false && model.rampOf[src[i]!] !== rampOfRegion[id] && Math.abs(model.light[src[i]!]! - domL) > 0.2 && valueComps.size[valueComps.id[i]!]! <= Math.max(6, list.length * 0.04)) continue
      const b = base[id]! >= 0 ? base[id]! : nearestPos(ramp, model, src[i]!)
      const s = step[i]! + (hot[i] ? 1 : 0)
      r.data[i] = ramp[Math.max(0, Math.min(ramp.length - 1, b + s))]!
    }
  })

  // 8. Outline.
  const mode = options.outline ?? 'auto'
  let outlineResult: PolishResult['outline'] = 'none'
  const toneOf = (i: number) => {
    // The shaded value of the region next to a ring pixel (most common inner neighbour).
    const x = i % w
    const y = (i - x) / w
    const counts = new Map<number, number>()
    let nx = 0
    let ny = 0
    for (const [dx, dy] of N8) {
      const xx = x + dx
      const yy = y + dy
      if (xx < 0 || yy < 0 || xx >= w || yy >= h || !r.data[yy * w + xx]) {
        nx += dx
        ny += dy
        continue
      }
      const q = yy * w + xx
      if (ring[q] || !r.data[q]) continue
      counts.set(r.data[q]!, (counts.get(r.data[q]!) ?? 0) + 1)
    }
    const v = [...counts.entries()].sort((a, b) => b[1] - a[1] || model.light[a[0]]! - model.light[b[0]]!)[0]?.[0] ?? 0
    return { v, nx, ny }
  }
  const pick = (v: number, nx: number, ny: number, selective: boolean) => {
    if (!v) return model.darkest
    let out = model.rampDarkest(v)
    if (model.light[out]! > 0.42 || out === v) out = model.darkest
    if (selective) {
      const len = Math.hypot(nx, ny) || 1
      const facing = (nx * lx0 * -1 + ny * ly0 * -1) / len
      if (facing > 0.4) {
        const soft = model.shift(v, 2)
        if (soft !== v && model.light[soft]! < model.light[v]!) out = soft
      }
    }
    return out
  }
  if (outlined && mode !== 'keep' && mode !== 'none') {
    for (let i = 0; i < d.length; i++) {
      if (!ring[i] || !inMask(i)) continue
      const { v, nx, ny } = toneOf(i)
      r.data[i] = pick(v, nx, ny, mode !== 'dark')
    }
    outlineResult = 'recolored'
  } else if (outlined) outlineResult = 'kept'
  else if (mode !== 'none' && mode !== 'keep') {
    // Add one outside if there is room everywhere, else along the inside edge.
    const cur = r.data.slice()
    let room = true
    for (let i = 0; i < cur.length && room; i++) {
      if (!cur[i]) continue
      const x = i % w
      const y = (i - x) / w
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) room = false
    }
    const marks: [number, number][] = []
    for (let i = 0; i < cur.length; i++) {
      if (!inMask(i)) continue
      const x = i % w
      const y = (i - x) / w
      const target = room ? !cur[i] : !!cur[i] && edge[i]
      if (!target) continue
      const counts = new Map<number, number>()
      let nx = 0
      let ny = 0
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        const inside = xx >= 0 && yy >= 0 && xx < w && yy < h && !!cur[yy * w + xx]
        if (room ? inside : !inside) {
          if (room) counts.set(cur[yy * w + xx]!, (counts.get(cur[yy * w + xx]!) ?? 0) + 1)
          nx -= dx
          ny -= dy
        }
      }
      if (room && !counts.size) continue
      if (!room) {
        nx = -nx
        ny = -ny
      }
      const v = room ? [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0] : cur[i]!
      marks.push([i, pick(v, room ? nx : -nx, room ? ny : -ny, mode !== 'dark')])
    }
    // Art that fills the canvas gets an inside outline only when asked for one: in auto mode it would eat the
    // edge of the form and be read back as part of it next time (polishing must give the same result twice).
    if (room || mode !== 'auto') {
      for (const [i, v] of marks) r.data[i] = v
      outlineResult = 'added'
    }
  }
  // Final tidy: orphans the banding may have left.
  cleanupRaster(r, model, { keep: [...keep], mask: options.mask })
  let changed = 0
  for (let i = 0; i < before.length; i++) if (before[i] !== r.data[i]) changed++
  return { changed, regions: regionPixels.length, outline: outlineResult }
}

function nearestPos(ramp: readonly number[], model: PaletteModel, v: number): number {
  let best = 0
  for (let k = 1; k < ramp.length; k++) if (Math.abs(model.light[ramp[k]!]! - model.light[v]!) < Math.abs(model.light[ramp[best]!]! - model.light[v]!)) best = k
  return best
}

/** Distance between two colors in the OKLab a-b plane (hue and chroma, not lightness). */
function chromaDistance(model: PaletteModel, a: number, b: number): number {
  const ca = model.colors[a]!
  const cb = model.colors[b]!
  const la = rgbToOklab(ca[0], ca[1], ca[2])
  const lb = rgbToOklab(cb[0], cb[1], cb[2])
  return Math.hypot(la[1] - lb[1], la[2] - lb[2])
}

/**
 * Material regions: 4-connected pixels whose neighbours differ mostly in
 * lightness (OKLab a-b distance under 0.078 within 0.22 lightness, under
 * 0.03 within 0.28). Returns
 * the region per pixel (-1 outside), the pixel lists and each region's most
 * used color.
 */
export function segmentMaterials(r: Raster, model: PaletteModel, eligible: (i: number) => boolean): { region: Int32Array; lists: number[][]; dominant: number[] } {
  const { width: w, height: h, data } = r
  const cache = new Map<number, boolean>()
  const near = (a: number, b: number) => {
    if (a === b) return true
    const key = a < b ? a * 256 + b : b * 256 + a
    let v = cache.get(key)
    if (v === undefined) {
      // Neighbouring shades of one material: close in hue and chroma; the further apart in lightness, the closer
      // in hue they must be (a dark core shadow must not join a lit neighbouring material).
      const ab = chromaDistance(model, a, b)
      const dl = Math.abs(model.light[a]! - model.light[b]!)
      v = (ab < 0.078 && dl < 0.22) || (ab < 0.03 && dl < 0.28)
      cache.set(key, v)
    }
    return v
  }
  const region = new Int32Array(w * h).fill(-1)
  const lists: number[][] = []
  const dominant: number[] = []
  for (let i = 0; i < data.length; i++) {
    if (!data[i] || region[i] !== -1 || !eligible(i)) continue
    const id = lists.length
    const list: number[] = []
    const stack = [i]
    region[i] = id
    const counts = new Map<number, number>()
    while (stack.length) {
      const p = stack.pop()!
      list.push(p)
      counts.set(data[p]!, (counts.get(data[p]!) ?? 0) + 1)
      const px = p % w
      const py = (p - px) / w
      for (const [dx, dy] of N4) {
        const nx = px + dx
        const ny = py + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = ny * w + nx
        if (region[q] !== -1 || !data[q] || !eligible(q) || !near(data[p]!, data[q]!)) continue
        region[q] = id
        stack.push(q)
      }
    }
    lists.push(list)
    // The ramp covering most pixels wins; its most used color is the base.
    const perRamp = new Map<number, number>()
    for (const [v, n] of counts) perRamp.set(model.rampOf[v]!, (perRamp.get(model.rampOf[v]!) ?? 0) + n)
    const ramp = [...perRamp.entries()].sort((a, b) => b[1] - a[1] || (model.ramps[b[0]]?.length ?? 0) - (model.ramps[a[0]]?.length ?? 0))[0]![0]
    const ranked = [...counts.entries()].filter(([v]) => model.rampOf[v] === ramp).sort((a, b) => b[1] - a[1])
    dominant.push(ranked[0]![0])
  }
  return { region, lists, dominant }
}

/**
 * A small region whose colors belong to the ramp of the region around it is a
 * highlight or shadow of that form (hue-shifted ramp ends can be too far
 * apart in hue to join by color), so it is merged into it.
 */
function mergeShadingIslands(seg: { region: Int32Array; lists: number[][]; dominant: number[] }, model: PaletteModel, w: number, h: number): { region: Int32Array; lists: number[][]; dominant: number[]; detail: boolean[] } {
  const { region, lists, dominant } = seg
  const rampOfRegion = dominant.map((v) => model.rampOf[v]!)
  const target = lists.map((_, id) => id)
  const isDetail = lists.map(() => false)
  const find = (id: number): number => (target[id] === id ? id : (target[id] = find(target[id]!)))
  // Smallest first, so islands inside islands end up in the big form.
  const order = lists.map((_, id) => id).sort((a, b) => lists[a]!.length - lists[b]!.length)
  for (const id of order) {
    const around = new Map<number, number>()
    let border = 0
    for (const p of lists[id]!) {
      const px = p % w
      const py = (p - px) / w
      for (const [dx, dy] of N4) {
        const nx = px + dx
        const ny = py + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = region[ny * w + nx]!
        if (q === id) continue
        border++
        if (q >= 0) around.set(find(q), (around.get(find(q)) ?? 0) + 1)
      }
    }
    const best = [...around.entries()].sort((a, b) => b[1] - a[1])[0]
    if (!best || best[0] === id) continue
    const host = best[0]
    const sameRamp = model.rampOf[dominant[id]!] === rampOfRegion[host]
    // Details far in lightness from the form (a mouth, a pupil) stay their own region even in the same ramp.
    const thin = !lists[id]!.some((p) => { const set = new Set(lists[id]); return set.has(p + 1) && set.has(p + w) && set.has(p + w + 1) && p % w < w - 1 })
    // ...when thin, enclosed by the form and far from its tone; a shadow band reaching the edge is shading.
    const enclosed = best[1] >= border * 0.95
    const similar = !(thin && enclosed && Math.abs(model.light[dominant[id]!]! - model.light[dominant[host]!]!) >= 0.3)
    if (sameRamp && similar && best[1] >= border * 0.5 && lists[id]!.length < lists[host]!.length * 0.5) target[id] = host
    // A small enclosed feature far in tone from the form around it (a mouth, a pupil, a button) is kept as drawn.
    else if (enclosed && lists[id]!.length <= Math.max(8, lists[host]!.length * 0.05) && Math.abs(model.light[dominant[id]!]! - model.light[dominant[host]!]!) >= 0.2) isDetail[id] = true
  }
  const ids = new Map<number, number>()
  const outLists: number[][] = []
  const outDominant: number[] = []
  const outDetail: boolean[] = []
  lists.forEach((list, id) => {
    const root = find(id)
    let nid = ids.get(root)
    if (nid === undefined) {
      nid = outLists.length
      ids.set(root, nid)
      outLists.push([])
      outDominant.push(dominant[root]!)
      outDetail.push(isDetail[root]!)
    }
    outLists[nid]!.push(...list)
    for (const p of list) region[p] = nid
  })
  return { region, lists: outLists, dominant: outDominant, detail: outDetail }
}

/** True when the value's ramp can shade it: 3+ steps and the steps next to it stay within 40° of its hue. */
export function rampCoherent(model: PaletteModel, v: number): boolean {
  const ramp = model.ramps[model.rampOf[v]!]
  if (!ramp || ramp.length < 3) return false
  const p = model.posOf[v]!
  const c = model.colors[v]!
  const [, C0, h0] = rgbToOklch(c[0], c[1], c[2])
  for (const k of [p - 1, p + 1]) {
    const u = ramp[k]
    if (u === undefined) continue
    const cu = model.colors[u]!
    const [, C1, h1] = rgbToOklch(cu[0], cu[1], cu[2])
    if (C0 > 0.04 && C1 > 0.04 && Math.abs(((h1 - h0 + 540) % 360) - 180) > 40) return false
  }
  return true
}

function norm2(v: [number, number]): [number, number] {
  const l = Math.hypot(v[0], v[1]) || 1
  return [v[0] / l, v[1] / l]
}

function norm3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/**
 * Makes sure every used color sits in a ramp of at least `minSteps` tones.
 * Colors without one get a hue-shifted ramp built around them (new colors
 * reuse near-identical palette entries). Grays, near-black and near-white
 * are left alone. Returns new palette entries and ramps (unchanged input
 * when nothing was missing).
 */
export function ensureRampsFor(
  palette: readonly { name: string; color: Rgba; key?: string }[],
  ramps: readonly { name: string; colors: number[] }[],
  used: Iterable<number>,
  model: PaletteModel,
  options: { minSteps?: number; steps?: number; force?: Iterable<number> } = {},
): { palette: { name: string; color: Rgba; key?: string }[]; ramps: { name: string; colors: number[] }[]; added: string[] } {
  const minSteps = options.minSteps ?? 4
  const outPalette = palette.map((p) => ({ ...p }))
  const outRamps = ramps.map((r) => ({ ...r, colors: [...r.colors] }))
  const added: string[] = []
  const inRamp = new Map<number, number>()
  outRamps.forEach((r, k) => r.colors.forEach((v) => inRamp.set(v, k)))
  const findOrAdd = (c: Rgba, name: string): number => {
    let best = -1
    let bestD = 0.03
    outPalette.forEach((p, k) => {
      const dd = colorDistance(p.color, c)
      if (dd < bestD) {
        bestD = dd
        best = k + 1
      }
    })
    if (best > 0) return best
    if (outPalette.length >= 255) return -1
    outPalette.push({ name, color: [c[0], c[1], c[2], 255] })
    added.push(name)
    return outPalette.length
  }
  const done = new Set<number>()
  const force = new Set(options.force ?? [])
  for (const v of [...force, ...used]) {
    if (done.has(v) || !model.colors[v]) continue
    done.add(v)
    const c = model.colors[v]!
    const [L, C] = rgbToOklch(c[0], c[1], c[2])
    if (C < 0.03 && (L < 0.25 || L > 0.9)) continue
    if (v === model.darkest) continue
    const k = inRamp.get(v)
    if (k !== undefined && outRamps[k]!.colors.length >= minSteps && !force.has(v)) continue
    // Build a ramp with this color as the base (index 2 of 5: two darker, two lighter).
    const steps = options.steps ?? 5
    const baseIndex = L < 0.35 ? 1 : L > 0.8 ? steps - 2 : 2
    const tones = makeRamp(c, { steps, baseIndex })
    const name = palette[v - 1]?.name ?? `c${v}`
    const values = tones.map((t, j) => (j === baseIndex ? v : findOrAdd(t, `${name}-${j < baseIndex ? 'd' : 'l'}${Math.abs(j - baseIndex)}`))).filter((x) => x > 0)
    const uniq = [...new Set(values)]
    if (k !== undefined && !force.has(v)) outRamps[k] = { ...outRamps[k]!, colors: uniq }
    else outRamps.push({ name: `${name}-ramp`, colors: uniq })
    uniq.forEach((u) => inRamp.set(u, k !== undefined && !force.has(v) ? k : outRamps.length - 1))
  }
  // A value may only be in one ramp: drop it from earlier ramps when a later one claims it.
  const owner = new Map<number, number>()
  outRamps.forEach((r, k) => r.colors.forEach((u) => owner.set(u, k)))
  // Extra ramp settings (a color cycle) stay with their ramp.
  const finalRamps = outRamps.map((r, k) => ({ ...r, colors: r.colors.filter((u) => owner.get(u) === k) })).filter((r) => r.colors.length)
  return { palette: outPalette, ramps: finalRamps, added }
}

/**
 * Colors that need a new ramp before polishing: the most used color of each
 * material region when its ramp is too short or jumps hue next to it.
 */
export function polishRampsNeeded(r: Raster, model: PaletteModel, keep: readonly number[] = []): number[] {
  // Colors outside the document's ramps get ramps too when they cover a region (only given colors are kept).
  const k = new Set(keep)
  const seg = segmentMaterials(r, model, (i) => !k.has(r.data[i]!) && !isOutlineValue(model, r.data[i]!))
  const out = new Set<number>()
  seg.dominant.forEach((v, id) => {
    if (seg.lists[id]!.length >= 6 && !rampCoherent(model, v)) out.add(v)
  })
  return [...out]
}

/** Ramp tuning (P4/P5): keeps each step's lightness, adds hue shift (cool shadows, warm lights) and evens the steps. */
export function tuneRampColors(colors: readonly Rgba[], options: { hueShift?: number; even?: boolean } = {}): Rgba[] {
  const lch = colors.map((c) => rgbToOklch(c[0], c[1], c[2]))
  const order = lch.map((v, i) => [v[0], i] as const).sort((a, b) => a[0] - b[0]).map(([, i]) => i)
  const n = colors.length
  if (n < 2) return [...colors]
  const sorted = order.map((i) => lch[i]!)
  const L0 = sorted[0]![0]
  const L1 = sorted[n - 1]![0]
  const mid = Math.floor((n - 1) / 2)
  const baseHue = sorted[mid]![2]
  const shift = options.hueShift ?? 30
  // Shadows rotate toward 280° (blue-violet), lights toward 90° (yellow).
  const toward = (h: number, target: number, t: number) => {
    const d = ((target - h + 540) % 360) - 180
    return (h + d * t + 360) % 360
  }
  const out: Rgba[] = new Array(n)
  sorted.forEach(([L, C, hue], k) => {
    const Lt = options.even === false ? L : L0 + ((L1 - L0) * k) / (n - 1)
    const rel = (k - mid) / Math.max(1, n - 1 - mid, mid)
    const amount = Math.min(1, Math.abs(rel)) * (shift / 90)
    const h = C < 0.03 ? hue : rel < 0 ? toward(baseHue, 280, amount) : toward(baseHue, 90, amount)
    const rgb = oklch(Lt, C, h)
    out[order[k]!] = [rgb[0], rgb[1], rgb[2], colors[order[k]!]![3]]
  })
  return out
}


/** Pixels per region id (for tests and previews). */
export function regionCount(r: Raster): number {
  return components(r).size.length
}

export { distanceToEdge }

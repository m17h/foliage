/**
 * Pixel art drawn big back to real pixels: a benchmark on known sprites
 * degraded the way image generators and resizing do (drift, blur, noise,
 * JPEG, non-square cells, glow and gradient backdrops, full-bleed tiles),
 * the owner's real AI image, and pictures that must not be taken for pixel
 * art.
 *
 * The default run is a fast subset. The full sweep (every sprite x every
 * degradation, with a table) runs with:
 *   PIXEL_GRID_BENCH=1 npx vitest run src/shared/pixel/grid-recovery.test.ts
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { degrade, jpegLike, recoveryScore, type Degradation, type Img } from './__fixtures__/grid/degrade'
import { fitPixelGrid } from './grid-recovery'
import { decodePng } from './png'
import { autoPixelize, detectPixelGrid, recoverPixelArt } from './reference'

const DIR = 'src/shared/pixel/__fixtures__/grid/'
const BENCH = !!process.env.PIXEL_GRID_BENCH

const loaded = new Map<string, Img>()

/** A fixture, decoded once (the same image object, so its grid fit is reused too). */
function load(name: string): Img {
  const hit = loaded.get(name)
  if (hit) return hit
  const img = decode(name)
  loaded.set(name, img)
  return img
}

function decode(name: string): Img {
  const img = decodePng(new Uint8Array(readFileSync(DIR + name)))
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }
}

const LIGHT: [number, number, number] = [235, 232, 226]
const DARK: [number, number, number] = [12, 8, 20]

const DEGRADATIONS: Record<string, Degradation> = {
  'clean x8': { scale: 8, drift: 0, blur: 0, noise: 0, backdrop: LIGHT },
  'x7.3 blurred': { scale: 7.3, drift: 0, blur: 1, noise: 10, backdrop: LIGHT },
  'x11.37 drift 1.5': { scale: 11.37, drift: 1.5, blur: 2, noise: 14, backdrop: LIGHT },
  'x11.37 drift 3': { scale: 11.37, drift: 3, blur: 2, noise: 14, backdrop: LIGHT },
  'x9.6 drift 5': { scale: 9.6, drift: 5, blur: 2, noise: 14, backdrop: LIGHT },
  'x16.3 drift 6 dark': { scale: 16.3, drift: 6, blur: 3, noise: 18, backdrop: DARK },
  'x5.4 drift 2 dark': { scale: 5.4, drift: 2, blur: 1, noise: 10, backdrop: DARK },
  'jpeg q55 x9.1': { scale: 9.1, drift: 1, blur: 1, noise: 6, backdrop: LIGHT, jpeg: 55 },
  'jpeg q40 x13 dark': { scale: 13, drift: 3, blur: 2, noise: 8, backdrop: DARK, jpeg: 40 },
  'non-square 9.2x10.4': { scale: 9.2, scaleY: 10.4, drift: 1.5, blur: 1, noise: 10, backdrop: LIGHT },
  'glow, gradient': { scale: 12.4, drift: 2, blur: 2, noise: 10, backdrop: [20, 14, 40], backdrop2: [60, 30, 70], glow: 0.35 },
}

/** Recovery the way the studio does it: grid, colors, backdrop removed. */
function recover(img: Img, opaque = false): Img | null {
  const r = recoverPixelArt(img, { removeBackground: !opaque })
  if (!r) return null
  // Score against the whole grid (the crop drops the margin, which the alignment search allows for).
  return r.image
}

/** The fast subset: every kind of degradation once, on different sprites. */
const SUBSET: [string, string, number?][] = [
  ['dragon-a-idle.png', 'x7.3 blurred'],
  ['dragon-b-attack.png', 'x11.37 drift 3'],
  ['dragon-a-attack.png', 'x9.6 drift 5'],
  ['dragon-b-attack.png', 'x5.4 drift 2 dark'],
  ['dragon-boxed.png', 'jpeg q55 x9.1'],
  ['dragon-a-idle.png', 'non-square 9.2x10.4'],
  ['dragon-a-attack.png', 'glow, gradient'],
  ['hero.png', 'x11.37 drift 3', 1.4],
  ['gem.png', 'x7.3 blurred', 1.6],
  ['platform.png', 'x5.4 drift 2 dark', 1.6],
]

describe('pixel art drawn big', () => {
  it('recovers sprites through drift, blur, noise, compression, uneven cells, glow and dark backdrops', () => {
    const scores: number[] = []
    for (const [name, deg, mul] of SUBSET) {
      const truth = load(name)
      const d = DEGRADATIONS[deg]!
      const img = degrade(truth, { ...d, scale: d.scale * (mul ?? 1), scaleY: d.scaleY ? d.scaleY * (mul ?? 1) : undefined })
      const s = recoveryScore(recover(img), truth)
      scores.push(s)
      expect(s, `${name} / ${deg}`).toBeGreaterThan(0.85)
    }
    // Before this recovery: 23% on the same kind of cases, 0% on every one with drift.
    expect(scores.reduce((a, b) => a + b, 0) / scores.length).toBeGreaterThan(0.94)
  })

  it('recovers a full-bleed texture tile (no backdrop)', () => {
    const truth = load('ground-tile.png')
    const img = degrade(truth, { ...DEGRADATIONS['x11.37 drift 3']!, margin: 0 })
    expect(recoveryScore(recover(img, true), truth)).toBeGreaterThan(0.8)
  })

  it('turns the owner\'s AI wizard into a 46x46 sprite that keeps its black face, both eyes and the staff', () => {
    const img = load('ai-wizard.png')
    const r = recoverPixelArt(img)!
    expect(r).not.toBeNull()
    expect(Math.abs(r.grid.columns - 46)).toBeLessThanOrEqual(1)
    expect(Math.abs(r.grid.rows - 46)).toBeLessThanOrEqual(1)
    expect(r.grid.cellW).toBeGreaterThan(25.5)
    expect(r.grid.cellW).toBeLessThan(28.5)
    const { width: w, height: h, data } = r.image
    const px = (x: number, y: number) => Array.from(data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4))
    // Eyes: two separate red pixel groups, with opaque near-black face between them.
    const reds: [number, number][] = []
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [R, G, B, A] = px(x, y)
      if (A! >= 128 && R! > 170 && G! < 70 && B! < 70) reds.push([x, y])
    }
    const eyesY = reds.filter(([, y]) => y < h * 0.4)
    expect(eyesY.length).toBeGreaterThanOrEqual(2)
    const left = Math.min(...eyesY.map(([x]) => x))
    const right = Math.max(...eyesY.map(([x]) => x))
    expect(right - left).toBeGreaterThanOrEqual(3)
    const between = px(Math.round((left + right) / 2), eyesY[0]![1])
    expect(between[3]).toBe(255)
    expect(between[0]! + between[1]! + between[2]!).toBeLessThan(90)
    // The backdrop is gone around the subject.
    expect(data[3]).toBe(0)
    expect(r.background.removed).toBeGreaterThan(500)
    // The staff (brown, right of the body) runs down without a break of more than one pixel.
    const staffRows = new Set<number>()
    for (let y = 0; y < h; y++) for (let x = Math.floor(w * 0.7); x < w; x++) {
      const [R, G, B, A] = px(x, y)
      if (A! >= 128 && R! > 90 && R! < 200 && G! > 40 && G! < 110 && B! < 80 && R! > G! * 1.25) staffRows.add(y)
    }
    const rows = [...staffRows].sort((a, b) => a - b).filter((y) => y > h * 0.35)
    let gap = 0
    for (let i = 1; i < rows.length; i++) gap = Math.max(gap, rows[i]! - rows[i - 1]!)
    expect(rows.length).toBeGreaterThan(h * 0.4)
    expect(gap).toBeLessThanOrEqual(2)
    // Doubtful pixels are listed, but they are the exception.
    expect(r.doubtful.length).toBeGreaterThan(0)
    expect(r.doubtful.length).toBeLessThan(w * h * 0.15)
  })

  it('places the recovered wizard 1:1 on a canvas that holds it and marks the doubtful pixels there', () => {
    const img = load('ai-wizard.png')
    const r = autoPixelize(img, { width: 48, height: 48 })
    expect(r.recovery).not.toBeNull()
    expect(r.notes.join(' ')).toMatch(/drawn big/)
    expect(r.placement.width).toBe(r.recovery!.image.width)
    expect(r.doubtful.length).toBe(r.recovery!.doubtful.length)
    for (const d of r.doubtful) expect(r.raster.data[d.y * 48 + d.x]).toBeGreaterThan(0)
  })

  it('says no to pictures that are not pixel art', () => {
    const notPixelArt: [string, Img][] = [
      ['3D render', load('not-render.png')],
      ['photo', load('not-photo.png')],
      ['photo, JPEG', jpeg(load('not-photo.png'), 30)],
      ['painting', painting(1)],
      ['flat vector shapes', vectorShapes(3)],
      ['1:1 sprite', load('dragon-a-idle.png')],
      ['1:1 tile', load('ground-tile.png')],
      ['1:1 strip of sprites', strip()],
    ]
    for (const [name, img] of notPixelArt) {
      expect(fitPixelGrid(img), name).toBeNull()
      expect(detectPixelGrid(img), name).toBeNull()
    }
  })

  it('takes a given pixel size, even when it would not have guessed one', () => {
    const truth = load('dragon-b-attack.png')
    const img = degrade(truth, DEGRADATIONS['x11.37 drift 3']!)
    const auto = recoverPixelArt(img)!
    const forced = recoverPixelArt(img, { cell: 11.37 })!
    expect(Math.abs(forced.grid.cellW - auto.grid.cellW)).toBeLessThan(0.6)
    const coarse = recoverPixelArt(img, { cell: 22.7 })!
    expect(coarse.image.width).toBeLessThan(auto.image.width * 0.6)
    // A forced size on a picture still gives a grid (the person asked for it).
    expect(recoverPixelArt(painting(2), { cell: 12 })).not.toBeNull()
  })

  it('keeps areas in the backdrop color that the subject encloses, and dark outlines on a dark backdrop', () => {
    // A white hood (ring) around a black face, a 1-cell dark-blue outline, all on near-black.
    const S = 24
    const sprite: Img = { width: S, height: S, data: new Uint8ClampedArray(S * S * 4) }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const r = Math.hypot(x - 11.5, y - 11.5)
      const c = r < 5 ? [8, 6, 14, 255] : r < 9 ? [240, 240, 250, 255] : r < 10 ? [30, 34, 60, 255] : [0, 0, 0, 0]
      sprite.data.set(c, (y * S + x) * 4)
    }
    const img = degrade(sprite, { scale: 10, drift: 1, blur: 1, noise: 6, backdrop: [10, 8, 16] })
    const r = recoverPixelArt(img)!
    expect(r).not.toBeNull()
    const { width: w, data } = r.image
    const at = (x: number, y: number) => data[(y * w + x) * 4 + 3]
    const cx = Math.floor(w / 2)
    const cy = Math.floor(r.image.height / 2)
    // The face (backdrop color, enclosed) stays.
    expect(at(cx, cy)).toBe(255)
    // The outline ring stays: the sprite is as wide as the outline (19-20 px), not the white ring (17-18).
    expect(w).toBeGreaterThanOrEqual(19)
    // Outside is transparent.
    expect(at(0, 0)).toBe(0)
    // ...and is reported, as it could be a hole.
    expect(r.background.kept.some((k) => k.rect.x <= cx && k.rect.x + k.rect.w > cx && k.rect.y <= cy && k.rect.y + k.rect.h > cy)).toBe(true)
  })

  it.skipIf(!BENCH)('full sweep: every sprite through every degradation', { timeout: 600_000 }, () => {
    const sprites: [string, number][] = [
      ['dragon-a-idle.png', 1], ['dragon-a-attack.png', 1], ['dragon-b-attack.png', 1], ['dragon-boxed.png', 1],
      ['hero.png', 1.6], ['gem.png', 1.6], ['platform.png', 1.6],
    ]
    const rows: string[] = []
    let total = 0
    let n = 0
    for (const [deg, d] of Object.entries(DEGRADATIONS)) {
      for (const [name, mul] of sprites) {
        const truth = load(name)
        const img = degrade(truth, { ...d, scale: d.scale * mul, scaleY: d.scaleY ? d.scaleY * mul : undefined })
        const t0 = performance.now()
        const s = recoveryScore(recover(img), truth)
        rows.push(`${deg.padEnd(22)} ${name.padEnd(22)} ${(s * 100).toFixed(1).padStart(5)}%  ${Math.round(performance.now() - t0)} ms`)
        total += s
        n++
      }
    }
    const tile = load('ground-tile.png')
    for (const deg of ['x7.3 blurred', 'x11.37 drift 3', 'jpeg q55 x9.1']) {
      const s = recoveryScore(recover(degrade(tile, { ...DEGRADATIONS[deg]!, margin: 0 }), true), tile)
      rows.push(`${deg.padEnd(22)} ${'ground-tile.png'.padEnd(22)} ${(s * 100).toFixed(1).padStart(5)}%`)
      total += s
      n++
    }
    console.log(`${rows.join('\n')}\nMEAN ${((total / n) * 100).toFixed(1)}% over ${n} cases`)
    expect(total / n).toBeGreaterThan(0.93)
  })
})

function jpeg(img: Img, quality: number): Img {
  const data = new Uint8ClampedArray(img.data)
  jpegLike(data, img.width, img.height, quality)
  return { ...img, data }
}

/** Smooth value blobs on a canvas color: a "painting". */
function painting(seed: number): Img {
  let s = seed
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  const W = 300
  const d = new Uint8ClampedArray(W * W * 4)
  const blobs = Array.from({ length: 50 }, () => ({ x: rnd() * W, y: rnd() * W, r: 10 + rnd() * 50, c: [rnd() * 255, rnd() * 255, rnd() * 255] }))
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const c = [200, 190, 170]
    for (const b of blobs) {
      const t = Math.max(0, 1 - Math.hypot(x - b.x, y - b.y) / b.r)
      const a = t * t * (3 - 2 * t) * 0.8
      for (let i = 0; i < 3; i++) c[i] = c[i]! * (1 - a) + b.c[i]! * a
    }
    d.set([...c.map((v) => v + (rnd() - 0.5) * 6), 255], (y * W + x) * 4)
  }
  return { width: W, height: W, data: d }
}

/** Flat polygons and circles, anti-aliased: a vector illustration. */
function vectorShapes(seed: number): Img {
  let s = seed
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  const W = 300
  const shapes = Array.from({ length: 18 }, () => ({ circle: rnd() < 0.5, x: rnd() * W, y: rnd() * W, r: 15 + rnd() * 60, a: rnd() * Math.PI, n: 3 + Math.floor(rnd() * 4), c: [rnd() * 255, rnd() * 255, rnd() * 255] }))
  const inside = (sh: (typeof shapes)[number], x: number, y: number) => {
    const dx = x - sh.x
    const dy = y - sh.y
    if (sh.circle) return dx * dx + dy * dy < sh.r * sh.r
    const seg = (2 * Math.PI) / sh.n
    const t = ((((Math.atan2(dy, dx) - sh.a) % seg) + seg) % seg) - seg / 2
    return Math.hypot(dx, dy) * Math.cos(t) < sh.r * Math.cos(seg / 2)
  }
  const d = new Uint8ClampedArray(W * W * 4)
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const acc = [0, 0, 0]
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      let c = [245, 240, 230]
      for (const sh of shapes) if (inside(sh, x + i / 3, y + j / 3)) c = sh.c
      for (let k = 0; k < 3; k++) acc[k]! += c[k]! / 9
    }
    d.set([...acc, 255], (y * W + x) * 4)
  }
  return { width: W, height: W, data: d }
}

/** Foliage's own sprites side by side at 1:1 (already real pixel art). */
function strip(): Img {
  const parts = ['dragon-a-idle.png', 'dragon-b-attack.png', 'hero.png', 'platform.png'].map(load)
  const W = parts.reduce((s, p) => s + p.width, 0)
  const H = Math.max(...parts.map((p) => p.height))
  const d = new Uint8ClampedArray(W * H * 4)
  let ox = 0
  for (const p of parts) {
    for (let y = 0; y < p.height; y++) d.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), (y * W + ox) * 4)
    ox += p.width
  }
  return { width: W, height: H, data: d }
}

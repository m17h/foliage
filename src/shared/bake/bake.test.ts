import { describe, expect, it } from 'vitest'
import { parseSpriteSheet, SPRITE_DIRECTIONS } from '../sprite'
import { rgbToOklch } from '../pixel/color'
import {
  bakeDirections,
  bakeOutputPaths,
  bakeSequence,
  bandOf,
  bandWithHysteresis,
  buildPalette,
  calibrateBands,
  chooseRate,
  clusterColors,
  computeBands,
  countFlicker,
  defaultFrameCount,
  deriveRamp,
  detectThinParts,
  emptyCells,
  freshOutputs,
  makeClassifier,
  mirrorFrame,
  mirrorMismatch,
  packSheet,
  parseBakeRecipe,
  planFrames,
  poseHash,
  recipePathFor,
  repairFlicker,
  resolveBake,
  resolveCells,
  resolveFromRecipe,
  serializeBakeRecipe,
  shadeFrame,
  shouldLoop,
  stylePalette,
  KIND_LINE,
  KIND_OUTLINE,
  type BakeBuffers,
  type Cells,
  type ShadeSettings,
  type ShadedFrame,
} from './index'
import { builtinStyle } from '../pixel/styles'

const settings = (over: Partial<ShadeSettings> = {}): ShadeSettings => ({
  thresholds: [0.3, 0.6],
  hysteresis: 0.06,
  outline: 'auto',
  innerLines: true,
  creases: false,
  highlights: false,
  highlightLight: 0.95,
  lineDepth: 0.05,
  light2d: [-0.7, 0.7],
  ...over,
})

/** Cells with a filled rectangle of class `cls`, part `part`, light `light`, depth `depth`. */
function rectCells(w: number, h: number, rects: { x: number; y: number; w: number; h: number; cls?: number; part?: number; light?: number; depth?: number }[]): Cells {
  const c = emptyCells(w, h)
  for (const r of rects) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const i = y * w + x
        c.cls[i] = r.cls ?? 1
        c.part[i] = r.part ?? 1
        c.light[i] = r.light ?? 0.8
        c.depth[i] = r.depth ?? 5
        c.normal[i * 3 + 2] = 1
        c.rest![i * 3] = x * 0.01
        c.rest![i * 3 + 1] = y * 0.01
      }
    }
  }
  return c
}

const twoClassPalette = (bands = 3) =>
  buildPalette(
    [
      { id: 1, key: '#3a7bd5', base: [58, 123, 213, 255], weight: 0.7, material: 'Cloth', emissive: false },
      { id: 2, key: '#f1c39b', base: [241, 195, 155, 255], weight: 0.3, material: 'Skin', emissive: false },
    ],
    { bands },
  )

describe('recipe', () => {
  it('round-trips with defaults left out', () => {
    const parsed = parseBakeRecipe(JSON.stringify({ model: 'hero.glb', view: 'topdown', directions: 8, shading: 'soft', colors: { '#2fa7a0': { becomes: '#3366cc' } } }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.recipe.outline).toBeUndefined()
    expect(parsed.recipe.innerLines).toBe(true)
    const text = serializeBakeRecipe(parsed.recipe)
    expect(text).not.toContain('innerLines')
    expect(text).toContain('"directions": 8')
    const again = parseBakeRecipe(text)
    expect(again.ok && again.recipe).toEqual(parsed.recipe)
  })

  it('rejects unknown fields and bad values with a readable error', () => {
    const bad = parseBakeRecipe(JSON.stringify({ model: 'x.glb', directions: 3, colour: 1 }))
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toMatch(/directions|colour/)
  })

  it('keeps fixes intact', () => {
    const recipe = { model: 'a.glb', fixes: [{ animation: 'Walk', direction: 'down', frame: 2, pose: 'abc', pixels: [[1, 2, '#ff0000'], [3, 4, '']] }] }
    const parsed = parseBakeRecipe(JSON.stringify(recipe))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const back = parseBakeRecipe(serializeBakeRecipe(parsed.recipe))
    expect(back.ok && back.recipe.fixes).toEqual(parsed.recipe.fixes)
  })

  it('resolves paths relative to the recipe and never outside the project', () => {
    expect(resolveFromRecipe('assets/chars/hero-side.bake.json', 'hero.glb')).toBe('assets/chars/hero.glb')
    expect(resolveFromRecipe('assets/chars/hero-side.bake.json', '../models/hero.glb')).toBe('assets/models/hero.glb')
    expect(resolveFromRecipe('assets/chars/hero-side.bake.json', '/models/hero.glb')).toBe('models/hero.glb')
    expect(resolveFromRecipe('a.bake.json', '../../x.glb')).toBeNull()
  })
})

describe('outputs: replace only our own files', () => {
  it('writes beside the recipe and records names on the first bake', () => {
    const taken = new Set(['assets/hero-side.png'])
    const fresh = freshOutputs('assets/hero-side.bake.json', taken)
    expect(fresh).toEqual({ image: 'hero-side 2.png', normalMap: 'hero-side 2.normal.png', sheet: 'hero-side 2.sprite.json' })
    const paths = bakeOutputPaths('assets/hero-side.bake.json', { outputs: fresh })
    expect(paths).toEqual({ image: 'assets/hero-side 2.png', normalMap: 'assets/hero-side 2.normal.png', sheet: 'assets/hero-side 2.sprite.json' })
  })

  it('re-bakes target exactly the recorded files, whatever else exists', () => {
    const paths = bakeOutputPaths('assets/hero-side.bake.json', { outputs: { image: 'hero-side.png', normalMap: 'hero-side.normal.png', sheet: 'hero-side.sprite.json' } })
    expect(Object.values(paths).sort()).toEqual(['assets/hero-side.normal.png', 'assets/hero-side.png', 'assets/hero-side.sprite.json'])
  })

  it('names new recipes after the model and view without collisions', () => {
    expect(recipePathFor('assets/hero.glb', 'side', new Set())).toBe('assets/hero-side.bake.json')
    expect(recipePathFor('assets/hero.glb', 'side', new Set(['assets/hero-side.bake.json']))).toBe('assets/hero-side 2.bake.json')
  })
})

describe('directions follow the sprite sheet contract', () => {
  it('side view is one facing to the right, no direction name', () => {
    expect(bakeDirections('side', 1, true)).toEqual([{ name: '', facing: 90, mirrorOf: null }])
  })

  it('8 directions: five drawn, three mirrored when allowed', () => {
    const dirs = bakeDirections('topdown', 8, true)
    expect(dirs.map((d) => d.name)).toEqual([...SPRITE_DIRECTIONS])
    expect(dirs.filter((d) => d.mirrorOf).map((d) => [d.name, d.mirrorOf])).toEqual([
      ['down-left', 'down-right'],
      ['left', 'right'],
      ['up-left', 'up-right'],
    ])
    expect(dirs.find((d) => d.name === 'right')!.facing).toBe(90)
    expect(dirs.find((d) => d.name === 'up')!.facing).toBe(180)
    expect(bakeDirections('topdown', 8, false).every((d) => !d.mirrorOf)).toBe(true)
  })

  it('isometric 4 uses the diagonals', () => {
    const dirs = bakeDirections('isometric', 4, true)
    expect(dirs.map((d) => d.name).sort()).toEqual(['down-left', 'down-right', 'up-left', 'up-right'])
    expect(dirs.find((d) => d.name === 'down-left')!.mirrorOf).toBe('down-right')
  })
})

describe('colors and ramps', () => {
  it('clusters exact colors, keeps a tiny distinct one (eyes) and merges tiny similar ones (noise)', () => {
    const pack = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b
    const classes = clusterColors(
      [
        { rgb: pack(47, 167, 160), weight: 5000, material: '' },
        { rgb: pack(48, 168, 161), weight: 3, material: '' },
        { rgb: pack(241, 195, 155), weight: 3000, material: '' },
        { rgb: pack(27, 26, 36), weight: 6, material: '' },
      ],
      { maxClasses: 10 },
    )
    expect(classes.map((c) => c.key)).toEqual(['#2fa7a0', '#f1c39b', '#1b1a24'])
    const classify = makeClassifier(classes)
    expect(classify(48, 168, 161)).toBe(1)
    expect(classify(30, 30, 40)).toBe(3)
  })

  it('merges down to the class budget', () => {
    const samples = Array.from({ length: 12 }, (_, i) => ({ rgb: ((i * 20) << 16) | (100 << 8) | (255 - i * 20), weight: 100 + i, material: '' }))
    expect(clusterColors(samples, { maxClasses: 4 }).length).toBe(4)
  })

  it('derives hue-shifted ramps: shadows cooler, highlight warmer, lightness rising', () => {
    const ramp = deriveRamp([200, 60, 50, 255], 3)
    expect(ramp.length).toBe(5)
    const L = ramp.map((c) => rgbToOklch(c[0], c[1], c[2])[0])
    for (let i = 1; i < L.length; i++) expect(L[i]!).toBeGreaterThan(L[i - 1]!)
    expect(ramp[3]).toEqual([200, 60, 50, 255])
  })

  it('maps model colors onto a style\'s nearest ramps', () => {
    const style = builtinStyle('old-school-rpg')!
    const sp = stylePalette(style)!
    expect(sp.ramps.length).toBeGreaterThan(3)
    const palette = buildPalette([{ id: 1, key: '#5a9a40', base: [90, 154, 64, 255], weight: 1, material: '', emissive: false }], { bands: 3, style: sp })
    expect(palette.ramps[0]!.length).toBe(5)
    // Every tone comes from the style palette (or its outline color).
    const styleHex = new Set([...sp.ramps.flat(), ...(sp.outline ? [sp.outline] : [])].map((c) => c.slice(0, 3).join(',')))
    for (const v of palette.ramps[0]!) expect(styleHex.has(palette.colors[v - 1]!.slice(0, 3).join(','))).toBe(true)
  })

  it('honors per-color overrides and emissive', () => {
    const palette = buildPalette([{ id: 1, key: '#3a7bd5', base: [58, 123, 213, 255], weight: 1, material: 'Cloth', emissive: false }], { bands: 2, overrides: { 'material:Cloth': { becomes: '#cc3333', emissive: true } } })
    expect(palette.colors[palette.ramps[0]![2]! - 1]).toEqual([204, 51, 51, 255])
    expect(palette.classes[0]!.emissive).toBe(true)
  })
})

describe('light bands', () => {
  it('calibrates thresholds so the base tone dominates', () => {
    const light = Array.from({ length: 1000 }, (_, i) => i / 1000)
    const t = calibrateBands(light, 3)
    expect(t.length).toBe(2)
    expect(t[0]!).toBeCloseTo(0.18, 1)
    expect(t[1]!).toBeCloseTo(0.5, 1)
  })

  it('hysteresis keeps the previous band near a threshold, and lets go past the margin', () => {
    const t = [0.5]
    expect(bandOf(0.49, t)).toBe(0)
    expect(bandWithHysteresis(0.49, 1, t, 0.06)).toBe(1)
    expect(bandWithHysteresis(0.43, 1, t, 0.06)).toBe(0)
    expect(bandWithHysteresis(0.53, 0, t, 0.06)).toBe(0)
    expect(bandWithHysteresis(0.57, 0, t, 0.06)).toBe(1)
  })

  it('a surface hovering at a threshold does not boil across frames', () => {
    const lights = [0.61, 0.59, 0.61, 0.59, 0.61]
    let prev: { cells: Cells; band: Int8Array } | null = null
    const seen: number[] = []
    for (const L of lights) {
      const cells = rectCells(6, 6, [{ x: 1, y: 1, w: 4, h: 4, light: L }])
      const band = computeBands(cells, [0.3, 0.6], 0.06, prev)
      seen.push(band[2 * 6 + 2]!)
      prev = { cells, band }
    }
    expect(new Set(seen).size).toBe(1)
    // Without hysteresis it flips every frame.
    const raw = lights.map((L) => computeBands(rectCells(6, 6, [{ x: 1, y: 1, w: 4, h: 4, light: L }]), [0.3, 0.6], 0, null)[14]!)
    expect(new Set(raw).size).toBe(2)
  })
})

describe('outlines', () => {
  it('outer outline uses the 4-neighbour kernel: 1 px, no diagonal corners', () => {
    const cells = rectCells(8, 8, [{ x: 2, y: 2, w: 4, h: 4 }])
    const band = computeBands(cells, [0.3, 0.6], 0, null)
    const f = shadeFrame(cells, band, twoClassPalette(), settings())
    const at = (x: number, y: number) => f.kind[y * 8 + x]
    expect(at(1, 2)).toBe(KIND_OUTLINE)
    expect(at(2, 1)).toBe(KIND_OUTLINE)
    expect(at(1, 1)).toBe(0) // corner stays empty
    expect(at(6, 5)).toBe(KIND_OUTLINE)
    // Sel-out: the line tone of the shape's own ramp.
    expect(f.pixels[2 * 8 + 1]).toBe(twoClassPalette().ramps[0]![0])
  })

  it('inner lines go on the farther part only', () => {
    // A near arm (part 2, depth 4) over a far body (part 1, depth 5).
    const cells = rectCells(10, 8, [{ x: 1, y: 1, w: 8, h: 6, part: 1, depth: 5 }, { x: 4, y: 2, w: 2, h: 4, part: 2, depth: 4, cls: 2 }])
    const f = shadeFrame(cells, computeBands(cells, [0.3, 0.6], 0, null), twoClassPalette(), settings())
    expect(f.kind[3 * 10 + 3]).toBe(KIND_LINE) // body pixel left of the arm
    expect(f.kind[3 * 10 + 6]).toBe(KIND_LINE) // body pixel right of the arm
    expect(f.kind[3 * 10 + 4]).not.toBe(KIND_LINE) // the arm keeps its width
    expect(f.kind[3 * 10 + 5]).not.toBe(KIND_LINE)
  })

  it('"dark" uses one outline color; "none" draws none', () => {
    const cells = rectCells(6, 6, [{ x: 2, y: 2, w: 2, h: 2 }])
    const p = twoClassPalette()
    const dark = shadeFrame(cells, computeBands(cells, [0.3, 0.6], 0, null), p, settings({ outline: 'dark' }))
    expect(dark.pixels[2 * 6 + 1]).toBe(p.outline)
    const none = shadeFrame(cells, computeBands(cells, [0.3, 0.6], 0, null), p, settings({ outline: 'none' }))
    expect(none.kind[2 * 6 + 1]).toBe(0)
  })
})

/** Frames whose pixels are given directly (one row strings, digits = values). */
function framesOf(rows: string[][]): ShadedFrame[] {
  return rows.map((frame) => {
    const h = frame.length
    const w = frame[0]!.length
    const pixels = new Uint8Array(w * h)
    frame.forEach((row, y) => [...row].forEach((ch, x) => (pixels[y * w + x] = Number(ch))))
    return { width: w, height: h, pixels, kind: pixels.map((v) => (v ? 1 : 0)), band: new Int8Array(w * h), cls: pixels.slice(), part: pixels.map((v) => (v ? 1 : 0)), normal: new Uint8Array(w * h * 4) }
  })
}

describe('flicker', () => {
  it('detects and repairs a single-pixel A-B-A toggle', () => {
    const frames = framesOf([
      ['1111', '1111'],
      ['1121', '1111'],
      ['1111', '1111'],
    ])
    expect(countFlicker(frames, false)).toBe(1)
    const report = repairFlicker(frames, false)
    expect(report.repaired).toBe(1)
    expect(frames[1]!.pixels[2]).toBe(1)
    expect(countFlicker(frames, false)).toBe(0)
  })

  it('leaves real motion (a larger moving block) alone', () => {
    const frames = framesOf([
      ['11111', '11111', '11111'],
      ['12221', '12221', '11111'],
      ['11111', '11111', '11111'],
    ])
    repairFlicker(frames, false)
    expect(frames[1]!.pixels[1]).toBe(2)
  })

  it('wraps around loops', () => {
    const frames = framesOf([['121'], ['111'], ['111'], ['111']])
    expect(countFlicker(frames, false)).toBe(0)
    expect(countFlicker(frames, true)).toBe(1)
    repairFlicker(frames, true)
    expect(frames[0]!.pixels[1]).toBe(1)
  })

  it('a full sequence bake reports and fixes flicker, applies matching fixes and skips stale ones', () => {
    const palette = twoClassPalette()
    const cells = [0.8, 0.8, 0.8].map(() => rectCells(8, 8, [{ x: 2, y: 2, w: 4, h: 4 }]))
    // One noisy pixel at frame 1.
    cells[1]!.cls[3 * 8 + 3] = 2
    const pose0 = poseHash(cells[0]!)
    const result = bakeSequence(cells, palette, settings(), {
      loop: false,
      fixes: [
        { animation: 'a', direction: '', frame: 0, pose: pose0, pixels: [[0, 0, '#ff00ff']] },
        { animation: 'a', direction: '', frame: 2, pose: 'stale', pixels: [[0, 0, '#ff00ff']] },
      ],
    })
    expect(result.flicker.found).toBeGreaterThan(0)
    expect(result.frames[1]!.pixels[3 * 8 + 3]).toBe(result.frames[0]!.pixels[3 * 8 + 3])
    expect(result.fixesApplied).toBe(1)
    expect(result.fixesStale).toBe(1)
    expect(palette.colors[result.frames[0]!.pixels[0]! - 1]).toEqual([255, 0, 255, 255])
  })
})

describe('key-pose sampling', () => {
  /** A pendulum: slow at the extremes (t = 0, 0.5), fast in the middle. */
  const pendulum = (duration: number) => {
    const step = 1 / 60
    const features = Array.from({ length: Math.round(duration / step) + 1 }, (_, k) => [Math.cos((2 * Math.PI * k * step) / duration)])
    return { step, duration, features }
  }

  it('picks the extremes as keys and holds them longer than in-betweens', () => {
    const plan = planFrames(pendulum(1), 6, true)
    expect(plan.times.length).toBe(6)
    expect(plan.times.some((t) => Math.abs(t - 0) < 0.03 || Math.abs(t - 1) < 0.03)).toBe(true)
    expect(plan.times.some((t) => Math.abs(t - 0.5) < 0.03)).toBe(true)
    const atExtreme = plan.durations[plan.times.findIndex((t) => Math.abs(t - 0.5) < 0.03)]!
    const between = Math.min(...plan.durations)
    expect(atExtreme).toBeGreaterThan(between * 1.3)
  })

  it('loops close: never draws the end, durations add up to the clip', () => {
    const plan = planFrames(pendulum(1.2), 8, true)
    expect(Math.max(...plan.times)).toBeLessThan(1.2 - 1e-6)
    expect(plan.durations.reduce((a, b) => a + b, 0)).toBeCloseTo(1.2, 5)
    const shown = plan.repeats.reduce((a, b) => a + b, 0) / plan.fps
    expect(Math.abs(shown - 1.2) / 1.2).toBeLessThan(0.09)
  })

  it('one-shots show their first and last pose', () => {
    const plan = planFrames(pendulum(1), 5, false)
    expect(plan.times[0]).toBe(0)
    expect(plan.times[plan.times.length - 1]).toBeCloseTo(1, 5)
  })

  it('frame counts follow the action', () => {
    const m = pendulum(1)
    expect(defaultFrameCount('Walk', m)).toBeGreaterThanOrEqual(8)
    expect(defaultFrameCount('Idle', { ...m, features: m.features.map((f) => [f[0]! * 0.01]) })).toBeLessThanOrEqual(4)
    expect(shouldLoop('Run', null)).toBe(true)
    expect(shouldLoop('Jump', null)).toBe(false)
  })

  it('base rates repeat frames to keep holds', () => {
    const { fps, repeats } = chooseRate([0.1, 0.2, 0.1, 0.2])
    expect(fps).toBe(10)
    expect(repeats).toEqual([1, 2, 1, 2])
  })
})

describe('resolve and symmetry', () => {
  /** Synthetic 2x supersampled buffers: a left half of class A (blue) and a right half of class B (skin), part per half. */
  function buffers(w: number, h: number, paint: (x: number, y: number) => [number, number, number, number] | null, S = 2): BakeBuffers {
    const W = w * S
    const H = h * S
    const ids = new Uint8Array(W * H * 4)
    const albedo = new Uint8Array(W * H * 4)
    const lightRest = new Float32Array(W * H * 4)
    const normalDepth = new Float32Array(W * H * 4)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = paint(x / S, y / S)
        if (!p) continue
        const i = y * W + x
        ids[i * 4] = 1
        ids[i * 4 + 1] = p[3]
        ids[i * 4 + 3] = 255
        albedo.set([p[0], p[1], p[2], 255], i * 4)
        lightRest[i * 4] = 0.7
        normalDepth.set([0, 0, 1, 5], i * 4)
      }
    }
    return { width: W, height: H, samples: S, outputWidth: w, outputHeight: h, ids, albedo, lightRest, normalDepth, materials: ['m'], parts: ['a', 'b'] }
  }

  it('votes per cell on (class, part), not averaging colors', () => {
    const b = buffers(4, 4, (x) => (x < 1.6 ? [58, 123, 213, 1] : [241, 195, 155, 2]))
    const classify = makeClassifier(clusterColors([{ rgb: (58 << 16) | (123 << 8) | 213, weight: 1, material: '' }, { rgb: (241 << 16) | (195 << 8) | 155, weight: 1, material: '' }], { maxClasses: 4 }))
    const cells = resolveCells(b, { classify })
    expect([...cells.cls.slice(0, 4)]).toEqual([1, 1, 2, 2])
    expect(cells.part[0]).toBe(1)
    expect(cells.light[0]).toBeCloseTo(0.7)
  })

  it('a thin part keeps its pixels when it barely covers them', () => {
    // A 0.25 px wide vertical blade (part 2) in empty space: 1 of 4 samples per cell.
    const b = buffers(4, 4, (x) => (x >= 1.75 && x < 2 ? [200, 200, 220, 2] : null), 4)
    const classify = () => 1
    expect(resolveCells(b, { classify }).cls.some((c) => c)).toBe(false)
    const thin = new Uint8Array(256)
    thin[2] = 1
    const cells = resolveCells(b, { classify, thin })
    expect(cells.cls.filter((c) => c).length).toBe(4)
  })

  it('detects parts the downsample loses', () => {
    const samples = new Float64Array(256)
    const cells = new Float64Array(256)
    samples[1] = 1600
    cells[1] = 100
    samples[2] = 160
    cells[2] = 2
    const thin = detectThinParts(samples, cells, 4)
    expect(thin[1]).toBe(0)
    expect(thin[2]).toBe(1)
  })

  it('measures mirror symmetry', () => {
    const sym = rectCells(8, 4, [{ x: 2, y: 0, w: 4, h: 4 }])
    expect(mirrorMismatch(sym, sym).mismatch).toBe(0)
    const sword = rectCells(8, 4, [{ x: 2, y: 0, w: 4, h: 4 }, { x: 6, y: 1, w: 2, h: 1, cls: 2 }])
    const r = mirrorMismatch(sword, sword)
    expect(r.mismatch).toBeGreaterThan(0.1)
    expect(r.classes.has(2)).toBe(true)
  })

  it('mirrors frames with the normal map x flipped', () => {
    const f = framesOf([['10']])[0]!
    f.normal.set([200, 128, 255, 255], 0)
    const m = mirrorFrame(f)
    expect(m.pixels[1]).toBe(1)
    expect(m.normal[4]).toBe(55)
  })
})

describe('sheet packing', () => {
  it('writes a valid sprite sheet with directional clips, mirror and holds', () => {
    const frame = { rgba: new Uint8Array(4 * 4 * 4).fill(255), normal: new Uint8Array(4 * 4 * 4) }
    const out = packSheet({
      frameWidth: 4,
      frameHeight: 4,
      pivot: [2, 3],
      pixelsPerUnit: 16,
      sequences: [
        { animation: 'Walk', direction: 'down', frames: [frame, frame], repeats: [2, 1], fps: 12, loop: true },
        { animation: 'Walk', direction: 'right', frames: [frame], repeats: [1], fps: 12, loop: true },
      ],
      directions: ['down', 'right', 'left'],
      mirror: { left: 'right' },
      defaultDirection: 'down',
      image: 'hero.png',
      normalMap: 'hero.normal.png',
    })
    const parsed = parseSpriteSheet(out.text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.sheet.animations['Walk@down']!.frames).toEqual([0, 0, 1])
    expect(parsed.sheet.animations['Walk@right']!.frames).toEqual([2])
    expect(parsed.sheet.animations['Walk']!.frames).toEqual([0, 0, 1])
    expect(parsed.sheet.mirror).toEqual({ left: 'right' })
    expect(parsed.sheet.pivot).toEqual([0.5, 0.25])
    expect(parsed.sheet.filter).toBe('pixel')
    expect(out.width).toBe(8)
    expect(out.height).toBe(8)
  })
})

describe('defaults', () => {
  const hero = { height: 1.9, skinned: true, clips: [{ name: 'Idle', duration: 2 }, { name: 'Walk', duration: 1 }] }
  const project = { sceneMode: '2d' as const, gravity: true, cameraPixelsPerUnit: 16 }
  const recipe = (over: Record<string, unknown> = {}) => {
    const r = parseBakeRecipe(JSON.stringify({ model: 'hero.glb', ...over }))
    if (!r.ok) throw new Error(r.error)
    return r.recipe
  }

  it('a 2D platformer gets a side view, one facing, the character height', () => {
    const r = resolveBake(recipe(), hero, project, null)
    expect(r.view).toBe('side')
    expect(r.directionCount).toBe(1)
    expect(r.heightPx).toBe(40)
    expect(r.renderPixelsPerUnit).toBeCloseTo(40 / 1.9)
    expect(r.sheetPixelsPerUnit).toBe(16)
    expect(r.clips.map((c) => c.clip)).toEqual(['Idle', 'Walk'])
  })

  it('a 2D scene without gravity gets top-down in 4 directions; a style sets its view and size', () => {
    expect(resolveBake(recipe(), hero, { ...project, gravity: false }, null).view).toBe('topdown')
    expect(resolveBake(recipe(), hero, { ...project, gravity: false }, null).directionCount).toBe(4)
    const rpg = resolveBake(recipe(), hero, project, builtinStyle('old-school-rpg')!)
    expect(rpg.view).toBe('topdown')
    expect(rpg.heightPx).toBe(24)
    expect(rpg.outline).toBe('dark')
  })

  it('isometric: one meter is one 32 x 16 tile; props turn 45° and squash to the tile convention', () => {
    const house = { height: 5.4, skinned: false, clips: [] }
    const r = resolveBake(recipe({ view: 'isometric' }), house, project, null)
    expect(r.directionCount).toBe(1)
    expect(r.renderPixelsPerUnit).toBeCloseTo(32 / Math.SQRT2)
    expect(r.facingOffset).toBe(45)
    expect(r.yScale).toBeCloseTo(Math.sqrt(2 / 3))
    // A 1 m wall is 16 px tall: tile height.
    expect(r.renderPixelsPerUnit * Math.cos(Math.PI / 6) * r.yScale).toBeCloseTo(16)
  })

  it('top-down and isometric characters use different cameras', () => {
    const iso = resolveBake(recipe({ view: 'isometric' }), hero, project, null)
    const td = resolveBake(recipe({ view: 'topdown' }), hero, project, null)
    expect(iso.pitch).toBe(30)
    expect(iso.yScale).toBe(1)
    expect(td.pitch).toBe(35)
    // Oblique 3/4: heights back at full size.
    expect(td.yScale * Math.cos((td.pitch * Math.PI) / 180)).toBeCloseTo(1)
  })

  it('small characters get chunky proportions and eyes by default', () => {
    const small = resolveBake(recipe({ height: 24 }), hero, project, null)
    expect(small.chunky).toBe(true)
    expect(small.eyes).toBe(true)
    expect(resolveBake(recipe({ height: 48 }), hero, project, null).chunky).toBe(false)
    expect(small.budget).toBe(12)
  })
})

describe('details and thin parts', () => {
  it('keeps small high-contrast colors (eyes) but not small similar ones', async () => {
    const { detailClasses, THIN_PART_NAMES } = await import('./index')
    const cls = (id: number, base: [number, number, number], weight: number) => ({ id, key: '', base: [...base, 255] as [number, number, number, number], weight, material: '', emissive: false })
    const keep = detailClasses([cls(1, [241, 195, 155], 0.6), cls(2, [27, 26, 36], 0.004), cls(3, [235, 190, 150], 0.004)])
    expect(keep[2]).toBe(1)
    expect(keep[3]).toBe(0)
    expect(THIN_PART_NAMES.test('Sword')).toBe(true)
    expect(THIN_PART_NAMES.test('UpperLeg.L')).toBe(false)
  })

  it('a kept detail wins its cell with a quarter of the samples', () => {
    // 4x supersampled 1x1 cell: 4 of 16 samples are the eye color.
    const S = 4
    const ids = new Uint8Array(S * S * 4)
    const albedo = new Uint8Array(S * S * 4)
    for (let i = 0; i < S * S; i++) {
      ids.set([1, 1, 0, 255], i * 4)
      albedo.set(i < 4 ? [20, 20, 30, 255] : [240, 190, 150, 255], i * 4)
    }
    const b: BakeBuffers = { width: S, height: S, samples: S, outputWidth: 1, outputHeight: 1, ids, albedo, lightRest: null, normalDepth: null, materials: ['m'], parts: ['head'] }
    const classify = (r: number) => (r < 100 ? 2 : 1)
    expect(resolveCells(b, { classify }).cls[0]).toBe(1)
    const keep = new Uint8Array(256)
    keep[2] = 1
    expect(resolveCells(b, { classify, keep }).cls[0]).toBe(2)
  })
})

describe('second pass: drawn, not rendered', () => {
  it('small islands of a color take the color around them; kept details stay', async () => {
    const { cleanIslands } = await import('./index')
    const cells = rectCells(8, 8, [{ x: 0, y: 0, w: 8, h: 8, cls: 1 }, { x: 3, y: 3, w: 2, h: 1, cls: 2 }, { x: 6, y: 6, w: 1, h: 1, cls: 3 }])
    const keep = new Uint8Array(256)
    keep[3] = 1
    expect(cleanIslands(cells, 3, keep)).toBe(2)
    expect(cells.cls[3 * 8 + 3]).toBe(1)
    expect(cells.cls[6 * 8 + 6]).toBe(3)
  })

  it('silhouette spurs go and notches fill', async () => {
    const { smoothSilhouette } = await import('./index')
    const cells = rectCells(8, 8, [{ x: 2, y: 2, w: 4, h: 4 }, { x: 6, y: 3, w: 1, h: 1 }])
    cells.cls[2 * 8 + 3] = 0 // a notch in the top edge
    smoothSilhouette(cells)
    expect(cells.cls[3 * 8 + 6]).toBe(1) // a bump with diagonal support is shape, not a spur: kept
    expect(cells.cls[2 * 8 + 3]).toBe(1)
    const lone = rectCells(8, 8, [{ x: 2, y: 2, w: 4, h: 4 }, { x: 7, y: 7, w: 1, h: 1 }])
    smoothSilhouette(lone)
    expect(lone.cls[7 * 8 + 7]).toBe(0)
  })

  it('form light gives a part a lit side and a shadow side', async () => {
    const { formLight } = await import('./index')
    const cells = rectCells(10, 4, [{ x: 0, y: 0, w: 10, h: 4, light: 0.5 }])
    formLight(cells, [-1, 0], 1)
    expect(cells.light[1 * 10 + 0]!).toBeGreaterThan(cells.light[1 * 10 + 9]!)
  })

  it('one material shares a ramp; two materials do not; small sprites share one line color', () => {
    const cls = (id: number, hex: string, weight: number) => ({ id, key: hex, base: [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255] as [number, number, number, number], weight, material: '', emissive: false })
    const shirt = cls(1, '#3f7f4a', 0.4)
    const panel = cls(2, '#356d3f', 0.1)
    const skin = cls(3, '#f0b48c', 0.3)
    const hair = cls(4, '#d9832f', 0.2)
    const p = buildPalette([shirt, panel, skin, hair], { bands: 3 })
    const shared = (a: number, b: number) => p.ramps[a]!.filter((v) => p.ramps[b]!.includes(v)).length
    expect(shared(0, 1)).toBeGreaterThanOrEqual(3)
    expect(shared(2, 3)).toBeLessThanOrEqual(1)
    const small = buildPalette([shirt, skin, hair], { bands: 2, sharedLine: true })
    expect(new Set(small.ramps.map((r) => r[0])).size).toBe(1)
  })

  it('palette budgets follow size', async () => {
    const { paletteBudget } = await import('./index')
    expect(paletteBudget(24)).toBe(12)
    expect(paletteBudget(32)).toBe(15)
    expect(paletteBudget(48)).toBe(20)
  })

  it('eyes land only on the head; strokes hide behind nearer parts; smears only on fast swings', async () => {
    const { applyOverlay, smearBetween, KIND_EYE, KIND_STROKE } = await import('./index')
    const palette = twoClassPalette()
    const cells = rectCells(12, 12, [{ x: 2, y: 2, w: 6, h: 4, part: 1, depth: 5 }, { x: 2, y: 6, w: 6, h: 4, part: 2, depth: 4 }])
    const frame = shadeFrame(cells, computeBands(cells, [0.3, 0.6], 0, null), palette, settings())
    const head = new Uint8Array(256)
    head[1] = 1
    applyOverlay(frame, cells, { eyes: [{ x: 3.5, y: 3.5 }, { x: 4.2, y: 8.5 }], strokes: [{ x0: 10, y0: 7, x1: 0, y1: 7, d0: 4.5, d1: 4.5, cls: 2, part: 3 }] }, palette, { headParts: head, eye: palette.outline, eyeSize: 1 })
    expect(frame.kind[3 * 12 + 3]).toBe(KIND_EYE)
    expect(frame.kind[8 * 12 + 4]).not.toBe(KIND_EYE) // not on the head part
    expect(frame.kind[7 * 12 + 10]).toBe(KIND_STROKE) // in the open
    expect(frame.kind[7 * 12 + 4]).not.toBe(KIND_STROKE) // behind the nearer part (depth 4 < 4.5)
    const blade = { x0: 0, y0: 0, x1: 10, y1: 0 }
    expect(smearBetween(blade, { x0: 0, y0: 0, x1: 0, y1: 10 }, { seconds: 0.1 })).not.toBeNull()
    expect(smearBetween(blade, { x0: 0, y0: 0, x1: 0, y1: 10 }, { seconds: 1 })).toBeNull()
    expect(smearBetween(blade, { x0: 0, y0: 0, x1: 10, y1: 1 }, { seconds: 0.1 })).toBeNull()
  })

  it('walk speed is written into the sheet', () => {
    const frame = { rgba: new Uint8Array(4 * 4 * 4), normal: new Uint8Array(4 * 4 * 4) }
    const out = packSheet({ frameWidth: 4, frameHeight: 4, pivot: [2, 3], pixelsPerUnit: 16, sequences: [{ animation: 'Walk', direction: '', frames: [frame], repeats: [1], fps: 10, loop: true, speed: 42.5 }], directions: [], mirror: {}, image: 'a.png', normalMap: 'a.normal.png' })
    const parsed = parseSpriteSheet(out.text)
    expect(parsed.ok && parsed.sheet.animations.Walk!.speed).toBe(42.5)
  })
})

describe('files made by a recipe', () => {
  it('finds the recipe of a baked image, normal map or sheet', async () => {
    const { bakeRecipeFor } = await import('./recipe')
    const files = new Set(['art/hero-topdown.bake.json'])
    const has = (p: string) => files.has(p)
    expect(bakeRecipeFor('art/hero-topdown.png', has)).toBe('art/hero-topdown.bake.json')
    expect(bakeRecipeFor('art/hero-topdown.normal.png', has)).toBe('art/hero-topdown.bake.json')
    expect(bakeRecipeFor('art/hero-topdown.sprite.json', has)).toBe('art/hero-topdown.bake.json')
    expect(bakeRecipeFor('art/hero.png', has)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { DEFAULT_TRANSITION, OWN_TRANSITIONS, TRANSITION_KINDS, angleOf, directionOf, fadeTransition, isTransitionSpec, transitionOf } from './format'
import { bayer, coverAt, covered, cssEasing, grain, maskBrightness, maskFor, pictureCover, pixelateBlock, pixelateTint, SHUTTER_STRIPES, shutterCover, TRANSITION_STEPS, type MaskLayout } from './math'

describe('transition format', () => {
  it('reads the old fade exactly as it was: half out, half in, smooth', () => {
    expect(fadeTransition({ seconds: 0.5, color: '#000000' })).toEqual(DEFAULT_TRANSITION)
    expect(fadeTransition({ seconds: 1.2, color: '#ffffff' })).toMatchObject({ kind: 'fade', out: 0.6, in: 0.6, color: '#ffffff', ease: 'smooth' })
  })

  it('reads names, true, seconds, none and options over a base', () => {
    const base = { ...DEFAULT_TRANSITION, color: '#102030', out: 0.4, in: 0.6 }
    expect(transitionOf('iris', base)).toEqual({ ...base, kind: 'iris' })
    expect(transitionOf(true, base)).toEqual(base)
    expect(transitionOf(undefined, base)).toEqual(base)
    expect(transitionOf('none', base)).toBeNull()
    expect(transitionOf(false, base)).toBeNull()
    expect(transitionOf({ kind: 'none' }, base)).toBeNull()
    expect(transitionOf(2, base)).toMatchObject({ out: 1, in: 1 })
    expect(transitionOf({ kind: 'wipe', direction: 'up', edge: 'hard', seconds: 1, in: 0.2, ease: 'steps', color: '#fff', at: 'center' }, base)).toEqual({
      ...base,
      kind: 'wipe',
      angle: 270,
      edge: 'hard',
      out: 0.5,
      in: 0.2,
      ease: 'steps',
      color: '#fff',
      at: 'center',
    })
    expect(transitionOf({ at: { x: 2, y: -1 } }, base)?.at).toEqual({ x: 1, y: 0 })
    expect(transitionOf({ at: 'Door' }, base)?.at).toEqual({ object: 'Door' })
    expect(transitionOf({ at: { id: 'player-1' } }, base)?.at).toEqual({ object: 'player-1' })
  })

  it('says what it did not understand and falls back to a fade', () => {
    const warnings: string[] = []
    expect(transitionOf('swirl', DEFAULT_TRANSITION, (m) => warnings.push(m))?.kind).toBe('fade')
    expect(transitionOf({ kind: 'iris', color: 'red', ease: 'bouncy', direction: 'sideways' }, DEFAULT_TRANSITION, (m) => warnings.push(m))).toMatchObject({ kind: 'iris', color: '#000000', ease: 'smooth' })
    expect(warnings).toHaveLength(4)
  })

  it('keeps times in range and never makes a zero-length transition', () => {
    expect(transitionOf({ out: 99, in: -3 })).toMatchObject({ out: 10, in: 0 })
    expect(transitionOf({ out: 0, in: 0 })).toBeNull()
  })

  it('turns directions into screen angles and back', () => {
    expect(angleOf('right')).toBe(0)
    expect(angleOf('down-left')).toBe(135)
    expect(angleOf(undefined, -90)).toBe(270)
    expect(angleOf('nowhere')).toBeNull()
    expect(directionOf(44)).toBe('down-right')
    expect(directionOf(-90)).toBe('up')
  })

  it('tells a spec from loose input', () => {
    expect(isTransitionSpec(DEFAULT_TRANSITION)).toBe(true)
    expect(isTransitionSpec({ kind: 'iris' })).toBe(false)
    expect(isTransitionSpec({ seconds: 1, color: '#000' })).toBe(false)
  })
})

describe('transition math', () => {
  it('covers 0 → 1 going out and 1 → 0 coming in, for every ease', () => {
    for (const ease of ['smooth', 'linear', 'both', 'steps'] as const) {
      expect(coverAt(ease, 'out', 0)).toBe(0)
      expect(coverAt(ease, 'out', 1)).toBe(1)
      expect(coverAt(ease, 'in', 0)).toBe(1)
      expect(coverAt(ease, 'in', 1)).toBe(0)
      let last = -1
      for (let t = 0; t <= 1.0001; t += 0.05) {
        const p = coverAt(ease, 'out', t)
        expect(p).toBeGreaterThanOrEqual(last - 1e-9)
        last = p
      }
    }
    // Smooth is the CSS ease-in going out (slow start) and ease-out coming in (fast start), as the fade always was.
    expect(coverAt('smooth', 'out', 0.5)).toBeLessThan(0.5)
    expect(coverAt('smooth', 'in', 0.5)).toBeLessThan(0.5)
    expect(cssEasing('smooth', 'out')).toBe('ease-in')
    expect(cssEasing('smooth', 'in')).toBe('ease-out')
    expect(cssEasing('steps', 'out')).toBe(`steps(${TRANSITION_STEPS}, end)`)
    // Steps: only whole steps.
    const steps = new Set(Array.from({ length: 101 }, (_, i) => coverAt('steps', 'out', i / 100)))
    expect(steps.size).toBe(TRANSITION_STEPS + 1)
  })

  it('has ordered and grain patterns strictly between 0 and 1, all 64 Bayer levels once per tile', () => {
    const levels = new Set<number>()
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) levels.add(bayer(x, y))
    expect(levels.size).toBe(64)
    for (const v of levels) expect(v > 0 && v < 1).toBe(true)
    expect(bayer(3, 5)).toBe(bayer(11, 13))
    for (let i = 0; i < 200; i++) {
      const g = grain(i * 7, i * 3)
      expect(g > 0 && g < 1).toBe(true)
    }
  })

  const layout = (over: Partial<MaskLayout> = {}): MaskLayout => ({ w: 40, h: 24, px: 10, py: 12, angle: 0, soft: true, pixel: true, ...over })
  const coverage = (kind: Parameters<typeof maskFor>[0], phase: 'out' | 'in', p: number, L = layout()) => {
    const mask = maskFor(kind, phase, p, L)
    let on = 0
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (covered(mask(x, y), x, y)) on++
    return on / (L.w * L.h)
  }

  it('every kind is clear at 0 and fully covered at 1, in pixel art and smooth views, both ways', () => {
    for (const kind of TRANSITION_KINDS) {
      for (const pixel of [true, false]) {
        for (const soft of [true, false]) {
          for (const phase of ['out', 'in'] as const) {
            for (const angle of [0, 45, 90, 200, 315]) {
              const L = layout({ pixel, soft, angle })
              expect(coverage(kind, phase, 0, L), `${kind} ${phase} ${pixel} ${soft} ${angle} at 0`).toBe(0)
              expect(coverage(kind, phase, 1, L), `${kind} ${phase} ${pixel} ${soft} ${angle} at 1`).toBe(1)
            }
          }
        }
      }
    }
  })

  it('covers more as p rises (dissolve, iris, wipe, shutter)', () => {
    for (const kind of ['dissolve', 'iris', 'wipe', 'shutter'] as const) {
      for (const phase of ['out', 'in'] as const) {
        let last = -1
        for (let p = 0; p <= 1.0001; p += 0.1) {
          const c = coverage(kind, phase, p, layout({ soft: false }))
          expect(c, `${kind} ${phase} ${p}`).toBeGreaterThanOrEqual(last)
          last = c
        }
      }
    }
  })

  it('an iris closes on its point: the point is the last thing showing', () => {
    const L = layout({ soft: false, px: 30.5, py: 8.5 })
    const mask = maskFor('iris', 'out', 0.95, L)
    expect(mask(30, 8)).toBe(0)
    expect(mask(0, 23)).toBe(1)
  })

  it('a wipe to the right covers the left first going out, and uncovers the left first coming in', () => {
    const L = layout({ soft: false, angle: 0 })
    const out = maskFor('wipe', 'out', 0.5, L)
    expect(out(2, 10)).toBe(1)
    expect(out(37, 10)).toBe(0)
    const back = maskFor('wipe', 'in', 0.5, L)
    expect(back(2, 10)).toBe(0)
    expect(back(37, 10)).toBe(1)
  })

  it('a soft edge in pixel art is dithered: no cell is half see-through', () => {
    const L = layout({ soft: true, pixel: true })
    const mask = maskFor('wipe', 'out', 0.5, L)
    const values = new Set<boolean>()
    for (let x = 0; x < L.w; x++) values.add(covered(mask(x, 5), x, 5))
    expect(values).toEqual(new Set([true, false]))
  })

  it('a shutter has its stripes across the view, each filling from its start side', () => {
    const L = layout({ soft: false, w: 160, h: 10, angle: 0 })
    const mask = maskFor('shutter', 'out', 0.5, L)
    let edges = 0
    for (let x = 1; x < L.w; x++) if (mask(x, 0) !== mask(x - 1, 0)) edges++
    expect(edges).toBe(SHUTTER_STRIPES * 2 - 1)
    const one = shutterCover('out', 0.5, false)
    expect(one(0.1)).toBe(1)
    expect(one(0.9)).toBe(0)
    expect(shutterCover('in', 0.5, false)(0.1)).toBe(0)
  })

  it('pixelate blocks grow in whole art pixels and the color closes in at the end', () => {
    expect(pixelateBlock(0, 720, 4)).toBe(4)
    expect(pixelateBlock(1, 720, 4) % 4).toBe(0)
    expect(pixelateBlock(1, 720, 4)).toBeGreaterThan(pixelateBlock(0.5, 720, 4))
    expect(pixelateBlock(0, 720, 0)).toBe(1)
    expect(pixelateTint(0.3)).toBe(0)
    expect(pixelateTint(1)).toBe(1)
  })

  it('a picture covers its dark parts first, at an even pace whatever its shades, clear at 0 and whole at 1', () => {
    // A washed-out picture: only a narrow band of grays, one row of 100 pixels.
    const rgba = new Uint8ClampedArray(400)
    for (let i = 0; i < 100; i++) rgba.set([100 + i / 5, 100 + i / 5, 100 + i / 5, 255], i * 4)
    const values = maskBrightness(rgba)
    const share = (p: number, band = 0) => values.reduce((n, v) => n + pictureCover(p, band)(v), 0) / 100
    expect(share(0)).toBe(0)
    expect(share(1)).toBe(1)
    expect(share(0.5)).toBeGreaterThan(0.4)
    expect(share(0.5)).toBeLessThan(0.6)
    expect(pictureCover(0.3, 0)(values[0]!)).toBe(1)
    expect(pictureCover(0.3, 0)(values[99]!)).toBe(0)
    for (const band of [0, 0.12]) expect(share(0.999, band)).toBeGreaterThan(0.95)
  })
})

describe('transitions of the project’s own', () => {
  it('a picture path or the name of one drawn by code goes wherever a kind does, over the base', () => {
    const base = { ...DEFAULT_TRANSITION, color: '#102030', out: 1 }
    const picture = transitionOf(' art/swirl.png ', base)!
    expect(picture).toMatchObject({ kind: 'picture', picture: 'art/swirl.png', color: '#102030', out: 1 })
    expect(isTransitionSpec(picture)).toBe(true)
    expect(transitionOf({ picture: 'art/a.png', edge: 'hard' }, base)).toMatchObject({ kind: 'picture', picture: 'art/a.png', edge: 'hard' })
    expect(transitionOf({ kind: 'picture', picture: 'art/a.png' }, base)).toMatchObject({ kind: 'picture', picture: 'art/a.png' })
    expect(transitionOf('iris', picture)).not.toHaveProperty('picture')
    const heard: string[] = []
    expect(transitionOf('ink', base, (m) => heard.push(m))?.kind).toBe('fade')
    expect(heard[0]).toContain('game.transition.add')
    OWN_TRANSITIONS.set('ink', () => {})
    try {
      expect(transitionOf('ink', base)).toMatchObject({ kind: 'own', own: 'ink', color: '#102030' })
    } finally {
      OWN_TRANSITIONS.delete('ink')
    }
  })
})

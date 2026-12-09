/**
 * Step 2 of the effects plan: 2D ground (side view and top-down height),
 * beams and object trails, down to the simulation's math.
 */
import { describe, expect, it } from 'vitest'
import { BeamSchema, parseEffect, validateEffect, type EffectDoc } from '@shared/effects/format'
import { BUILTIN_EFFECT_IDS, builtinEffect } from '@shared/effects/library'
import { beamLayout, beamPoints, jagKey } from './beam'
import { flatFloor, ground2dMode, mergeSpans, PlaneGroundCache, type SolidSpans } from './plane'
import { EffectSim, PARTICLE, PARTICLE_STRIDE, RIBBON_STRIDE, type SimFrame } from './sim'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const at = (x: number, y: number, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]
const frame = (over: Partial<SimFrame> = {}): SimFrame => ({ matrix: IDENTITY, windX: 0, windZ: 0, ground: null, ...over })

function effect(input: unknown): EffectDoc {
  const r = validateEffect(input)
  if (!r.ok) throw new Error(r.error)
  return r.doc
}

function run(sim: EffectSim, seconds: number, f: SimFrame | ((t: number) => SimFrame) = frame(), dt = 1 / 60) {
  let t = 0
  for (; t < seconds - 1e-9; t += dt) sim.step(dt, typeof f === 'function' ? f(t) : f)
}

const one = (over: Record<string, unknown> = {}) => ({ rate: 0, bursts: [{ count: 1 }], lifetime: 10, max: 4, speed: 0, ...over })

describe('2D ground: side view', () => {
  it('merges solid spans by height and finds the floor at or below a point', () => {
    expect(Array.from(mergeSpans([0, -2, 3, 2, -1, -5]))).toEqual([3, 2, 0, -5])
    const spans: SolidSpans = (x, _top, _bottom, out) => {
      out.push(0, -10)
      // A platform from x 2 to 4, at height 3..3.5.
      if (x > 2 && x < 4) out.push(3.5, 3)
    }
    const g = new PlaneGroundCache(spans, 20, -20, 0.25)
    expect(g.floor(0, 1)).toBe(0)
    expect(g.floor(3, 5)).toBeCloseTo(3.5)
    expect(g.floor(3, 2)).toBe(0)
    expect(g.solid(3, 3.2)).toBe(true)
    expect(g.solid(3, 2)).toBe(false)
    expect(g.solid(0, -1)).toBe(true)
  })

  it('asks each column once and never more than its budget', () => {
    let asked = 0
    const spans: SolidSpans = (_x, _t, _b, out) => {
      asked++
      out.push(0, -1)
    }
    const g = new PlaneGroundCache(spans, 10, -10, 0.5, 8)
    for (let i = 0; i < 100; i++) g.floor(0.1, 1)
    expect(asked).toBe(1)
    for (let x = 0; x < 40; x += 0.5) g.floor(x, 1)
    expect(asked).toBe(8)
    // Beyond the budget: no ground (falls), never an error.
    expect(g.floor(100, 1)).toBeNull()
  })

  it('lands particles on a platform below them and bounces them off a wall', () => {
    const spans: SolidSpans = (x, _t, _b, out) => {
      out.push(-2, -10)
      if (x > 1 && x < 1.5) out.push(5, -2)
    }
    const plane = new PlaneGroundCache(spans, 20, -20, 1 / 16)
    // Falls straight down onto the floor at -2.
    const fall = new EffectSim(effect({ emitters: [one({ forces: { gravity: 9.8 }, collide: { bounce: 0, friction: 0 } })] }))
    run(fall, 3, frame({ plane }))
    expect(fall.emitters[0]!.data[PARTICLE.Y]!).toBeCloseTo(-2, 3)
    // Thrown right into the wall at x 1: bounces back, never inside it.
    const thrown = new EffectSim(effect({ emitters: [one({ velocity: [6, 0, 0], forces: { gravity: 2 }, collide: { bounce: 0.5, friction: 1 } })] }))
    let maxX = -Infinity
    for (let i = 0; i < 120; i++) {
      thrown.step(1 / 60, frame({ plane }))
      maxX = Math.max(maxX, thrown.emitters[0]!.data[PARTICLE.X]!)
    }
    expect(maxX).toBeLessThanOrEqual(1)
    expect(thrown.emitters[0]!.data[PARTICLE.VX]!).toBeLessThan(0)
  })

  it('dies on the ground with a chain at the spot', () => {
    const sim = new EffectSim(effect({
      emitters: [
        one({ forces: { gravity: 9.8 }, collide: { die: true }, subEmitters: [{ on: 'collide', emitter: 'splash', count: 3 }] }),
        { name: 'splash', rate: 0, lifetime: 5, speed: 0, max: 10 },
      ],
    }))
    run(sim, 2, frame({ plane: flatFloor(-1) }))
    expect(sim.emitters[0]!.count).toBe(0)
    expect(sim.emitters[1]!.count).toBe(3)
    expect(sim.emitters[1]!.data[PARTICLE.Y]!).toBeCloseTo(-1, 2)
  })

  it('lets particles born inside something solid leave it', () => {
    const sim = new EffectSim(effect({ emitters: [one({ velocity: [0, 3, 0], collide: {} })] }))
    run(sim, 0.5, frame({ plane: flatFloor(1) }))
    expect(sim.emitters[0]!.data[PARTICLE.Y]!).toBeGreaterThan(1)
  })
})

describe('2D ground: top-down height', () => {
  it('falls back to the line it started on, wherever it started', () => {
    const sim = new EffectSim(effect({ loop: false, duration: 5, emitters: [one({ max: 10, bursts: [{ count: 6 }], shape: { type: 'box', size: [0, 4, 0] }, velocity: [0, 4, 0], forces: { gravity: 12 }, collide: { bounce: 0, friction: 0 } })] }), { seed: 3 })
    sim.step(1 / 60, frame({ height: true }))
    const e = sim.emitters[0]!
    const lines = Array.from({ length: e.count }, (_, i) => e.data[i * PARTICLE_STRIDE + PARTICLE.FLOOR]!)
    run(sim, 0.2, frame({ height: true }))
    // Up in the air, above its line.
    for (let i = 0; i < e.count; i++) expect(e.data[i * PARTICLE_STRIDE + PARTICLE.Y]!).toBeGreaterThan(lines[i]!)
    run(sim, 2, frame({ height: true }))
    for (let i = 0; i < e.count; i++) expect(e.data[i * PARTICLE_STRIDE + PARTICLE.Y]!).toBeCloseTo(lines[i]!, 3)
    expect(new Set(lines.map((l) => l.toFixed(2))).size).toBeGreaterThan(1)
  })

  it('uses a height only in top-down scenes for effects that hit the ground, unless the file says', () => {
    const lands = effect({ emitters: [one({ collide: {} })] })
    const floats = effect({ emitters: [one()] })
    expect(ground2dMode(lands, true)).toBe('height')
    expect(ground2dMode(lands, false)).toBe('solid')
    expect(ground2dMode(floats, true)).toBe('none')
    expect(ground2dMode({ ...lands, ground2d: { mode: 'none', depth: 0.5 } }, false)).toBe('none')
    expect(ground2dMode({ ...lands, ground2d: { mode: 'solid', depth: 0.5 } }, true)).toBe('solid')
  })
})

describe('beams', () => {
  const beam = BeamSchema.parse({ segments: 12, jag: 0.4, rejag: 10, branches: { count: 2 } })
  const points = (seed: number, key: number, reach = 1) => {
    const layout = beamLayout(beam)
    const pos = new Float32Array(layout.total * 3)
    const along = new Float32Array(layout.total)
    const taper = new Float32Array(layout.total)
    beamPoints(beam, seed, key, [0, 0, 0], [4, 0, 0], reach, 1, pos, along, taper)
    return { pos: Array.from(pos), along: Array.from(along), taper: Array.from(taper), layout }
  }

  it('is the same for the same seed and moment, and jags anew with its key', () => {
    expect(points(5, 3).pos).toEqual(points(5, 3).pos)
    expect(points(5, 3).pos).not.toEqual(points(5, 4).pos)
    expect(points(6, 3).pos).not.toEqual(points(5, 3).pos)
    expect(jagKey(0.25, 10)).toBe(2)
    expect(jagKey(0.25, 0)).toBe(0)
  })

  it('runs from start to target, strays at most its jag, and forks narrow to their tips', () => {
    const { pos, along, taper, layout } = points(9, 1)
    expect(pos.slice(0, 3)).toEqual([0, 0, 0])
    const end = (layout.main - 1) * 3
    expect(pos[end]).toBeCloseTo(4)
    expect(pos[end + 1]).toBeCloseTo(0)
    let most = 0
    for (let i = 0; i < layout.main; i++) most = Math.max(most, Math.hypot(pos[i * 3 + 1]!, pos[i * 3 + 2]!))
    expect(most).toBeGreaterThan(0.1)
    expect(most).toBeLessThanOrEqual(0.4 * Math.SQRT2 + 1e-5)
    expect(along[0]).toBe(0)
    expect(along[layout.main - 1]).toBe(1)
    const tip = layout.main + layout.branchPoints - 1
    expect(taper[layout.main]!).toBeGreaterThan(taper[tip]!)
    expect(taper[tip]).toBe(0)
  })

  it('grows toward its target', () => {
    const { pos, taper, layout } = points(9, 1, 0.5)
    let far = 0
    for (let i = 0; i < layout.main; i++) if (taper[i]! > 0) far = Math.max(far, pos[i * 3]!)
    expect(far).toBeLessThanOrEqual(2.2)
    expect(far).toBeGreaterThan(1.5)
  })

  it('starts at the object and ends at the target or its own point, and lives as particles do', () => {
    const doc = effect({ duration: 1, emitters: [{ name: 'zap', rate: 0, bursts: [{ count: 1 }], lifetime: 0.5, speed: 3, beam: { to: [0, 2, 0] } }] })
    const sim = new EffectSim(doc)
    sim.step(1 / 60, frame({ matrix: at(5, 1) }))
    const e = sim.emitters[0]!
    expect(e.count).toBe(1)
    // Kept in the object's space and still (it moves with the object).
    expect([e.data[PARTICLE.X], e.data[PARTICLE.Y], e.data[PARTICLE.VX]]).toEqual([0, 0, 0])
    const end = [0, 0, 0]
    sim.beamEnd(0, end)
    expect(end).toEqual([5, 3, 0])
    sim.step(1 / 60, frame({ matrix: at(5, 1), target: [9, 9, 9] }))
    sim.beamEnd(0, end)
    expect(end).toEqual([9, 9, 9])
    run(sim, 0.6, frame({ matrix: at(5, 1) }))
    expect(e.count).toBe(0)
  })

  it('fades out quickly when a looping effect is stopped', () => {
    const sim = new EffectSim(effect({ emitters: [{ rate: 0, bursts: [{ count: 1 }], lifetime: 100, max: 1, beam: {} }] }))
    run(sim, 0.5)
    expect(sim.alive).toBe(1)
    sim.stop()
    run(sim, 0.3)
    expect(sim.alive).toBe(0)
  })

  it('starts chained parts where it hits', () => {
    const sim = new EffectSim(effect({
      duration: 1,
      emitters: [
        { name: 'bolt', rate: 0, bursts: [{ count: 1 }], lifetime: 0.3, beam: { to: [3, 0, 0] }, subEmitters: [{ on: 'birth', emitter: 'sparks', count: 4 }] },
        { name: 'sparks', rate: 0, speed: 0, lifetime: 1, max: 10 },
      ],
    }))
    sim.step(1 / 60, frame({ matrix: at(1, 0) }))
    const sparks = sim.emitters[1]!
    expect(sparks.count).toBe(4)
    expect(sparks.data[PARTICLE.X]).toBeCloseTo(4)
  })
})

describe('object trails', () => {
  const trail = (over: Record<string, unknown> = {}) => effect({ emitters: [{ name: 'trail', rate: 0, size: 0.3, color: '#ffffff', opacity: [1, 0], ribbon: { length: 0.3, points: 8, ...over } }] })

  it('records the path while the object moves, a point every length / (points - 1) seconds, and forgets it after its length', () => {
    const sim = new EffectSim(trail())
    run(sim, 0.5, (t) => frame({ matrix: at(t * 10, 0) }))
    const e = sim.emitters[0]!
    expect(e.ribbonCount).toBe(8)
    const r = e.ribbon!
    // Newest first, at the object; older ones behind it.
    expect(r[0]).toBeGreaterThan(r[RIBBON_STRIDE]!)
    expect(r[0]! - r[(e.ribbonCount - 1) * RIBBON_STRIDE]!).toBeGreaterThan(2.5)
    expect(sim.alive).toBe(1)
    // It stops: the trail shrinks into the object within its length.
    run(sim, 0.5, frame({ matrix: at(5, 0) }))
    for (let k = 0; k < e.ribbonCount; k++) expect(r[k * RIBBON_STRIDE]).toBeCloseTo(5, 5)
    sim.stop()
    run(sim, 0.5, frame({ matrix: at(5, 0) }))
    expect(e.ribbonCount).toBe(0)
    expect(sim.finished).toBe(true)
  })

  it('draws only while the object moves at least its minimum speed', () => {
    const slow = new EffectSim(trail({ minSpeed: 5 }))
    run(slow, 0.5, (t) => frame({ matrix: at(t * 2, 0) }))
    expect(slow.emitters[0]!.ribbonCount).toBe(0)
    const fast = new EffectSim(trail({ minSpeed: 5 }))
    run(fast, 0.5, (t) => frame({ matrix: at(t * 12, 0) }))
    expect(fast.emitters[0]!.ribbonCount).toBeGreaterThan(2)
  })

  it('keeps a band to its edge point (a blade), and breaks at a teleport', () => {
    const sim = new EffectSim(trail({ edge: [0, 1, 0] }))
    run(sim, 0.2, (t) => frame({ matrix: at(t * 10, 0) }))
    const e = sim.emitters[0]!
    expect(e.ribbon![4]! - e.ribbon![1]!).toBeCloseTo(1)
    // A teleport starts it over where the object is now (no streak across the screen).
    sim.step(1 / 60, frame({ matrix: at(500, 0) }))
    expect(e.ribbonCount).toBe(2)
    expect(e.ribbon![RIBBON_STRIDE]).toBe(500)
  })
})

describe('format', () => {
  it('opens old files unchanged: the new fields are optional', () => {
    const before = { format: 'foliage.effect', version: 1, emitters: [{ rate: 5 }] }
    const r = parseEffect(JSON.stringify(before))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.doc.ground2d).toBeUndefined()
    expect(r.doc.emitters[0]!.beam).toBeUndefined()
    expect(r.doc.emitters[0]!.ribbon).toBeUndefined()
    for (const id of BUILTIN_EFFECT_IDS) expect(builtinEffect(id)).not.toBeNull()
  })

  it('refuses a part that is both a beam and a trail, or a chain that starts one', () => {
    expect(validateEffect({ format: 'foliage.effect', emitters: [{ beam: {}, ribbon: {} }] }).ok).toBe(false)
    const chained = validateEffect({ format: 'foliage.effect', emitters: [{ name: 'a', subEmitters: [{ emitter: 'b' }] }, { name: 'b', beam: {} }] })
    expect(chained.ok).toBe(false)
  })

  it('warns about a trail that starts invisible', () => {
    const r = validateEffect({ format: 'foliage.effect', emitters: [{ ribbon: {} }] })
    expect(r.ok && r.warnings.some((w) => w.includes('[1, 0]'))).toBe(true)
  })

  it('takes a target on the effect component', async () => {
    const { EffectComponentSchema } = await import('@shared/effects/format')
    expect(EffectComponentSchema.parse({ target: 'Enemy' }).target).toBe('Enemy')
    expect(EffectComponentSchema.parse({ target: [0, 3, 0] }).target).toEqual([0, 3, 0])
    expect(EffectComponentSchema.parse({}).target).toBeUndefined()
  })
})

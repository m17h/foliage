import { describe, expect, it } from 'vitest'
import { RigComposer } from './compose'
import { readRig, serializeRig, type RigDoc, type Vec2 } from './format'
import { restPose } from './evaluate'
import { ChainSim, loopedSpeed, parseSegment, segmentName, stepChain, waveBends } from './chains'
import { flexPoint, flexRaster } from './flex'
import { gaitAt, LegStepper } from './legs'
import { RigMotion, hasMotion, movesLive } from './motion'
import { art, opaqueCount } from './testing'
import type { PixelImage } from './image'

const PAL = { c: '#3b8f86', s: '#f4c9a0', b: '#c8d0e0', r: '#e0473c' }
const SEG = art(['cc', 'cc', 'cc', 'cc'], PAL)
const BODY = art(['bbbbbb', 'bbbbbb', 'bbbbbb', 'bbbbbb'], PAL)
const LEG = art(['s', 's', 's', 's'], PAL)

function rig(raw: Record<string, unknown>): RigDoc {
  const parsed = readRig(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

const lookup = (source: unknown): PixelImage | null => (source === 'body' ? BODY : source === 'leg' ? LEG : source === 'seg' ? SEG : null)

/** A body with a 5-segment tail hanging from its right side. */
function tailRig(chain: Record<string, unknown>, style: 'pixel' | 'smooth' = 'pixel'): RigDoc {
  return rig({
    size: [48, 48],
    origin: [24, 40],
    style,
    parts: [
      { name: 'body', image: 'body', pivot: [3, 4], at: [0, -8], order: 2 },
      { name: 'tail', parent: 'body', image: 'seg', pivot: [1, 0], at: [3, -2], order: 1, chain },
    ],
    animations: { walk: { fps: 10, frames: 8, speed: 40, poses: [{ f: 0, parts: {} }] }, idle: { fps: 10, frames: 10, poses: [{ f: 0, parts: {} }] } },
  })
}

describe('rig chains: file', () => {
  it('reads chains leniently: a number, a mode string, defaults and limits', () => {
    const r = rig({ parts: [{ name: 'a', image: 'seg', chain: 6 }, { name: 'b', image: 'seg', chain: { count: 99, mode: 'wave+hang' } }, { name: 'c', image: 'seg', chain: { count: 3, wave: { amplitude: 500 } } }] })
    expect(r.parts[0]!.chain).toMatchObject({ count: 6, follow: { maxBend: 35 } })
    expect(r.parts[1]!.chain).toMatchObject({ count: 48, wave: { length: 6 }, hang: { gravity: 1 } })
    expect(r.parts[1]!.chain!.follow).toBeUndefined()
    expect(r.parts[2]!.chain!.wave!.amplitude).toBe(60)
  })

  it('reads legs (unknown feet left out) and flex, and writes them back', () => {
    const parsed = readRig({ parts: [{ name: 'body', image: 'body' }, { name: 'thigh', parent: 'body', image: 'leg' }, { name: 'shin', parent: 'thigh', image: 'leg', flex: true }], legs: { feet: ['shin', 'nope'], stride: 5 } })
    if (!parsed.ok) throw new Error()
    expect(parsed.warnings.join(' ')).toContain('no part "nope"')
    expect(parsed.rig.legs).toMatchObject({ feet: ['shin'], stride: 5, lift: 2, ground: 'side' })
    expect(parsed.rig.parts[2]!.flex).toEqual({ soft: 0.35 })
    const again = readRig(JSON.parse(serializeRig(parsed.rig)))
    expect(again.ok && again.rig.legs).toEqual(parsed.rig.legs)
    expect(again.ok && again.rig.parts[2]!.flex).toEqual({ soft: 0.35 })
  })

  it('leaves rigs without the new fields exactly as they were written', () => {
    const plain = rig({ parts: [{ name: 'body', image: 'body' }], animations: { idle: { frames: 2 } } })
    const text = serializeRig(plain)
    expect(text).not.toContain('chain')
    expect(text).not.toContain('legs')
    expect(text).not.toContain('flex')
    expect(hasMotion(plain)).toBe(false)
    expect(movesLive(plain)).toBe(false)
  })

  it('names segments "<part>#<n>"', () => {
    expect(segmentName('tail', 1)).toBe('tail')
    expect(segmentName('tail', 3)).toBe('tail#3')
    expect(parseSegment('tail#3')).toEqual({ base: 'tail', index: 3 })
    expect(parseSegment('tail')).toBeNull()
  })
})

describe('rig chains: drawing', () => {
  it('draws every segment, at whole pixels, owned by the chain part', () => {
    const one = { ...tailRig({ count: 2 }), parts: tailRig({ count: 2 }).parts.map((p) => ({ ...p, chain: undefined })) }
    const five = tailRig({ count: 5 })
    const composer = new RigComposer(lookup as never)
    const a = composer.compose(one, restPose(one))
    const b = composer.compose(five, restPose(five))
    // Each segment overlaps the one before by a row.
    expect(opaqueCount(b.color)).toBe(opaqueCount(a.color) + 4 * 6)
    expect(Object.keys(b.parts)).toEqual(expect.arrayContaining(['tail#2', 'tail#5']))
    // Joints step by the picture's length less a pixel of overlap; pivots keep their fraction.
    expect(b.parts['tail#2']!.pivot[1] - b.parts.tail!.pivot[1]).toBe(3)
    for (const p of Object.values(b.parts)) expect(p.pivot[0] % 1).toBe(0)
    expect(Math.max(...b.owner)).toBe(2)
  })

  it('keeps a plain rig composing as before (no chains, no motion)', () => {
    const plain = rig({ size: [16, 16], parts: [{ name: 'body', image: 'body', at: [0, -4] }], animations: { idle: { frames: 4 } } })
    const composer = new RigComposer(lookup as never)
    const sheet = composer.composeSheet(plain)
    expect(sheet.frameCount).toBe(1)
  })
})

describe('rig chains: motion', () => {
  it('a wave repeats a whole number of times in a loop', () => {
    expect(loopedSpeed(1, 0.8)).toBeCloseTo(1.25)
    expect(loopedSpeed(0.2, 0.8)).toBeCloseTo(1.25)
    const chain = tailRig({ count: 5, wave: { amplitude: 20, length: 4, speed: loopedSpeed(1, 0.8) } }).parts[1]!.chain!
    const a = waveBends(chain, 5, 0)
    const b = waveBends(chain, 5, 0.8)
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6))
    // Stronger at the tip.
    const peak = (i: number) => Math.max(...Array.from({ length: 40 }, (_, k) => Math.abs(waveBends(chain, 5, k / 50)[i]!)))
    expect(peak(4)).toBeGreaterThan(peak(1))
  })

  it('a hanging chain drawn sideways falls down under gravity', () => {
    const sim = new ChainSim()
    const targets: Vec2[] = [0, 1, 2, 3, 4].map((i) => [i * 4, 0])
    let dirs: number[] | null = null
    for (let i = 0; i < 300; i++) dirs = stepChain(sim, { count: 4, hang: { gravity: 1, stiffness: 0.05, damping: 0.4 } }, { targets, dt: 1 / 60, carry: null, gravity: 470 })
    expect(dirs![3]!).toBeGreaterThan(55) // pointing mostly down (90 is straight down)
    expect(sim.y[4]!).toBeGreaterThan(10)
  })

  it('a following chain trails behind as the character moves and keeps its segment lengths', () => {
    const sim = new ChainSim()
    const up: Vec2[] = [0, 1, 2, 3, 4].map((i) => [10, 40 - i * 4])
    for (let i = 0; i < 60; i++) stepChain(sim, { count: 4, follow: { maxBend: 40, straighten: 0 } }, { targets: up, dt: 1 / 60, carry: (x, y) => [x - 2, y], gravity: 0 })
    expect(sim.x[4]!).toBeLessThan(sim.x[0]! - 4)
    for (let k = 2; k <= 4; k++) expect(Math.hypot(sim.x[k]! - sim.x[k - 1]!, sim.y[k]! - sim.y[k - 1]!)).toBeCloseTo(4, 5)
  })

  it('bakes chains into sheets: a walking hanging tail trails, an idle one is still, loops join', () => {
    const r = tailRig({ count: 5, hang: { gravity: 0, stiffness: 0.3, damping: 0.3 } })
    const composer = new RigComposer(lookup as never)
    const walk = composer.animationTicks(r, r.animations.walk!, r.animations)
    const idle = composer.animationTicks(r, r.animations.idle!, r.animations)
    const tip = (pose: (typeof walk.poses)[number]) => composer.place(r, pose)['tail#5']!.pivot
    expect(tip(walk.poses[0]!)[0]).toBeLessThan(tip(idle.poses[0]!)[0] - 2)
    expect(new Set(idle.poses.map((p) => p['tail#3']!.rot)).size).toBe(1)
  })
})

describe('rig legs', () => {
  const legs = { feet: ['a', 'b', 'c', 'd'], stride: 4, lift: 2, stepTime: 0.15, bob: 1, ground: 'side' as const }

  it('planted feet slide back exactly as fast as the ground passes, groups alternate', () => {
    const speed = 30
    const fps = 60
    let checked = 0
    for (let i = 0; i < 120; i++) {
      const a = gaitAt(legs, speed, i / fps, 2)
      const b = gaitAt(legs, speed, (i + 1) / fps, 2)
      for (let f = 0; f < 4; f++) {
        if (a.reach[f]![1] === 0 && b.reach[f]![1] === 0 && b.reach[f]![0] < a.reach[f]![0]) {
          expect(b.reach[f]![0] - a.reach[f]![0]).toBeCloseTo(-speed / fps, 6)
          checked++
        }
      }
      // Never both groups in the air.
      const up = a.reach.map((r) => r[1] < 0)
      expect((up[0] || up[2]) && (up[1] || up[3])).toBe(false)
    }
    expect(checked).toBeGreaterThan(100)
    expect(gaitAt(legs, 0, 1, 2).reach.every((r) => r[0] === 0 && r[1] === 0)).toBe(true)
  })

  it('live feet stay planted in the world, step when too far, and stand on the ground', () => {
    const stepper = new LegStepper(legs)
    const rest: Vec2[] = [[10, 40], [14, 40], [30, 40], [34, 40]]
    let worst = 0
    let moved = 0
    let prev: Vec2[] | null = null
    for (let i = 0; i < 180; i++) {
      const v = 1 // px per step to the right
      const out = stepper.step({ rest, body: 'body' }, { dt: 1 / 60, carry: (x, y) => [x - v, y], ground: (_x, _y) => 42, velocity: [60, 0], paused: false })
      out.reach.forEach((r) => (worst = Math.max(worst, Math.abs(r[0]))))
      if (prev) out.reach.forEach((r, f) => { if (Math.abs(r[0] - (prev![f]![0] - v)) > 1e-6) moved++ })
      prev = out.reach
      if (i > 60) for (const r of out.reach) expect(r[1]).toBeLessThanOrEqual(2 + 1e-6)
    }
    expect(worst).toBeLessThan(legs.stride * 2.5)
    expect(moved).toBeGreaterThan(10)
    // On the ground 2 px below their rest spot when planted.
    const still = stepper.step({ rest, body: 'body' }, { dt: 1, carry: null, ground: () => 42, velocity: [0, 0], paused: false })
    expect(still.reach.some((r) => Math.abs(r[1] - 2) < 1e-6)).toBe(true)
  })

  it('a rig with legs steps live through RigMotion (IK reach on the feet)', () => {
    const r = rig({
      size: [48, 32],
      origin: [24, 32],
      parts: [
        { name: 'body', image: 'body', pivot: [3, 2], at: [0, -10] },
        { name: 'thighA', parent: 'body', image: 'leg', pivot: [0.5, 0], at: [-2, 1] },
        { name: 'shinA', parent: 'thighA', image: 'leg', pivot: [0.5, 0], at: [0, 4] },
        { name: 'thighB', parent: 'body', image: 'leg', pivot: [0.5, 0], at: [2, 1] },
        { name: 'shinB', parent: 'thighB', image: 'leg', pivot: [0.5, 0], at: [0, 4] },
      ],
      legs: { feet: ['shinA', 'shinB'], stride: 3 },
    })
    const composer = new RigComposer(lookup as never)
    const ctx = composer.motionContext(r)
    const motion = new RigMotion()
    let lifted = false
    for (let i = 0; i < 60; i++) {
      const pose = restPose(ctx.expanded.rig)
      motion.step(ctx, pose, { dt: 1 / 60, carry: (x, y) => [x - 1.5, y], velocity: [90, 0] })
      expect(pose.shinA!.reach).not.toBeNull()
      if ((pose.shinA!.reach![1] ?? 0) < 0 || (pose.shinB!.reach![1] ?? 0) < 0) lifted = true
    }
    expect(lifted).toBe(true)
    motion.legsPaused = true
  })
})

describe('rig flex (painted parts that bend)', () => {
  const arm = art(Array.from({ length: 12 }, () => 'bbbb'), PAL)
  const base = { image: arm, pivot: [2, 0] as Vec2, at: [20, 10] as Vec2, matrix: [1, 0, 0, 1] as [number, number, number, number], axis: [0, 1] as Vec2, length: 12, soft: 0.4, child: null, breathe: 0 }

  it('without a bend draws like the rigid part', () => {
    const r = flexRaster({ ...base, parent: { delta: 0, full: false } })!
    let n = 0
    for (let i = 3; i < r.color.length; i += 4) if (r.color[i]! > 128) n++
    expect(n).toBe(48)
  })

  it('bends near the joint only and meets its parent half way', () => {
    const input = { ...base, parent: { delta: 60, full: false } }
    // Far end: the part's own turn (unchanged).
    expect(flexPoint(input, 2, 12)[0]).toBeCloseTo(20, 6)
    // At the joint: turned back half the bend.
    const [x, y] = flexPoint(input, 4, 0)
    const back = (-30 * Math.PI) / 180
    expect(x).toBeCloseTo(20 + 2 * Math.cos(back), 5)
    expect(y).toBeCloseTo(10 + 2 * Math.sin(back), 5)
    // The parent's end turned forward half the child's bend lands on the same spot.
    const parent = { ...base, at: [20, -2] as Vec2, parent: null, child: { joint: [20, 10] as Vec2, delta: 60, t: 1, soft: 0.4 } }
    const [px, py] = flexPoint(parent, 4, 12)
    const fwd = (30 * Math.PI) / 180
    expect(px).toBeCloseTo(20 + 2 * Math.cos(fwd), 5)
    expect(py).toBeCloseTo(10 + 2 * Math.sin(fwd), 5)
  })

  it('a smooth rig with flexing parts composes without holes at a bent joint', () => {
    const r = rig({
      size: [40, 40],
      style: 'smooth',
      outline: 'none',
      normals: 'none',
      parts: [
        { name: 'upper', image: 'arm', pivot: [2, 0], at: [0, -30], flex: true },
        { name: 'lower', parent: 'upper', image: 'arm', pivot: [2, 0], at: [0, 11], flex: true },
      ],
    })
    const composer = new RigComposer(((s: unknown) => (s === 'arm' ? arm : null)) as never)
    const pose = restPose(r)
    pose.lower!.rot = -70
    const bent = composer.compose(r, pose)
    const hinge = composer.compose({ ...r, parts: r.parts.map((p) => ({ ...p, flex: undefined })) }, pose)
    // No pinholes inside the bent limb, and it looks different from a hinge.
    const holes = (img: PixelImage) => {
      let n = 0
      const a = (x: number, y: number) => img.data[(y * img.width + x) * 4 + 3]! > 0
      for (let y = 1; y < img.height - 1; y++) for (let x = 1; x < img.width - 1; x++) if (!a(x, y) && a(x - 1, y) && a(x + 1, y) && a(x, y - 1) && a(x, y + 1)) n++
      return n
    }
    expect(holes(bent.color)).toBe(0)
    expect(Buffer.from(bent.color.data).equals(Buffer.from(hinge.color.data))).toBe(false)
    expect(bent.owner.some((o) => o === 2)).toBe(true)
  })
})

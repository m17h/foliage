/**
 * How high the effect stage holds an effect off its ground. Hits, sparks,
 * pickups and magic play in mid-air in a game (where a blow lands, where a
 * coin floats), spreading every way from their middle: on the stage's floor
 * half of them would be buried. Measured, not listed: the effect is played
 * once (simulation only) and, when a good share of what it draws goes below
 * its middle, it is raised by about that depth. Effects that belong on the
 * ground (they land on it, lie on it, stand on scenery, trail a path or aim
 * beams) stay on it.
 */
import { curveTable, LUT_SIZE } from '@shared/effects/curves'
import type { EffectDoc } from '@shared/effects/format'
import { EffectSim, KIND_PARTICLES, PARTICLE, PARTICLE_STRIDE } from '@runtime/effects/sim'

const lifts = new WeakMap<EffectDoc, number>()

/** Meters to raise the effect at size 1 (0 for effects that belong on the ground). */
export function stageLift(doc: EffectDoc): number {
  const known = lifts.get(doc)
  if (known !== undefined) return known
  const lift = measureLift(doc)
  lifts.set(doc, lift)
  return lift
}

function measureLift(doc: EffectDoc): number {
  if (doc.props.length) return 0
  if (doc.emitters.some((e) => e.ribbon || e.collide || e.render.align === 'ground')) return 0
  // Beams aimed sideways (lasers, lightning) or standing up from the ground (loot beams) stay put; arcs
  // jumping every way out of a hit are judged by their particles.
  const beams = doc.emitters.filter((e) => e.beam)
  if (beams.length && (beams.length === doc.emitters.length || Math.abs(beams[0]!.beam!.to[1]) < Math.hypot(beams[0]!.beam!.to[0], beams[0]!.beam!.to[2]) || beams.every((e) => e.beam!.to[1] > 0))) return 0
  const sim = new EffectSim(doc, { seed: 5 })
  const opacity = doc.emitters.map((e) => curveTable(e.opacity))
  const soft = doc.emitters.map((e) => e.render.soft > 0)
  const frame = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], windX: 0, windZ: 0, ground: null }
  if (doc.prewarm && doc.loop) sim.warm(Math.min(6, doc.duration * 2), frame, 1 / 30)
  // Where particles are (their middles), and how far below that their lower edges reach.
  const ys: number[] = []
  const lows: number[] = []
  const centers: number[] = []
  const span = doc.loop ? Math.min(4, Math.max(1, doc.duration)) : Math.min(4, doc.duration + 0.5)
  const dt = 1 / 30
  for (let t = 0; t < span; t += dt) {
    sim.step(dt, frame)
    sim.emitters.forEach((e, i) => {
      if (e.kind !== KIND_PARTICLES) return
      for (let k = 0; k < e.count; k++) {
        const o = k * PARTICLE_STRIDE
        const life = e.data[o + PARTICLE.LIVED]! / Math.max(1e-6, e.data[o + PARTICLE.LIFE]!)
        if (opacity[i]![Math.min(LUT_SIZE - 1, Math.floor(life * (LUT_SIZE - 1)))]! < 0.15) continue
        // Parts that fade into the ground where they touch it (soft: dust, smoke) are meant to sit on it.
        const y = e.data[o + PARTICLE.Y]!
        const low = y - e.data[o + PARTICLE.SIZE]! * 0.5
        ys.push(soft[i]! ? y : low)
        lows.push(low)
        centers.push(y)
      }
    })
    if (!doc.loop && sim.finished) break
  }
  if (ys.length < 4) return 0
  ys.sort((a, b) => a - b)
  lows.sort((a, b) => a - b)
  centers.sort((a, b) => a - b)
  const at = (values: number[], q: number) => values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  // Most of it above the ground already (a puff, a fire), or raised by its own offsets (a puff at a body's
  // middle): it stands there. Else lift it by how deep it reaches.
  if (at(ys, 0.2) > -0.03 * doc.extent || at(centers, 0.5) > 0.15 * doc.extent) return 0
  const depth = -at(lows, 0.04)
  return Math.round(Math.min(doc.extent * 0.75, Math.max(0, depth + doc.extent * 0.06)) * 20) / 20
}

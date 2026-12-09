/**
 * The quality gate every built-in effect passes (the library's half of the
 * review; the other half is looking at `node scripts/effect-gallery.mjs`):
 *
 *   - it emits (effects that only draw while they move are moved);
 *   - a one-shot is over within its duration and a margin (the starter kit: almost at once);
 *   - its particles stay within its stated size (`extent`), with room for what rises;
 *   - in pixel art each part keeps to the effect's color limit (`pixel.colors`);
 *   - Claude's `check` finds nothing at warning level, smooth or as 2D pixel art;
 *   - it has tags for the picker's search, and an id that never changes;
 *   - its particle peak leaves the scene's budget room for the rest.
 *
 * A new built-in that fails here is fixed, not excused.
 */
import { describe, expect, it } from 'vitest'
import { BUILTIN_EFFECTS, BUILTIN_EFFECT_IDS, builtinEffect, builtinEffectInfos, builtinEffectSource, currentBuiltinId, RENAMED_BUILTINS } from '@shared/effects/library'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { curveTable, LUT_SIZE } from '@shared/effects/curves'
import { effectFiles } from '@shared/effects/picture'
import { EffectSim, KIND_PARTICLES, PARTICLE, PARTICLE_STRIDE, type SimFrame } from '@runtime/effects/sim'
import { effectFindings, measureEffect, type CheckContext } from './effect-check'
import { stageMotionKind } from './stage-time'

/** The starter kit: the game moments every game has, held to a stricter standard. */
const STARTER_KIT = ['coin-pickup', 'hit', 'hurt', 'defeat-puff', 'level-up', 'dash', 'heal', 'power-up', 'jump-dust', 'land-dust', 'menu-sparkle', 'gem-shine']

/** Most particles one effect may have alive at once: a few fit a scene's default budget (2000). */
const PEAK_LIMIT = 400
const DT = 1 / 30
const SPEED = 6

/** Effects whose look is a trail of their own path (or parts that emit per meter) draw only while they move. */
const moves = (doc: EffectDoc) => stageMotionKind(doc) !== null

function frameAt(x: number): SimFrame {
  return { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1], windX: 0, windZ: 0, ground: () => 0 }
}

/** Plays the effect (moving along X when it is a trail of its path) and records where its visible particles go. */
function play(doc: EffectDoc) {
  const sim = new EffectSim(doc, { seed: 3 })
  const opacity = doc.emitters.map((e) => curveTable(e.opacity))
  const xs: number[] = []
  const ys: number[] = []
  const zs: number[] = []
  let drew = 0
  const span = doc.loop ? Math.max(doc.duration * 2, 3) : 30
  for (let t = 0; t < span; t += DT) {
    const x = moves(doc) ? t * SPEED : 0
    sim.step(DT, frameAt(x))
    drew = Math.max(drew, sim.alive)
    sim.emitters.forEach((e, i) => {
      if (e.kind !== KIND_PARTICLES) return
      for (let k = 0; k < e.count; k++) {
        const o = k * PARTICLE_STRIDE
        const life = e.data[o + PARTICLE.LIVED]! / Math.max(1e-6, e.data[o + PARTICLE.LIFE]!)
        if (opacity[i]![Math.min(LUT_SIZE - 1, Math.floor(life * (LUT_SIZE - 1)))]! < 0.15) continue
        // Particles in the object's own space (local) are already relative to it.
        xs.push(e.data[o + PARTICLE.X]! - (e.local ? 0 : x))
        ys.push(e.data[o + PARTICLE.Y]!)
        zs.push(e.data[o + PARTICLE.Z]!)
      }
    })
    if (!doc.loop && sim.finished) break
  }
  // The span of the middle 96% (a stray particle is not the effect's size).
  const spread = (values: number[]) => {
    if (!values.length) return 0
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.floor((sorted.length - 1) * 0.98)]! - sorted[Math.floor((sorted.length - 1) * 0.02)]!
  }
  return { drew, across: Math.max(spread(xs), spread(zs)), tall: spread(ys) }
}

const context = (pixelsPerUnit: number | null): CheckContext => ({ palette: null, budget: 2000, pixelsPerUnit, style: null, builtin: true, raw: null })

describe('every built-in effect', () => {
  for (const source of BUILTIN_EFFECTS) {
    describe(source.id, () => {
      const doc = builtinEffect(source.id)!

      it('is a valid effect file that needs no project files', () => {
        const checked = validateEffect(builtinEffectSource(source.id))
        expect(checked.ok, checked.ok ? '' : checked.error).toBe(true)
        if (checked.ok) expect(checked.warnings).toEqual([])
        // Built-ins ship inside the engine: their pictures are the engine's own (exports carry no files for them).
        expect(effectFiles(doc)).toEqual([])
      })

      it('emits', () => {
        expect(play(doc).drew).toBeGreaterThan(0)
      })

      it('a one-shot is over soon after its moment', () => {
        if (doc.loop) return
        const { lastAlive } = measureEffect(doc)
        const margin = STARTER_KIT.includes(source.id) ? 0.25 : Math.max(1, doc.duration)
        expect(lastAlive, `last particle at ${lastAlive.toFixed(2)} s, duration ${doc.duration} s`).toBeLessThanOrEqual(doc.duration + margin)
      })

      it('stays within its size (extent), with room for what rises', () => {
        const { across, tall } = play(doc)
        expect(across, `${across.toFixed(2)} m across, extent ${doc.extent} m`).toBeLessThanOrEqual(doc.extent * 1.4)
        expect(tall, `${tall.toFixed(2)} m tall, extent ${doc.extent} m`).toBeLessThanOrEqual(doc.extent * 2.5)
      })

      it('keeps to its color limit as pixel art', () => {
        const sim = new EffectSim(doc, { colorSteps: doc.pixel.colors })
        for (const part of sim.emitters) {
          const colors = new Set<string>()
          for (let i = 0; i < part.colorLut.length; i += 3) colors.add(`${part.colorLut[i]!.toFixed(4)},${part.colorLut[i + 1]!.toFixed(4)},${part.colorLut[i + 2]!.toFixed(4)}`)
          expect(colors.size, part.name).toBeLessThanOrEqual(doc.pixel.colors)
        }
      })

      it('passes Claude\'s check with no warnings, smooth and as 2D pixel art', () => {
        const measure = measureEffect(doc)
        for (const ppu of [null, 16]) {
          const loud = effectFindings(doc, measure, context(ppu)).filter((f) => f.severity !== 'info')
          expect(loud.map((f) => `${f.id}: ${f.message}`)).toEqual([])
        }
      })

      it('leaves the scene budget room', () => {
        expect(measureEffect(doc).peak).toBeLessThanOrEqual(PEAK_LIMIT)
      })

      it('has tags and a description for the picker', () => {
        expect(source.tags?.length ?? 0).toBeGreaterThanOrEqual(3)
        expect(source.description?.length ?? 0).toBeGreaterThan(20)
        expect(source.name).toBeTruthy()
      })
    })
  }
})

describe('the library', () => {
  it('has the starter kit', () => {
    for (const id of STARTER_KIT) expect(BUILTIN_EFFECT_IDS, id).toContain(id)
  })

  it('ids are unique and plain', () => {
    expect(new Set(BUILTIN_EFFECT_IDS).size).toBe(BUILTIN_EFFECT_IDS.length)
    for (const id of BUILTIN_EFFECT_IDS) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })

  it('ids stay: the ones scenes and game code have used since the first library are all still here', () => {
    const FIRST = ['campfire', 'torch', 'embers', 'sparks', 'explosion', 'smoke-column', 'chimney-smoke', 'steam', 'water-splash', 'waterfall-mist', 'fountain', 'bubbles', 'magic-sparkle', 'heal', 'portal', 'firework', 'confetti', 'fireflies', 'falling-leaves', 'pollen', 'snow-puff', 'hit-spark', 'muzzle-flash', 'impact', 'dust-puff', 'footstep-dust', 'lightning', 'laser', 'loot-beam', 'dash-trail', 'sword-swing']
    for (const id of FIRST) expect(builtinEffect(currentBuiltinId(id)), id).not.toBeNull()
  })

  it('a renamed id keeps working under its old name', () => {
    for (const [old, now] of Object.entries(RENAMED_BUILTINS)) {
      expect(BUILTIN_EFFECT_IDS, `${old} -> ${now}`).toContain(now)
      expect(BUILTIN_EFFECT_IDS).not.toContain(old)
      expect(builtinEffect(old)).toEqual(builtinEffect(now))
    }
  })

  it('every category the picker shows has effects in it, in order', () => {
    const infos = builtinEffectInfos()
    const order = infos.map((e) => e.category).filter((c, i, all) => all.indexOf(c) === i)
    // Effects of one category are listed together.
    for (const category of order) {
      const at = infos.map((e, i) => (e.category === category ? i : -1)).filter((i) => i >= 0)
      expect(at[at.length - 1]! - at[0]! + 1, category).toBe(at.length)
    }
  })
})

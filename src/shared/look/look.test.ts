import { describe, expect, it } from 'vitest'
import { takeReadNotes } from '../repair-input'
import { createEmptyScene, parseScene, serializeScene, type SceneDoc } from '../scene'
import { computeSkyTable, fogColorsFor, horizonColor, lightAdaptation, phaseMie, phaseRayleigh, skyRadiance, sunTransmittance } from './atmosphere'
import { applyMood, clearMood, DEFAULT_MOOD_ID, findSunEntity, MOODS, sceneTimeOfDay, setTimeOfDay } from './moods'
import { patchEnvironment } from './patch'
import { FogSchema, LookSchema, SkySchema } from './schema'
import { lightDirectionForRotation, rotationForLightDirection, sunDirectionForTime, sunRotationForTime, timeForSunDirection, type Vec3 } from './sun'

const close = (a: readonly number[], b: readonly number[], eps = 1e-3) => a.every((v, i) => Math.abs(v - b[i]!) < eps)
const luminance = (c: Vec3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

function sceneWithSun(): SceneDoc {
  const doc = createEmptyScene('Test')
  doc.entities.push({
    id: 'sun',
    name: 'Sun',
    parent: null,
    enabled: true,
    transform: { position: [0, 10, 0], rotation: [-50, 30, 0], scale: [1, 1, 1] },
    components: { light: { kind: 'directional', color: '#ffffff', intensity: 1.5, range: 10, angle: 45, castShadow: true } },
  })
  return doc
}

describe('look schema', () => {
  it('keeps scenes without a look exactly as they were', () => {
    const text = serializeScene(createEmptyScene('Plain'))
    const parsed = parseScene(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.environment).toEqual({ background: '#15171c', ambientColor: '#ffffff', ambientIntensity: 0.35 })
    expect(serializeScene(parsed.doc)).toBe(text)
  })

  it('fills sky, fog and look defaults from partial objects', () => {
    const parsed = parseScene(JSON.stringify({ environment: { sky: { clouds: 0.5 }, fog: {}, look: { bloom: 0 } } }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.environment.sky).toEqual(SkySchema.parse({ clouds: 0.5 }))
    expect(parsed.doc.environment.fog).toEqual(FogSchema.parse({}))
    expect(parsed.doc.environment.look?.bloom).toBe(0)
    expect(parsed.doc.environment.look?.exposure).toBe(1)
  })

  it('rejects out-of-range values with the field named', () => {
    const parsed = parseScene(JSON.stringify({ environment: { sky: { timeOfDay: 30 } } }))
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('environment.sky.timeOfDay')
    expect(LookSchema.safeParse({ grade: 'sepia' }).success).toBe(false)
  })
})

describe('sun from time of day', () => {
  it('rises in the east, stands high in the south at noon and sets in the west', () => {
    const noon = sunDirectionForTime(12)
    expect(noon[1]).toBeGreaterThan(0.85)
    expect(noon[2]).toBeGreaterThan(0) // south is +Z
    const morning = sunDirectionForTime(7)
    expect(morning[0]).toBeGreaterThan(0.5) // east is +X
    expect(morning[1]).toBeGreaterThan(0)
    expect(sunDirectionForTime(19)[0]).toBeLessThan(-0.5)
    expect(sunDirectionForTime(0)[1]).toBeLessThan(-0.5)
    // Sunrise a little after 5:00, sunset a little before 19:00.
    expect(sunDirectionForTime(5)[1]).toBeLessThan(0)
    expect(sunDirectionForTime(5.6)[1]).toBeGreaterThan(0)
    expect(sunDirectionForTime(18.5)[1]).toBeGreaterThan(0)
    expect(sunDirectionForTime(19)[1]).toBeLessThan(0)
  })

  it('maps a direction back to its hour, with heading', () => {
    for (const hours of [0.5, 5, 9.25, 12, 15.5, 18.1, 23.75]) {
      for (const heading of [0, 90, -135]) expect(timeForSunDirection(sunDirectionForTime(hours, heading), heading)).toBeCloseTo(hours, 6)
    }
  })

  it('turns a light so it shines from the sun, and reads it back', () => {
    for (const hours of [6, 10, 14.5, 18, 22]) {
      const rotation = sunRotationForTime(hours)
      const light = lightDirectionForRotation(rotation)
      const sun = sunDirectionForTime(hours)
      expect(close(light, [-sun[0], -sun[1], -sun[2]], 2e-3)).toBe(true)
    }
    const d: Vec3 = [0.3, -0.8, -0.52]
    const len = Math.hypot(...d)
    expect(close(lightDirectionForRotation(rotationForLightDirection(d)), d.map((v) => v / len), 2e-3)).toBe(true)
  })
})

describe('atmosphere', () => {
  it('makes a blue sky at noon, brighter and paler toward the horizon', () => {
    const sky = computeSkyTable(sunDirectionForTime(12), { haze: 0.2 })
    const zenith = skyRadiance(sky, [0.6, 0.8, 0])
    expect(zenith[2]).toBeGreaterThan(zenith[0] * 2)
    const horizon = horizonColor(sky)
    expect(luminance(horizon)).toBeGreaterThan(luminance(zenith))
    expect(horizon[2] / horizon[0]).toBeLessThan(zenith[2] / zenith[0])
    expect(sky.sunStrength).toBeGreaterThan(0.9)
    expect(sky.night).toBe(0)
  })

  it('reddens and dims the sun near the horizon, and hands over to the moon at night', () => {
    const low = computeSkyTable(sunDirectionForTime(18.4), { haze: 0.3 })
    expect(low.sunColor[0]).toBe(1)
    expect(low.sunColor[2]).toBeLessThan(0.5)
    expect(low.sunStrength).toBeLessThan(0.6)
    const night = computeSkyTable(sunDirectionForTime(0), { haze: 0.3 })
    expect(night.sunStrength).toBe(0)
    expect(night.night).toBe(1)
    expect(night.moonDir[1]).toBeGreaterThan(0.2)
    expect(night.moonStrength).toBeGreaterThan(0.5)
    expect(luminance(skyRadiance(night, [0, 1, 0]))).toBeLessThan(0.02)
  })

  it('thickens the air with haze', () => {
    expect(luminance(sunTransmittance(0.2, 0.9))).toBeLessThan(luminance(sunTransmittance(0.2, 0.1)))
  })

  it('gives fog exactly the horizon color in every direction', () => {
    for (const hours of [8, 12, 18.2, 23]) {
      const sky = computeSkyTable(sunDirectionForTime(hours), { haze: 0.35 })
      const fog = fogColorsFor(sky)
      for (const angle of [0, 1, 2.5, 4]) {
        const dir: Vec3 = [Math.cos(angle), 0, Math.sin(angle)]
        const c = dir[0] * sky.sunDir[0] + dir[2] * sky.sunDir[2]
        const shader = [0, 1, 2].map((i) => fog.base[i]! + fog.rayleigh[i]! * phaseRayleigh(c) + fog.mie[i]! * phaseMie(c))
        expect(close(shader, skyRadiance(sky, dir), 1e-6)).toBe(true)
      }
    }
  })
})

describe('moods', () => {
  it('every mood gives a valid scene with a shadow-casting sun', () => {
    for (const mood of MOODS) {
      const doc = applyMood(sceneWithSun(), mood.id)
      expect(() => serializeScene(doc)).not.toThrow()
      expect(doc.environment.mood).toBe(mood.id)
      expect(doc.environment.sky && doc.environment.fog && doc.environment.look).toBeTruthy()
      const sun = findSunEntity(doc)!
      expect(sun.components.light?.castShadow).toBe(true)
      expect(sceneTimeOfDay(doc)).toBeCloseTo(doc.environment.sky!.timeOfDay, 1)
    }
    expect(MOODS.some((m) => m.id === DEFAULT_MOOD_ID)).toBe(true)
  })

  it('adds a sun to a scene that has none, and keeps the background and quality', () => {
    const doc = createEmptyScene('No sun')
    doc.environment.quality = 'low'
    doc.environment.background = '#102030'
    const next = applyMood(doc, 'night')
    expect(next.entities.filter((e) => e.components.light?.kind === 'directional')).toHaveLength(1)
    expect(next.environment.quality).toBe('low')
    expect(next.environment.background).toBe('#102030')
    expect(() => applyMood(doc, 'sunny')).toThrow(/Moods:/)
  })

  it('sets the time of day by turning the sun', () => {
    const doc = setTimeOfDay(applyMood(sceneWithSun(), 'clear-day'), 8.5)
    expect(doc.environment.sky!.timeOfDay).toBe(8.5)
    expect(sceneTimeOfDay(doc)).toBeCloseTo(8.5, 1)
    expect(findSunEntity(doc)!.transform.rotation).toEqual(sunRotationForTime(8.5))
  })

  it('goes back to the plain look', () => {
    const doc = clearMood(applyMood(sceneWithSun(), 'stormy'))
    expect(doc.environment.sky).toBeUndefined()
    expect(doc.environment.fog).toBeUndefined()
    expect(doc.environment.look).toBeUndefined()
    expect(doc.environment.mood).toBeUndefined()
  })
})

describe('patchEnvironment', () => {
  it('applies a mood, then fields over it, then the time, in one document', () => {
    const doc = patchEnvironment(sceneWithSun(), { mood: 'golden-hour', fog: { amount: 0.5 }, look: { grade: 'noir' }, timeOfDay: 7 })
    expect(doc.environment.mood).toBe('golden-hour')
    expect(doc.environment.fog!.amount).toBe(0.5)
    expect(doc.environment.fog!.ground).toBe(FogSchema.parse(MOODS.find((m) => m.id === 'golden-hour')!.fog).ground)
    expect(doc.environment.look!.grade).toBe('noir')
    expect(sceneTimeOfDay(doc)).toBeCloseTo(7, 1)
  })

  it('removes parts with null and keeps omitted fields', () => {
    const base = patchEnvironment(sceneWithSun(), { mood: 'clear-day' })
    const doc = patchEnvironment(base, { fog: null, ambientIntensity: 0.2 })
    expect(doc.environment.fog).toBeUndefined()
    expect(doc.environment.sky).toEqual(base.environment.sky)
    expect(doc.environment.ambientIntensity).toBe(0.2)
  })

  it('turns 3D pixel art on with defaults, merges its fields, keeps it through a mood and turns it off', () => {
    const on = patchEnvironment(sceneWithSun(), { pixels: {} })
    // A look turned on now has rounded foliage; one saved without it keeps 0 (the schema's default).
    expect(on.environment.pixels).toEqual({ height: 270, outline: 0.45, edges: 0.25, shades: 4, texture: 0, round: 0.7, crisp: 0.35 })
    expect(patchEnvironment({ ...sceneWithSun(), environment: { ...sceneWithSun().environment, pixels: { height: 200, outline: 0.45, edges: 0.25, shades: 4, texture: 0 } as never } }, { pixels: { height: 220 } }).environment.pixels).toMatchObject({ height: 220, round: 0, crisp: 0 })
    const chunky = patchEnvironment(on, { pixels: { height: 180, shades: 4 }, mood: 'night' })
    expect(chunky.environment.pixels).toMatchObject({ height: 180, shades: 4, outline: 0.45 })
    expect(patchEnvironment(chunky, { mood: 'none' }).environment.pixels).toMatchObject({ height: 180 })
    expect(patchEnvironment(chunky, { pixels: null }).environment.pixels).toBeUndefined()
    // A near miss is brought in (and said); far off is refused.
    expect(patchEnvironment(on, { pixels: { height: 12 } }).environment.pixels).toMatchObject({ height: 16 })
    expect(takeReadNotes()).toContain('pixels: height: 12')
    expect(() => patchEnvironment(on, { pixels: { height: 90_000 } })).toThrow(/pixels\.height/)
    expect(() => patchEnvironment(on, { pixels: { size: 3 } })).toThrow(/pixels: unknown field size\. Allowed: height, outline, edges, shades, texture/)
  })

  it('turns indoor light on and off', () => {
    expect(patchEnvironment(sceneWithSun(), { indoor: {} }).environment.indoor).toMatchObject({ sky: 0.12, bounce: 1 })
  })

  it('explains bad fields with what is allowed', () => {
    expect(() => patchEnvironment(sceneWithSun(), { sky: { cloudiness: 1 } })).toThrow(/sky: unknown field cloudiness\. Allowed: kind, timeOfDay/)
    expect(() => patchEnvironment(sceneWithSun(), { look: { bloom: 300 } })).toThrow(/look\.bloom/)
    expect(() => patchEnvironment(sceneWithSun(), { mood: 'sunny' })).toThrow(/Moods: clear-day/)
  })

  it('turns the scene sound on, merges its fields and turns it off (B17)', () => {
    const on = patchEnvironment(sceneWithSun(), { sound: {} })
    expect(on.environment.sound).toMatchObject({ automatic: true, ambience: 'auto' })
    const night = patchEnvironment(on, { sound: { ambience: 'night', volume: 0.5 }, mood: 'night' })
    expect(night.environment.sound).toMatchObject({ automatic: true, ambience: 'night', volume: 0.5 })
    expect(patchEnvironment(night, { sound: null }).environment.sound).toBeUndefined()
    expect(() => patchEnvironment(on, { sound: { rockets: true } })).toThrow(/sound: unknown field rockets/)
  })
})

describe('light adaptation', () => {
  const at = (hours: number) => lightAdaptation(computeSkyTable(sunDirectionForTime(hours, 0), { haze: 0.25 }))
  it('leaves a high sun and the night alone and lifts the land near sunset', () => {
    expect(at(13)).toBe(1)
    expect(at(23.5)).toBeCloseTo(1, 5)
    expect(at(18.1)).toBeGreaterThan(2)
    expect(at(18.1)).toBeLessThanOrEqual(2.6)
  })
  it('changes smoothly through the evening (no jumps on the time-of-day slider)', () => {
    let previous = at(12)
    for (let t = 12.05; t <= 22; t += 0.05) {
      const next = at(t)
      expect(Math.abs(next - previous), `at ${t.toFixed(2)}`).toBeLessThan(0.25)
      previous = next
    }
  })
})

import { describe, expect, it } from 'vitest'
import { EnvironmentSchema, SceneDocSchema } from '@shared/scene'
import { patchEnvironment } from '@shared/look/patch'
import { applyMood, clearMood } from '@shared/look/moods'
import { defaultIndoor, IndoorSchema } from '@shared/look/schema'
import {
  BOUNCE_SCALE,
  bounceFalloff,
  coverRegion,
  coverUv,
  indoorValues,
  isCoverMesh,
  MAX_COVER_SIZE,
  quadrantOpenness,
  quadrantWeights,
  regionStale,
  skyOpenness,
  skyShare,
  volumeUvw,
  type HeightAt,
} from './indoor-math'

/** Cover heights of a box room (walls and a roof over x,z in [-5, 5], roof top at 3.5) on open ground (top at 0). */
function room({ roof = true, doorX = null as number | null } = {}): HeightAt {
  return (x, z) => {
    const inside = Math.abs(x) <= 5.3 && Math.abs(z) <= 5.3
    if (!inside) return 0
    if (roof) return 3.5
    const wall = Math.abs(x) >= 5 || Math.abs(z) >= 5
    if (wall && !(doorX !== null && z >= 5 && Math.abs(x - doorX) < 0.7)) return 3.2
    return 0.1
  }
}
const open: HeightAt = () => 0
const UP: [number, number, number] = [0, 1, 0]
const CELL = 0.3

describe('indoor light: openness', () => {
  it('open ground is fully open; a closed room is closed', () => {
    expect(skyOpenness(open, [0, 0, 0], UP, CELL)).toBeCloseTo(1, 5)
    expect(skyOpenness(room(), [0, 0.1, 0], UP, CELL)).toBeLessThan(0.02)
    expect(skyOpenness(room(), [3, 1.5, -4], UP, CELL)).toBeLessThan(0.02)
  })

  it('a wall just under the roof is not lit by rays hopping over the roof', () => {
    // Inner face of the east wall, 0.3 m under the ceiling, facing into the room.
    expect(skyOpenness(room(), [4.99, 2.9, 0], [-1, 0, 0], CELL)).toBeLessThan(0.05)
  })

  it('outside walls of a house stay mostly open, ground right next to it too', () => {
    const wall = skyOpenness(room(), [5.31, 1.5, 0], [1, 0, 0], CELL)
    expect(wall).toBeGreaterThan(0.75)
    expect(skyOpenness(room(), [6, 0, 0], UP, CELL)).toBeGreaterThan(0.6)
    // Far away: as open as anywhere.
    expect(skyOpenness(room(), [20, 0, 0], UP, CELL)).toBeCloseTo(1, 5)
  })

  it('a roofless courtyard is open overhead (only the sides near walls are shaded)', () => {
    const middle = skyOpenness(room({ roof: false }), [0, 0.1, 0], UP, CELL)
    expect(middle).toBeGreaterThan(0.95)
    const corner = skyOpenness(room({ roof: false }), [4.5, 0.1, 4.5], UP, CELL)
    expect(corner).toBeLessThan(middle)
    expect(corner).toBeGreaterThan(0.45)
  })

  it('openness goes smoothly from under a roof edge to the open', () => {
    const at = [3, 4.5, 5, 5.5, 6.5, 8, 10].map((x) => skyOpenness(room(), [x, 0.1, 0], UP, CELL))
    for (let i = 1; i < at.length; i++) expect(at[i]!).toBeGreaterThanOrEqual(at[i - 1]! - 1e-9)
    expect(at[0]!).toBeLessThan(0.05)
    expect(at[at.length - 1]!).toBeGreaterThan(0.95)
  })

  it('quadrants tell which side is open; the side a surface faces counts most', () => {
    // Just inside the west edge of a roof (x = -5.3): open toward -x, closed toward +x.
    const q = quadrantOpenness(room(), -4.9, 1, 0)
    expect(q[1]).toBeGreaterThan(q[0] + 0.2)
    const w = quadrantWeights([-1, 0, 0])
    expect(w[1]).toBeCloseTo(1)
    expect(w[0]).toBeCloseTo(0.35)
    expect(quadrantWeights([0, 1, 0])).toEqual([0.35, 0.35, 0.35, 0.35])
  })

  it('sky share mixes from the setting under cover to full in the open', () => {
    expect(skyShare(0, 0.12)).toBeCloseTo(0.12)
    expect(skyShare(1, 0.12)).toBeCloseTo(1)
    expect(skyShare(0.5, 0)).toBeCloseTo(0.5)
    expect(skyShare(2, 0.3)).toBeCloseTo(1)
  })

  it('bounce falls off softly and ends past one and a half ranges', () => {
    const r = 8
    expect(bounceFalloff(0, r)).toBeGreaterThan(bounceFalloff(3, r))
    expect(bounceFalloff(3, r)).toBeGreaterThan(bounceFalloff(6, r))
    // Soft: at the light it is not a hot spot (within 2x of 2 m away).
    expect(bounceFalloff(0, r) / bounceFalloff(2, r)).toBeLessThan(2)
    expect(bounceFalloff(12.01, r)).toBe(0)
    expect(bounceFalloff(5, 0)).toBeGreaterThan(0)
  })
})

describe('indoor light: cover', () => {
  const mat = (extra: Record<string, unknown> = {}) => ({ transparent: false, opacity: 1, alphaTest: 0, visible: true, ...extra })
  const mesh = (extra: Record<string, unknown> = {}, material: unknown = mat()) => ({ isMesh: true, castShadow: true, userData: {}, material, ...extra }) as Parameters<typeof isCoverMesh>[0]

  it('solid shadow casters cover; characters, glass, leaves, helpers and terrain do not', () => {
    expect(isCoverMesh(mesh())).toBe(true)
    expect(isCoverMesh(mesh({ isSkinnedMesh: true }))).toBe(false)
    expect(isCoverMesh(mesh({ castShadow: false }))).toBe(false)
    expect(isCoverMesh(mesh({}, mat({ transparent: true, opacity: 0.4 })))).toBe(false)
    expect(isCoverMesh(mesh({}, mat({ alphaTest: 0.5 })))).toBe(false)
    expect(isCoverMesh(mesh({ customDepthMaterial: {} }))).toBe(false)
    expect(isCoverMesh(mesh({ isMesh: false }))).toBe(false)
    // Several materials: any solid one covers.
    expect(isCoverMesh(mesh({}, [mat({ transparent: true, opacity: 0.2 }), mat()]))).toBe(true)
  })

  it('userData.indoorCover overrides either way', () => {
    expect(isCoverMesh(mesh({ castShadow: false, userData: { indoorCover: true } }))).toBe(true)
    expect(isCoverMesh(mesh({ userData: { indoorCover: false } }))).toBe(false)
  })

  it('a small scene is covered whole, with a margin; a big world gets a window that follows the camera', () => {
    const small = coverRegion({ min: [-6, 0, -4], max: [6, 3.5, 4] }, [0, 0, 0], 'medium')!
    expect(small.follows).toBe(false)
    expect(small.minX).toBeLessThan(-6)
    expect(small.minX + small.size).toBeGreaterThan(6)
    expect(small.minY).toBeLessThan(0)
    expect(small.maxY).toBeGreaterThan(3.5)
    expect(small.layers).toBeGreaterThanOrEqual(4)
    expect(small.cells).toBe(192)
    expect(coverRegion({ min: [-6, 0, -4], max: [6, 3.5, 4] }, [0, 0, 0], 'low')!.cells).toBeLessThan(small.cells)
    const big = coverRegion({ min: [-1000, 0, -1000], max: [1000, 20, 1000] }, [130, 2, -40], 'high')!
    expect(big.follows).toBe(true)
    expect(big.size).toBe(MAX_COVER_SIZE)
    expect(130).toBeGreaterThan(big.minX)
    expect(130).toBeLessThan(big.minX + big.size)
    expect(regionStale(big, [130, 2, -40])).toBe(false)
    expect(regionStale(big, [130 + MAX_COVER_SIZE / 2, 2, -40])).toBe(true)
    expect(regionStale(small, [500, 0, 500])).toBe(false)
    expect(coverRegion(null, [0, 0, 0], 'medium')).toBeNull()
  })

  it('maps world points the way the shaders do', () => {
    const region = { minX: -10, minZ: -10, size: 20, minY: -1, maxY: 4 }
    expect(coverUv(region, -10, -10)).toEqual([0, 1])
    expect(coverUv(region, 10, 10)).toEqual([1, 0])
    expect(volumeUvw(region, 0, 1.5, 5)).toEqual([0.5, 0.75, 0.5])
  })
})

describe('indoor light: settings', () => {
  it('is off unless the scene has it; old scenes read the same', () => {
    expect(EnvironmentSchema.parse({}).indoor).toBeUndefined()
    const old = SceneDocSchema.parse({ format: 'foliage.scene', version: 1, environment: { background: '#000000', sky: {}, look: {} } })
    expect(old.environment.indoor).toBeUndefined()
    expect(indoorValues(undefined)[0]).toBe(0)
    expect(indoorValues(null)[0]).toBe(0)
  })

  it('defaults: a little sky under cover, natural bounce', () => {
    expect(defaultIndoor()).toEqual({ sky: 0.12, bounce: 1 })
    expect(indoorValues(defaultIndoor())).toEqual([1, 0.12, BOUNCE_SCALE, 0])
    expect(IndoorSchema.safeParse({ sky: 2 }).success).toBe(false)
    expect(IndoorSchema.safeParse({ bounce: -1 }).success).toBe(false)
  })

  it('set_environment turns it on with {}, merges fields, null turns it off; moods keep it', () => {
    let doc = SceneDocSchema.parse({ format: 'foliage.scene', version: 1 })
    doc = patchEnvironment(doc, { indoor: {} })
    expect(doc.environment.indoor).toEqual({ sky: 0.12, bounce: 1 })
    doc = patchEnvironment(doc, { indoor: { bounce: 1.5 } })
    expect(doc.environment.indoor).toEqual({ sky: 0.12, bounce: 1.5 })
    expect(() => patchEnvironment(doc, { indoor: { glow: 1 } })).toThrow(/indoor: unknown field glow/)
    doc = applyMood(doc, 'night')
    expect(doc.environment.indoor?.bounce).toBe(1.5)
    doc = clearMood(doc)
    expect(doc.environment.indoor?.bounce).toBe(1.5)
    doc = patchEnvironment(doc, { indoor: null })
    expect(doc.environment.indoor).toBeUndefined()
  })
})

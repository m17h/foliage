import { describe, expect, it } from 'vitest'
import { BoxGeometry, Mesh, MeshStandardMaterial, SphereGeometry } from 'three'
import { isFoliageMaterial, roundDirections, roundFoliageForPixels } from './pixel-foliage'

const named = (name: string) => Object.assign(new MeshStandardMaterial(), { name })

describe('rounded foliage for the pixel look', () => {
  it('knows leaves by their material name (the builders\' Leaf, LeafShade, a Foliage or Bush of Claude\'s own)', () => {
    for (const n of ['Leaf', 'LeafShade', 'Foliage', 'Bush green', 'Oak crown', 'Hedge', 'Pine needles']) expect(isFoliageMaterial(named(n))).toBe(true)
    for (const n of ['Bark', 'Stone', 'Roof', 'Color #4f9c3c', 'Wood planks']) expect(isFoliageMaterial(named(n))).toBe(false)
  })

  it('points each vertex away from just below the middle, so tops face up and the underside down', () => {
    const dirs = roundDirections(new SphereGeometry(1, 8, 6))!
    const n = dirs.length / 3
    let topUp = 0
    for (let i = 0; i < n; i++) expect(Math.hypot(dirs[i * 3]!, dirs[i * 3 + 1]!, dirs[i * 3 + 2]!)).toBeCloseTo(1, 5)
    // The top vertex (first ring of a SphereGeometry) faces straight up.
    topUp = dirs[1]!
    expect(topUp).toBeGreaterThan(0.99)
    // A whole forest in one mesh is not one plant.
    expect(roundDirections(new BoxGeometry(40, 2, 40))).toBeNull()
  })

  it('gives foliage meshes the attribute and their materials the define, once; other meshes stay as they are', () => {
    const crown = new Mesh(new SphereGeometry(1.5, 8, 6), named('Leaf'))
    const trunk = new Mesh(new BoxGeometry(0.3, 2, 0.3), named('Bark'))
    roundFoliageForPixels([crown, trunk])
    expect(crown.geometry.getAttribute('pixelRound')).toBeTruthy()
    expect((crown.material as MeshStandardMaterial).defines).toHaveProperty('WORLD_PIXEL_ROUND')
    expect(trunk.geometry.getAttribute('pixelRound')).toBeUndefined()
    expect((trunk.material as MeshStandardMaterial).defines?.WORLD_PIXEL_ROUND).toBeUndefined()
    const before = crown.geometry.getAttribute('pixelRound')
    roundFoliageForPixels([crown])
    expect(crown.geometry.getAttribute('pixelRound')).toBe(before)
  })
})

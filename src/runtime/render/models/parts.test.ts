import { describe, expect, it } from 'vitest'
import { Box3, type Mesh } from 'three'
import { ModelComponentSchema } from '@shared/scene'
import { splitLooseGlb } from '@shared/model-split/split-glb'
import { buildHero, buildWindmill, buildYard } from '../../../../scripts/test-models.mjs'
import { countParts, ModelAssets, modelParts, ModelView, partLabel, type ModelTemplate } from './index'

const FILES: Record<string, Uint8Array> = {
  'yard.glb': buildYard(),
  'joined.glb': buildYard({ joined: true }),
  'windmill.glb': buildWindmill(),
  'hero.glb': buildHero(),
}
const io = {
  async fetchBinary(url: string): Promise<ArrayBuffer> {
    const bytes = FILES[url]
    if (!bytes) throw new Error('file not found')
    return bytes.slice().buffer as ArrayBuffer
  },
}
async function load(path: string): Promise<{ template: ModelTemplate; assets: ModelAssets }> {
  const assets = new ModelAssets({ url: (p) => p, io })
  await assets.whenSettled([path])
  return { template: assets.get(path).data!, assets }
}
const size = (b: Box3) => [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].map((v) => Math.round(v * 100) / 100)

describe('parts of a model', () => {
  it('lists named parts, keeps groups of things that stand apart, and counts a mesh with two materials once', async () => {
    const { template } = await load('yard.glb')
    const parts = modelParts(template.scene)
    expect(parts.map((p) => p.name)).toEqual(['Ground', 'Props', 'Radio Tower', 'Hut'])
    expect(parts[1]!.children.map((p) => p.name)).toEqual(['Crate', 'Crate 1', 'Crate 2', 'Crate 3'])
    expect(parts[1]!.key).toBe('')
    expect(countParts(parts)).toBe(7)
    expect(modelParts(template.scene, 'Radio_Tower')).toEqual([])
  })

  it('a part is a model of its own where it stands in the file, sharing geometry and materials', async () => {
    const { template } = await load('yard.glb')
    const crate = template.part('Crate002')!
    expect(size(crate.bounds)).toEqual([1.6, 1.7, 1.6])
    expect(crate.bounds.min.x).toBeCloseTo(8.2)
    expect(crate.bounds.min.z).toBeCloseTo(-6.8)
    const mesh = (t: ModelTemplate, name: string) => t.scene.getObjectByName(name) as Mesh
    expect(mesh(crate, 'Crate002').geometry).toBe(mesh(template, 'Crate002').geometry)
    expect(template.part('Crate002')).toBe(crate)
    expect(template.part('Nothing')).toBeNull()
    // Both materials of the tower come along.
    let meshes = 0
    template.part('Radio_Tower')!.scene.traverse((o) => void ((o as Mesh).isMesh && meshes++))
    expect(meshes).toBe(2)
  })

  it('separates a shape from what hangs on it (a rotor and its sails)', async () => {
    const { template } = await load('windmill.glb')
    const parts = modelParts(template.scene, 'Rotor')
    expect(parts.map((p) => p.key)).toEqual(['Rotor/', 'Sails'])
    expect(size(template.part('Rotor/')!.bounds)).toEqual([0.24, 0.24, 0.3])
  })

  it('a character has no parts to show alone', async () => {
    const { template } = await load('hero.glb')
    expect(template.part('Hero')).toBeNull()
  })

  it('a view shows its part, says when the file lost it, and measures the part', async () => {
    const { assets } = await load('yard.glb')
    const problems: string[] = []
    const view = new ModelView(assets, { onProblem: (_v, m) => problems.push(m) })
    view.apply(ModelComponentSchema.parse({ file: 'yard.glb', part: 'Hut', anchor: 'bottom', height: 3.3 }))
    expect(view.state).toBe('ready')
    expect(size(view.localBounds())).toEqual([4.4, 3.3, 3.4])
    expect(view.localBounds().min.y).toBeCloseTo(0)
    view.apply(ModelComponentSchema.parse({ file: 'yard.glb', part: 'Barn' }))
    expect(view.state).toBe('error')
    expect(view.error).toBe('"yard.glb" has no part "Barn".')
    expect(problems).toHaveLength(1)
    view.apply(ModelComponentSchema.parse({ file: 'yard.glb' }))
    expect(view.state).toBe('ready')
    expect(size(view.localBounds())[0]).toBe(30)
  })

  it('names for a person', () => {
    expect(['Crate_Big', 'Crate002', 'Tower_1', 'Level12', '#0.3', 'Piece_4_(2)'].map(partLabel)).toEqual(['Crate Big', 'Crate 2', 'Tower 1', 'Level12', 'Part', 'Piece 4 (2)'])
  })
})

describe('a level joined into one mesh', () => {
  it('is written again as parts that look exactly the same', async () => {
    const { template } = await load('joined.glb')
    expect(modelParts(template.scene)).toEqual([])
    const split = splitLooseGlb(FILES['joined.glb']!)!
    expect(split.parts.map((p) => p.name)).toEqual(['Ground', 'Piece 1', 'Piece 2', 'Piece 3', 'Piece 4', 'Piece 4 (2)', 'Piece 4 (3)'])
    FILES['pieces.glb'] = split.bytes
    const { template: pieces } = await load('pieces.glb')
    expect(countParts(modelParts(pieces.scene))).toBe(7)
    expect(size(pieces.bounds)).toEqual(size(template.bounds))
    const before = template.collisionTriangles()
    const after = pieces.collisionTriangles()
    expect(after.indices.length).toBe(before.indices.length)
    // Every corner of every triangle, whatever the order.
    const corners = (t: typeof before) => [...t.indices].map((i) => [0, 1, 2].map((k) => t.vertices[i * 3 + k]!.toFixed(3)).join()).sort()
    expect(corners(after)).toEqual(corners(before))
    const looks = (t: ModelTemplate) => {
      const names = new Set<string>()
      t.scene.traverse((o) => void ((o as Mesh).isMesh && names.add(((o as Mesh).material as { name: string }).name)))
      return [...names].sort()
    }
    expect(looks(pieces)).toEqual(looks(template))
  })

  it('says plainly why a file cannot be taken apart', () => {
    expect(() => splitLooseGlb(FILES['hero.glb']!)).toThrow('it is a character with bones')
    expect(() => splitLooseGlb(new TextEncoder().encode('{"asset":{"version":"2.0"}}'))).toThrow('only .glb files')
  })
})

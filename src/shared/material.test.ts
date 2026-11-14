import { describe, expect, it } from 'vitest'
import {
  BUILTIN_MATERIALS,
  builtinMaterial,
  MATERIAL_FORMAT,
  materialFileText,
  parseMaterialFile,
  plainMaterial,
  resolveMaterialFields,
  resolveMaterialRef,
} from './material'
import { MeshComponentSchema, parseScene } from './scene'
import { legacyFormat } from './naming'

const files: Record<string, string> = {
  'assets/materials/moss.material.json': JSON.stringify({ format: 'foliage.material', version: 1, base: 'stone', color: '#8fa07a', roughness: 0.9 }),
  'assets/materials/old.material.json': JSON.stringify({ format: legacyFormat(MATERIAL_FORMAT), version: 1, map: 'assets/t/a.png' }),
  'assets/materials/bad.material.json': JSON.stringify({ format: 'foliage.material', roughness: 3 }),
}
const read = async (path: string) => {
  const text = files[path]
  if (text === undefined) throw new Error('not found')
  return text
}

describe('materials', () => {
  it('has a complete description for every built-in', () => {
    for (const name of BUILTIN_MATERIALS) {
      const desc = builtinMaterial(name)
      expect(desc.builtin).toBe(name)
      expect(desc.mapping).toBe('world')
      expect(desc.tileSize[0]).toBeGreaterThan(0)
    }
    expect(builtinMaterial('water').kind).toBe('water')
    expect(builtinMaterial('glass').opacity).toBeLessThan(1)
    expect(builtinMaterial('metal').metalness).toBe(1)
  })

  it('merges a file over its base built-in', async () => {
    const { desc, error } = await resolveMaterialRef('assets/materials/moss.material.json', read)
    expect(error).toBeNull()
    expect(desc.builtin).toBe('stone')
    expect(desc.color).toBe('#8fa07a')
    expect(desc.roughness).toBe(0.9)
    expect(desc.tileSize).toEqual(builtinMaterial('stone').tileSize)
  })

  it('reads files written before the rename, and maps own images by UV by default', async () => {
    const { desc } = await resolveMaterialRef('assets/materials/old.material.json', read)
    expect(desc.map).toBe('assets/t/a.png')
    expect(desc.mapping).toBe('uv')
  })

  it('uses an image as a world-mapped color texture', async () => {
    const { desc, error } = await resolveMaterialRef('assets/textures/tiles.png', read)
    expect(error).toBeNull()
    expect(desc.map).toBe('assets/textures/tiles.png')
    expect(desc.mapping).toBe('world')
    expect(desc.tileSize).toEqual([1, 1])
  })

  it('falls back with a reason for missing, broken and unknown materials', async () => {
    const fallback = plainMaterial('#ff0000', 0, 0.5)
    for (const ref of ['assets/materials/none.material.json', 'assets/materials/bad.material.json', 'builtin:lava', 'assets/model.glb']) {
      const { desc, error } = await resolveMaterialRef(ref, read, fallback)
      expect(desc).toBe(fallback)
      expect(error).toBeTruthy()
    }
    expect((await resolveMaterialRef('builtin:lava', read)).error).toContain('grass')
  })

  it('writes files it can read back', () => {
    const text = materialFileText({ base: 'wood', color: '#aa8866' })
    const parsed = parseMaterialFile(text)
    expect(parsed.ok && resolveMaterialFields(parsed.fields).color).toBe('#aa8866')
  })

  it('is optional on meshes', () => {
    expect(MeshComponentSchema.parse({}).material).toBeUndefined()
    const scene = parseScene(JSON.stringify({ entities: [{ id: 'g', components: { mesh: { shape: 'plane', material: 'builtin:grass' } } }] }))
    expect(scene.ok && scene.doc.entities[0]!.components.mesh!.material).toBe('builtin:grass')
  })
})

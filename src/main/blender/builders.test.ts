import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BLENDER_REFERENCE } from './reference'
import { detect } from './detect'
import { nodeSystem } from './system'
import { runBlender } from './run'

describe('ready-made model builders', () => {
  it('are all imported into foliage, offered by kit, and documented for the AI', async () => {
    const builders = await readFile(resolve(__dirname, 'python/builders.py'), 'utf8')
    const foliage = await readFile(resolve(__dirname, 'python/foliage.py'), 'utf8')
    const run = await readFile(resolve(__dirname, 'run.ts'), 'utf8')
    const publicBuilders = [...builders.matchAll(/^def ([a-z]\w*)\(name=/gm)].map((m) => m[1]!)
    expect(publicBuilders.length).toBeGreaterThan(14)
    const imported = /from builders import \(([^)]*)\)/.exec(foliage)![1]!
    const table = /BUILDERS = \{([^}]*)\}/.exec(builders)![1]!
    for (const name of publicBuilders) {
      expect(imported, name).toMatch(new RegExp(`\\b${name}\\b`))
      expect(table, name).toContain(`"${name}": ${name}`)
      expect(BLENDER_REFERENCE, name).toContain(`foliage.${name}`)
    }
    expect(BLENDER_REFERENCE).toContain('foliage.kit(')
    // The runner ships the file next to foliage.py.
    expect(run).toContain("writeFile(join(lib, 'builders.py')")
  })

  it.skipIf(process.env.FOLIAGE_BLENDER_LIVE !== '1')('keeps the approach open and shows the trade from the front', async () => {
    const { best } = await detect(nodeSystem())
    expect(best).not.toBeNull()
    const root = await mkdtemp(join(tmpdir(), 'foliage-storefront-'))
    const projectDir = join(root, 'project')
    try {
      await mkdir(projectDir)
      const script = `
def vertices(obj, label):
    mesh = obj.data
    return [obj.matrix_world @ mesh.vertices[i].co for p in mesh.polygons
            if mesh.materials[p.material_index].name.startswith(label + " ") for i in p.vertices]

for goods, material in [("parcels", "Paper"), ("produce", "Fruit"), ("none", None)]:
    foliage.clear()
    shop = foliage.building("Shop", kind="shop", width=6, roof="flat", walls="plaster", awning="#2a8a96", goods=goods)
    assert min(p.x for p in vertices(shop, "Counter")) > 0.7
    assert any(m.name.startswith("Awning #2a8a96") for m in shop.data.materials)
    sign = vertices(shop, "SignFace")
    assert max(p.x for p in sign) - min(p.x for p in sign) > 0.45
    assert max(p.y for p in sign) < min(p.y for p in vertices(shop, "Awning"))
    if material:
        assert min(p.z for p in vertices(shop, material)) > 0.95
        foliage.export_glb(goods + ".glb", objects=[shop])
    else:
        assert not vertices(shop, "Fruit") and not vertices(shop, "Paper")

for opts in [dict(kind="shop", width=2.5), dict(kind="shop", counter=False), dict(kind="house", awning=True)]:
    foliage.clear()
    assert not vertices(foliage.building(**opts), "Counter")
`
      const run = await runBlender({ purpose: 'Check storefront geometry', scriptPath: 'assets/models/shop.blender.py', script },
        { install: best!, projectDir, workRoot: join(root, 'work') })
      expect(run.ok, run.error ?? run.log).toBe(true)
      expect(run.exports).toHaveLength(2)
      expect(run.models).toHaveLength(2)
    } finally {
      if (dirname(root) === resolve(tmpdir())) await rm(root, { recursive: true, force: true })
    }
  }, 120_000)
})

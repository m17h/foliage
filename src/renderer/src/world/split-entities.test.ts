import { describe, expect, it } from 'vitest'
import { Matrix4, Vector3 } from 'three'
import { EntitySchema, SCENE_FORMAT, type Entity } from '@shared/scene'
import { ModelAssets, modelParts, type ModelTemplate } from '@runtime/render/models'
import { fitPoint, modelFit } from '@runtime/render/models/fit'
import { createTestGame } from '@runtime/testing'
import { buildYard } from '../../../../scripts/test-models.mjs'
import { splitEntities } from './split-entities'

const io = { fetchBinary: async (url: string) => (url.endsWith('yard.glb') ? (buildYard().slice().buffer as ArrayBuffer) : Promise.reject(new Error('file not found'))) }
async function yard(): Promise<ModelTemplate> {
  const assets = new ModelAssets({ url: (p) => p, io })
  await assets.whenSettled(['yard.glb'])
  return assets.get('yard.glb').data!
}
const entity = (components: Record<string, unknown>, transform = {}): Entity => EntitySchema.parse({ id: 'yard', name: 'Yard', parent: null, transform, components })
let n = 0
const ids = () => `p${++n}`
async function split(e: Entity) {
  const template = await yard()
  return { template, out: splitEntities(e, modelParts(template.scene), template.bounds, 'yard.glb', ids) }
}

describe('splitEntities', () => {
  it('puts every part exactly where it was, whatever the size and origin', async () => {
    for (const model of [{ file: 'yard.glb' }, { file: 'yard.glb', anchor: 'bottom', height: 20 }, { file: 'yard.glb', anchor: 'center', height: 3 }]) {
      const e = entity({ model })
      const { template, out } = await split(e)
      const fit = modelFit(template.bounds, e.components.model!.height, e.components.model!.anchor)
      const byId = new Map(out.map((x) => [x.id, x]))
      const pieces = out.filter((x) => x.components.model)
      expect(pieces).toHaveLength(7)
      for (const piece of pieces) {
        const part = template.part(piece.components.model!.part!)!
        const own = modelFit(part.bounds, 0, 'bottom')
        // From the piece's space up to (but not including) the object that was split.
        const m = new Matrix4()
        for (let x: Entity | undefined = piece; x && x.id !== 'yard'; x = byId.get(x.parent!)) {
          m.premultiply(new Matrix4().makeScale(...x.transform.scale).setPosition(...x.transform.position))
        }
        for (const corner of [part.bounds.min, part.bounds.max]) {
          const now = new Vector3(...fitPoint(own, corner.x, corner.y, corner.z)).applyMatrix4(m)
          const before = fitPoint(fit, corner.x, corner.y, corner.z)
          now.toArray().forEach((v, k) => expect(v).toBeCloseTo(before[k]!, 3))
        }
      }
    }
  })

  it('reads settings a scene leaves out as the view does', async () => {
    const full = entity({ model: { file: 'yard.glb' } })
    const bare = { ...full, components: { model: { file: 'yard.glb' } } } as Entity
    const places = async (e: Entity) => (await split(e)).out.map((x) => x.transform.position)
    expect(await places(bare)).toEqual(await places(full))
  })

  it('keeps the object itself: id, code, children stay; groups become groups', async () => {
    const { out } = await split(entity({ model: { file: 'yard.glb' }, behaviors: { Weather: { rain: 1 } }, surface: { materials: { Paint: 'builtin:planks' } } }))
    expect(out[0]).toMatchObject({ id: 'yard', name: 'Yard', components: { behaviors: { Weather: { rain: 1 } } } })
    expect(out[0]!.components.model).toBeUndefined()
    const props = out.find((e) => e.name === 'Props')!
    expect(props.components).toEqual({})
    expect(out.filter((e) => e.parent === props.id).map((e) => e.name)).toEqual(['Crate', 'Crate 1', 'Crate 2', 'Crate 3'])
    expect(out.find((e) => e.name === 'Hut')!.components.surface).toEqual({ materials: { Paint: 'builtin:planks' } })
  })

  it('gives a standing level’s exact collision to its pieces: things land where they did', async () => {
    const whole = entity({ model: { file: 'yard.glb' }, body: { kind: 'static' }, collider: { shape: 'mesh' } }, { position: [3, 1, 0], rotation: [0, 90, 0] })
    const { out } = await split(whole)
    expect(out[0]!.components.collider).toBeUndefined()
    expect(out.filter((e) => e.components.collider?.shape === 'mesh' && e.components.body?.kind === 'static')).toHaveLength(7)
    const balls = [[0, 0], [7, 2], [-9, -9], [10, 10]].map(([x, z], i) => ({ id: `ball${i}`, name: 'Ball', parent: null, transform: { position: [x, 14, z] }, components: { mesh: { shape: 'sphere' }, body: { kind: 'dynamic' }, collider: { shape: 'sphere', size: [0.5, 0.5, 0.5] } } }))
    const rest = async (level: Entity[]) => {
      const t = await createTestGame({ format: SCENE_FORMAT, version: 1, name: 'Main', entities: [...level, ...balls] }, [], { modelIO: io })
      t.step(240)
      expect(t.errors).toEqual([])
      const y = balls.map((b) => t.world.getEntity(b.id)!.object3D.position.y)
      t.dispose()
      return y
    }
    const before = await rest([whole])
    const after = await rest(out)
    before.forEach((y, i) => expect(after[i]).toBeCloseTo(y, 1))
  })

  it('a thing that moves stays one body with a box around it', async () => {
    const { template, out } = await split(entity({ model: { file: 'yard.glb', anchor: 'bottom' }, body: { kind: 'kinematic' }, collider: { shape: 'auto' } }))
    const height = template.bounds.max.y - template.bounds.min.y
    expect(out[0]!.components.body).toMatchObject({ kind: 'kinematic' })
    expect(out[0]!.components.collider).toMatchObject({ shape: 'box', size: [30, expect.closeTo(height, 4), 30], offset: [0, expect.closeTo(height / 2, 4), 0] })
    expect(out.slice(1).some((e) => e.components.collider || e.components.body)).toBe(false)
  })

  it('a collision shape sized by hand stays on the object', async () => {
    const { out } = await split(entity({ model: { file: 'yard.glb' }, collider: { shape: 'box', size: [30, 1, 30] } }))
    expect(out[0]!.components.collider).toMatchObject({ shape: 'box', size: [30, 1, 30] })
    expect(out.slice(1).some((e) => e.components.collider)).toBe(false)
  })
})

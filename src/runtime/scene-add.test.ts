import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from './testing'
import { sceneSpec } from './scene-add'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const entity = (id: string, extra: object = {}) => ({ id, name: id, ...extra })
const scene = (name: string, entities: object[]) => ({ format: 'foliage.scene', name, mode: '3d', entities })

describe('game.addScene', () => {
  const room = scene('Room', [
    entity('table', { transform: { position: [1, 0, 0] } }),
    entity('cup', { parent: 'table', transform: { position: [0, 1, 0] } }),
    entity('switch', { components: { behaviors: { Teleport: { to: 'table' } } } }),
  ])

  it('puts another scene’s objects under one object, moved together, and takes them out together', async () => {
    t = await createTestGame(scene('Main', [entity('cam', { components: { camera: {} } })]), [], { scenes: { 'scenes/room.scene.json': room } })
    const camera = t.game.camera
    const added = await t.game.addScene('scenes/room.scene.json', { position: [10, 0, 0] })
    t.step(1)
    expect(added.name).toBe('Room')
    const cup = t.game.getEntity('cup')!
    added.object3D.updateMatrixWorld(true)
    expect(cup.object3D.matrixWorld.elements.slice(12, 15)).toEqual([11, 1, 0])
    expect(t.game.camera).toBe(camera)
    // A second one gets ids of its own.
    await t.game.addScene('scenes/room.scene.json')
    expect(t.game.getEntity('cup-2')).toBeTruthy()
    added.destroy()
    expect(t.game.getEntity('cup')).toBeNull()
    expect(t.game.getEntity('cup-2')).toBeTruthy()
  })

  it('what names an object by an id that had to change follows it, and the same word elsewhere stays', () => {
    const doc = { name: 'Room', entities: [
      { id: 'table', name: 'Table', parent: null, enabled: true, components: { mesh: { shape: 'table' } } },
      { id: 'switch', name: 'Switch', parent: null, enabled: true, components: { behaviors: { Teleport: { to: 'table', on: 'table' } }, links: [{ when: 'pulled', do: 'use', target: 'table' }] } },
    ] } as never
    const params = () => ({ to: { type: 'entity', default: null }, on: { type: 'string', default: '' } }) as never
    const flat = JSON.stringify(sceneSpec(doc, (id) => id === 'table', params))
    expect(flat).toContain('"Teleport":{"to":"table-2","on":"table"}')
    expect(flat).toContain('"shape":"table"')
    expect(flat).toContain('"do":"use","target":"table-2"')
    expect(flat).not.toContain('"id":"table"')
    expect(JSON.stringify(sceneSpec(doc, () => false, params))).toContain('"to":"table"')
  })
})

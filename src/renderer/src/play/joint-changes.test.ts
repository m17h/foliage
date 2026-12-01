import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'

let jointChanges: typeof import('./controller').jointChanges
beforeAll(async () => {
  // The controller reaches the main process through window.bridge; nothing here calls it.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(), on: () => () => undefined, send: vi.fn() } })
  ;({ jointChanges } = await import('./controller'))
})

const entity = (id: string, components: Record<string, unknown>) => ({ id, name: id, parent: null, enabled: true, transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }, components })
const scene = (): SceneDoc => ({
  ...createEmptyScene('T'),
  entities: [entity('door', { body: {}, joint: { kind: 'hinge', to: 'frame' } }), entity('frame', {}), entity('old', { joint: { strength: 3 } })],
})

describe('live joint edits while playing', () => {
  it('sends changed, added and removed joints, and nothing for other edits or custom data', () => {
    const before = scene()
    const changed = updateEntity(before, 'door', { components: { joint: { kind: 'hinge', to: 'frame', limits: [-90, 0] } } })
    expect(jointChanges(before, changed)).toEqual([{ type: 'set-joint', entityId: 'door', joint: { kind: 'hinge', to: 'frame', limits: [-90, 0] } }])
    const added = updateEntity(before, 'frame', { components: { joint: { kind: 'rope', length: 2 } } })
    expect(jointChanges(before, added)).toEqual([{ type: 'set-joint', entityId: 'frame', joint: { kind: 'rope', length: 2 } }])
    const removed = updateEntity(before, 'door', { components: { joint: null } })
    expect(jointChanges(before, removed)).toEqual([{ type: 'set-joint', entityId: 'door', joint: null }])
    expect(jointChanges(before, updateEntity(before, 'old', { components: { joint: { strength: 4 } } }))).toEqual([])
    expect(jointChanges(before, updateEntity(before, 'frame', { transform: { position: [1, 0, 0] } }))).toEqual([])
    expect(jointChanges(before, before)).toEqual([])
  })
})

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'

let sequenceChanges: typeof import('./controller').sequenceChanges
beforeAll(async () => {
  // The controller reaches the main process through window.bridge; nothing here calls it.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(), on: () => () => undefined, send: vi.fn() } })
  ;({ sequenceChanges } = await import('./controller'))
})

const entity = (id: string, components: Record<string, unknown>) => ({ id, name: id, parent: null, enabled: true, transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }, components })
const seq = (degrees: number) => ({ length: 2, tracks: [{ target: 'door', property: 'rotation', keys: [{ time: 1, value: [0, degrees, 0] }] }] })
const scene = (): SceneDoc => ({ ...createEmptyScene('T'), entities: [entity('cut', { sequence: seq(90) }), entity('door', {})] })

describe('live sequence edits while playing', () => {
  it('sends changed, added and removed sequences, and nothing for other edits', () => {
    const before = scene()
    const changed = updateEntity(before, 'cut', { components: { sequence: seq(120) } })
    expect(sequenceChanges(before, changed)).toEqual([{ type: 'set-sequence', entityId: 'cut', sequence: seq(120) }])
    const added = updateEntity(before, 'door', { components: { sequence: seq(10) } })
    expect(sequenceChanges(before, added)).toEqual([{ type: 'set-sequence', entityId: 'door', sequence: seq(10) }])
    const removed = updateEntity(before, 'cut', { components: { sequence: null } })
    expect(sequenceChanges(before, removed)).toEqual([{ type: 'set-sequence', entityId: 'cut', sequence: null }])
    expect(sequenceChanges(before, updateEntity(before, 'door', { transform: { position: [1, 0, 0] } }))).toEqual([])
    expect(sequenceChanges(before, before)).toEqual([])
  })
})

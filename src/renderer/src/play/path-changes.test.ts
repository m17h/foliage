import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'

let pathChanges: typeof import('./controller').pathChanges
beforeAll(async () => {
  // The controller reaches the main process through window.bridge; nothing here calls it.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(), on: () => () => undefined, send: vi.fn() } })
  ;({ pathChanges } = await import('./controller'))
})

const withRoute = (): SceneDoc => ({
  ...createEmptyScene('T'),
  entities: [
    { id: 'route', name: 'Route', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { path: { points: [[0, 0, 0], [2, 0, 0]], closed: false, curve: 'straight' } } },
    { id: 'box', name: 'Box', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: {} },
  ],
})

describe('live path edits while playing', () => {
  it('sends the new points of a dragged path, and nothing for other edits', () => {
    const before = withRoute()
    const path = { points: [[0, 0, 0], [3, 1, 0]], closed: false, curve: 'straight' }
    const after = updateEntity(before, 'route', { components: { path } })
    expect(pathChanges(before, after)).toEqual([{ type: 'set-path', entityId: 'route', path }])
    const moved = updateEntity(before, 'box', { transform: { position: [1, 0, 0] } })
    expect(pathChanges(before, moved)).toEqual([])
    expect(pathChanges(before, before)).toEqual([])
  })
})

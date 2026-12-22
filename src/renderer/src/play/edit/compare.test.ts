/** Compare: the game is shown how it was, and nothing the person made moves (play/edit/compare.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type Entity } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'
import type { UiDoc } from '@shared/ui-doc/format'
import { currentHistoryStamp, newEditStamp } from '@/store/history-stamp'
import { sceneStore } from '@/store/scene'
import { uiDocsStore } from '@/ui-docs/store'
import { connectCompare, showAfter, showBefore, useCompare, type CompareLink } from './compare'
import { undoMemory } from './session'
import { pauseEditStore } from './store'

vi.mock('@/components/ui', () => ({ toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/lib/bridge', () => ({ bridge: { invoke: async () => ({ ok: true }), on: () => () => {} } }))

const crate: Entity = { id: 'crate', name: 'Crate', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: {} }
const PATH = 'scenes/yard.scene.json'
const link = { scene: vi.fn<CompareLink['scene']>(), ui: vi.fn<CompareLink['ui']>() }
const move = (x: number) => sceneStore.getState().commit('Move Crate', (d) => updateEntity(d, 'crate', { transform: { ...crate.transform, position: [x, 0, 0] } }))
const x = (doc: { entities: Entity[] }) => doc.entities[0]!.transform.position[0]

beforeEach(() => {
  const doc = { ...createEmptyScene('Yard'), entities: [crate] }
  sceneStore.getState().load(doc, PATH, serializeScene(doc))
  pauseEditStore.setState({ gameScene: PATH })
  move(1)
  connectCompare(link)
})
afterEach(() => {
  connectCompare(null)
  undoMemory.clear()
  uiDocsStore.setState({ docs: {}, past: [], future: [] })
  sceneStore.getState().unload()
  vi.clearAllMocks()
})

it('shows the scene as it was when Play started, moved things where the game had them, then as it is now', () => {
  for (const to of [2, 3]) {
    move(to)
    undoMemory.record(sceneStore.getState().past.at(-1)!.id, new Map([['crate', { position: [to * 10, 0, 0] }]]))
  }
  const { doc, past, future } = sceneStore.getState()
  showBefore()
  expect(useCompare.getState().before).toBe(true)
  const [from, to, poses] = link.scene.mock.calls[0]!
  expect([x(from), x(to)]).toEqual([3, 1])
  // The first step's own memory: where the game had it before any of them.
  expect(poses?.get('crate')).toEqual({ position: [20, 0, 0] })
  showBefore()
  showAfter()
  expect(link.scene).toHaveBeenCalledTimes(2)
  expect([x(link.scene.mock.calls[1]![0]), x(link.scene.mock.calls[1]![1])]).toEqual([1, 3])
  // Looking changed no document and no history.
  expect(sceneStore.getState()).toMatchObject({ doc, past, future })
  showAfter()
  expect(link.scene).toHaveBeenCalledTimes(2)
})

it('shows a UI document as it was before the first change since Play, and as it is now after', () => {
  const ui = (name: string) => ({ name }) as unknown as UiDoc
  const step = (before: string, after: string) => ({ label: 'Move', path: 'ui/hud.ui.json', before: ui(before), after: ui(after), stamp: newEditStamp(false) })
  uiDocsStore.setState({ docs: { 'ui/hud.ui.json': { doc: ui('c'), error: null, loaded: true } }, past: [step('a', 'b'), step('b', 'c')] })
  showBefore()
  expect(link.ui).toHaveBeenLastCalledWith('ui/hud.ui.json', ui('a'))
  showAfter()
  expect(link.ui).toHaveBeenLastCalledWith('ui/hud.ui.json', ui('c'))
  expect(link.scene).not.toHaveBeenCalled()
})

it('starts from the moment Play started', () => {
  connectCompare(link)
  expect(useCompare.getState().since).toBe(currentHistoryStamp())
  showBefore()
  expect(link.scene).not.toHaveBeenCalled()
  showAfter()
})

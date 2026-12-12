import { afterEach, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { addEntity, createEntity, findEntity } from '@shared/scene-ops'
import { copyOfEntity } from '@shared/objects/format'
import { sceneStore } from '@/store/scene'
import { blocksPartMove, unlinkCopies } from './structure'

const info = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui', () => ({ toast: { info } }))

afterEach(() => {
  sceneStore.getState().unload()
  info.mockClear()
})

it('offers to unlink an outer copy in one reversible step and preserves its nested copy', () => {
  let doc = createEmptyScene('Village')
  for (const id of ['house', 'house/door']) {
    const entity = createEntity('box', { id })
    doc = addEntity(doc, { ...entity, components: { ...entity.components, copyOf: { file: id + '.object.json' } } })
  }
  const state = sceneStore.getState
  state().load(doc, 'main.scene.json', serializeScene(doc))
  const link = (id: string) => copyOfEntity(findEntity(state().doc!, id)!)
  unlinkCopies(['house/door'])
  expect(state().doc).toBe(doc)
  expect(blocksPartMove(['house/door'])).toBe(true)
  info.mock.lastCall![1].action.onClick()
  expect(link('house')).toBeNull()
  expect(link('house/door')?.file).toBe('house/door.object.json')
  state().undo()
  expect(state().doc).toBe(doc)
})

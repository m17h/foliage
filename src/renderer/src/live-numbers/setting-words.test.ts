/** Words on the screen that are settings of objects (live-numbers/setting-words.ts, words.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BehaviorInfo } from '@shared/behavior'
import type { ObjectDoc } from '@shared/objects/format'
import type { HostMessage, UiHit } from '@shared/play'
import { createEmptyScene, serializeScene, type Entity } from '@shared/scene'
import { usePlayStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { adoptObject, objectLibrary } from '@/world/library'
import { forgetShownSettings, isSettingWords } from './setting-words'
import { connectLiveGame } from './store'
import { commitWords, wordsById, wordsOnScreen } from './words'

vi.mock('@/components/ui', () => ({ toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/lib/project-files', () => ({ readProjectText: async () => null }))
vi.mock('@/lib/bridge', () => ({ bridge: { invoke: async () => ({ ok: true }), on: () => () => {} } }))

const place = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } as Entity['transform']
const person = (id: string, name: string, values: object): Entity => ({ id, name, parent: null, enabled: true, transform: place, components: { behaviors: { Villager: values } } as Entity['components'] })
const VILLAGER = {
  name: 'Villager',
  source: 'behaviors/Villager.ts',
  params: {
    title: { type: 'string', default: 'A villager' },
    mood: { type: 'select', default: 'happy as ever', options: ['happy as ever', 'sad'] },
    lines: { type: 'list', item: { type: 'string', default: '' }, itemLabel: 'Line', default: ['Nice weather, for once.', 'Mind the ducks.'] },
    asks: { type: 'list', fields: { say: { type: 'string', default: '', label: 'Says' }, coins: { type: 'number', default: 1 } }, default: [] },
  },
} as unknown as BehaviorInfo

const bubble = (said: string, owner?: string): UiHit => ({ kind: 'code', label: 'UI made by Bubbles', rect: { x: 0, y: 0, width: 9, height: 9 }, said: [said], ...(owner ? { owner } : {}) })
const say = (said: string, owner?: string) => wordsOnScreen(bubble(said, owner), []).map((w) => (isSettingWords(w) ? `${w.label} of ${w.owner}` : w.label))

let posted: HostMessage[]
beforeEach(() => {
  posted = []
  connectLiveGame({ post: (m) => (posted.push(m), true), restartGame: () => {} })
  usePlayStore.setState({ behaviors: [VILLAGER] })
  const doc = { ...createEmptyScene('Village'), entities: [person('ann', 'Ann', { lines: ['My roof leaks again.'] }), person('ben', 'Ben', { asks: [{ say: 'Three turnips, please.', coins: 4 }] })] }
  sceneStore.getState().load(doc, 'scenes/village.scene.json', serializeScene(doc))
})
afterEach(() => {
  forgetShownSettings()
  connectLiveGame(null)
  sceneStore.getState().unload()
  objectLibrary.setState({ docs: {}, errors: {} })
})

it('finds what an object says: its own lines, a table, and the behavior’s lines it did not change', () => {
  expect(say('My roof leaks again.')).toEqual(['Line 1 of Ann'])
  expect(say('Three turnips, please.')).toEqual(['Asks 1, says of Ben'])
  expect(say('Mind the ducks.')).toEqual(['Line 2 of Ben'])
  // The one that drew it comes first; a choice from a list is not words someone wrote.
  expect(say('A villager', 'ben')[0]).toBe('Title of Ben')
  expect(say('happy as ever')).toEqual([])
})

it('retyping changes the setting as one undo step, and what is on the screen follows, also on undo', () => {
  const [line] = wordsOnScreen(bubble('Mind the ducks.'), [])
  commitWords(line!, 'Mind the geese.')
  const lines = () => (sceneStore.getState().doc!.entities[1]!.components.behaviors as Record<string, { lines?: string[] }>).Villager!.lines
  // A list the object had not changed is its own from now on, with the other lines kept.
  expect(lines()).toEqual(['Nice weather, for once.', 'Mind the geese.'])
  expect(wordsById(line!.id)?.value).toBe('Mind the geese.')
  expect(posted).toContainEqual({ type: 'swap-words', from: 'Mind the ducks.', to: 'Mind the geese.' })
  sceneStore.getState().undo()
  expect(lines()).toBeUndefined()
  expect(posted.at(-1)).toEqual({ type: 'swap-words', from: 'Mind the geese.', to: 'Mind the ducks.' })
})

it('finds the words of a reusable object the game makes while playing, but the scene’s own first', () => {
  adoptObject('assets/objects/trader.object.json', { format: 'foliage.object', version: 1, id: 'o', name: 'Trader', entities: [person('root', 'Trader', { title: 'The salt trader', lines: ['My roof leaks again.'] })] } as unknown as ObjectDoc)
  expect(say('The salt trader')).toEqual(['Title of Trader'])
  expect(say('My roof leaks again.')).toEqual(['Line 1 of Ann'])
})

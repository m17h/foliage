/**
 * An effect game code spawned, clicked in the paused game (play/edit/actions.ts): what played it, the
 * words for Ask AI, and "Make my own from this", which copies the built-in into the project and points
 * the maker's setting at the copy as one undo step.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Matrix4 } from 'three'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import type { PickHit } from '@shared/play'
import { BehaviorInfoSchema } from '@shared/behavior'

const disk = new Map<string, string>()
vi.mock('@/lib/bridge', () => ({
  bridge: {
    invoke: async (channel: string, path: string, text: string) => {
      if (channel === 'project:writeFile') {
        disk.set(path, text)
        return { ok: true }
      }
      return null
    },
    on: () => () => undefined,
    send: () => undefined,
  },
}))
vi.mock('@/shell/agent-handoff', () => ({ draftAgentRequest: () => undefined }))
vi.mock('@/panels/code/code-store', () => ({ openCodeView: () => undefined }))
vi.mock('../controller', () => ({ currentSession: () => null }))
const { sceneStore } = await import('@/store/scene')
const { playStore } = await import('@/store/play')
const { madeFacts } = await import('@/tags/kinds/game')
const { effectSetting, makerLine, ownSpawnedEffect, spawnedEffect } = await import('./actions')
const { reset } = await import('@/effects/effect-files')

const PATH = 'scenes/main.scene.json'

function open(): void {
  const doc: SceneDoc = {
    ...createEmptyScene(),
    entities: [{ id: 'coin', name: 'Coin', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { behaviors: { Pickup: {} } } }],
  }
  sceneStore.getState().load(doc, PATH, JSON.stringify(doc))
  playStore.setState({ behaviors: [BehaviorInfoSchema.parse({ name: 'Pickup', params: { effect: { type: 'effect', default: 'magic-sparkle', label: 'Effect' } } })] })
}

const sparkle: PickHit = {
  id: 'effect-4',
  name: 'Magic sparkle',
  chain: ['effect-4'],
  behaviors: [],
  kind: 'Effect',
  inScene: false,
  point: [0, 1, 0],
  normal: null,
  pose: { local: { position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, world: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, parent: null, parentWorld: new Matrix4().toArray(), bounds: null },
  effect: 'builtin:magic-sparkle',
  madeBy: { by: { entityId: 'coin', entityName: 'Coin', behavior: 'Pickup' }, param: 'effect' },
}

describe('an effect the game spawned, in the paused game', () => {
  beforeEach(() => {
    disk.clear()
    reset()
    open()
  })
  afterEach(() => sceneStore.getState().unload())

  it('says what played it and which setting chose it', async () => {
    expect(spawnedEffect(sparkle)).toBe('builtin:magic-sparkle')
    expect(makerLine(sparkle)).toBe('played by Pickup on Coin')
    expect(effectSetting(sparkle)).toEqual({ entityId: 'coin', behavior: 'Pickup', param: 'effect', label: 'Effect' })
    expect((await madeFacts(sparkle)).facts).toMatchObject({ name: 'Magic sparkle', effect: 'builtin:magic-sparkle', madeBy: { behavior: 'Pickup', on: 'Coin', id: 'coin' }, chosenBySetting: 'effect' })
    // An object's own effect is not a spawned one.
    expect(spawnedEffect({ ...sparkle, inScene: true })).toBeNull()
  })

  it('"Make my own from this" copies the built-in and points the setting at the copy, one undo step', async () => {
    const path = await ownSpawnedEffect(sparkle)
    expect(path).toBe('effects/my-magic-sparkle.effect.json')
    expect(JSON.parse(disk.get(path!)!).name).toBe('My magic sparkle')
    const coin = sceneStore.getState().doc!.entities[0]!
    expect((coin.components.behaviors as Record<string, Record<string, unknown>>).Pickup!.effect).toBe(path)
    sceneStore.getState().undo()
    expect((sceneStore.getState().doc!.entities[0]!.components.behaviors as Record<string, Record<string, unknown>>).Pickup!.effect).toBeUndefined()
    // Without a setting naming it, there is nothing to point at the copy.
    expect(await ownSpawnedEffect({ ...sparkle, madeBy: { by: null } })).toBeNull()
  })
})

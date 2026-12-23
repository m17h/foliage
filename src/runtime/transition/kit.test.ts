/**
 * Scene transitions through the gameplay kit, played headlessly: GameRules' "Scene change" is the
 * scene's transition, a change can ask for another kind over its color and times, a scene without
 * GameRules (or an old project) keeps the plain black fade, and game code's `game.transition` covers.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from '../testing'
import { sceneFade, sceneTransition, transitionFor } from '../gameplay'
import { DEFAULT_TRANSITION } from '@shared/transition/format'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const scene = (rules: Record<string, unknown> | null) => ({
  format: 'foliage.scene',
  name: 'Level',
  mode: '2d',
  gravity: [0, 0, 0],
  entities: [{ id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5 }, behaviors: rules ? { GameRules: rules } : {} } }],
})

describe('scene transitions in the kit', () => {
  it('a scene without GameRules, and GameRules as old projects have them, keep the black half-second fade', async () => {
    t = await createTestGame(scene(null))
    t.step(1)
    expect(sceneTransition(t.game)).toEqual(DEFAULT_TRANSITION)
    t.dispose()
    t = await createTestGame(scene({ transitionTime: 0.8, transitionColor: '#ffffff' }))
    t.step(1)
    expect(sceneTransition(t.game)).toEqual({ ...DEFAULT_TRANSITION, out: 0.4, in: 0.4, color: '#ffffff' })
    expect(sceneFade(t.game)).toEqual({ seconds: 0.8, color: '#ffffff' })
  })

  it("GameRules' Scene change is the scene's transition; a change can ask for another kind over its color and times", async () => {
    t = await createTestGame(scene({ transition: 'iris', transitionColor: '#203040', transitionOut: 0.4, transitionIn: 0.7, transitionEase: 'steps' }))
    t.step(1)
    expect(sceneTransition(t.game)).toMatchObject({ kind: 'iris', color: '#203040', out: 0.4, in: 0.7, ease: 'steps', at: 'player' })
    expect(transitionFor(t.game, 'auto')).toEqual(sceneTransition(t.game))
    expect(transitionFor(t.game, 'wipe')).toMatchObject({ kind: 'wipe', color: '#203040', out: 0.4, in: 0.7 })
    expect(transitionFor(t.game, 'none')).toBeNull()
  })

  it('None (cut) has no transition, and a change can still ask for one', async () => {
    t = await createTestGame(scene({ transition: 'none' }))
    t.step(1)
    expect(sceneTransition(t.game)).toBeNull()
    expect(transitionFor(t.game, 'dissolve')).toMatchObject({ kind: 'dissolve', out: DEFAULT_TRANSITION.out })
  })

  it("a picture of the project's own, and one drawn by the game's code, are settings like any other", async () => {
    t = await createTestGame(scene({ transition: 'art/swirl.png' }))
    t.step(1)
    expect(sceneTransition(t.game)).toMatchObject({ kind: 'picture', picture: 'art/swirl.png' })
    t.game.transition.add('ink', () => {})
    expect(transitionFor(t.game, 'ink')).toMatchObject({ kind: 'own', own: 'ink' })
  })

  it('game code can cover the view and uncover it', async () => {
    t = await createTestGame(scene(null))
    await t.game.transition.out('iris')
    expect(t.game.transition.covered).toBe(true)
    await t.game.transition.in()
    expect(t.game.transition.covered).toBe(false)
  })
})

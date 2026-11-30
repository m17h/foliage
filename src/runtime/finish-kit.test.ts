/**
 * The finish-a-game kit (Phase 3): the game's own pause (game.pause(), the
 * pausedUpdate hook, GameRules' pause menu), saved progress (what a save
 * holds, Continue, New game, robustness) and how existing projects behave.
 * Played headlessly with real physics, as players get it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { defineBehavior } from './behaviors'
import { createTestGame, type TestGame } from './testing'
import { inventoryOf, checkpointOf, focusLost } from './gameplay'
import { parseSave, SaveStore, memoryBackend, SAVE_FORMAT } from './save'
import { groupLevel, DEFAULT_VOLUMES } from './sound/mixer'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
type Rules = { state: string; lives: number | null; menuOpen: boolean }

function topDown(rules: Record<string, unknown> | null, extra: unknown[] = [], heroAt: [number, number, number] = [0, 0, 0]) {
  return {
    format: 'foliage.scene',
    name: 'Test',
    mode: '2d',
    gravity: [0, 0, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625 }, behaviors: rules ? { GameRules: rules } : {} } },
      { id: 'player', name: 'Hero', transform: { position: heroAt }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { TopDownCharacter: {}, Health: { max: 3 } } } },
      ...extra,
    ],
  }
}
const coin = (id: string, x: number) => ({ id, name: 'Coin', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'sphere', size: [0.4, 0.4, 0.4], trigger: true }, behaviors: { Pickup: { name: 'coins' } } } })
const flag = (id: string, x: number) => ({ id, name: 'Flag', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'box', size: [0.6, 0.6, 1], trigger: true }, behaviors: { Checkpoint: {} } } })
const chest = (id: string, x: number) => ({ id, name: 'Chest', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'box', size: [0.8, 0.8, 1] }, behaviors: { Chest: { gives: 'gems', amount: 5 } } } })

const rules = () => t!.world.getEntity('cam')!.get('GameRules') as unknown as Rules
const hero = () => t!.world.getEntity('player')!
const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])
const press = (code: string) => {
  key(code, true)
  t!.step(1)
  key(code, false)
  t!.step(1)
}
const savedJson = () => JSON.parse(t!.saved.text ?? 'null')

describe('game.pause(): the game pausing itself', () => {
  const Probe = defineBehavior({
    name: 'Probe',
    setup({ game }) {
      let updates = 0
      let paused = 0
      let jumps = 0
      let timer = 0
      game.after(0.5, () => timer++)
      return {
        get counts() {
          return { updates, paused, jumps, timer }
        },
        update() {
          updates++
          if (game.input.pressed('jump')) jumps++
        },
        pausedUpdate() {
          paused++
        },
      }
    },
  })
  const modules = [{ path: 'behaviors/Probe.ts', exports: { default: Probe } }]
  const scene = () => ({
    format: 'foliage.scene',
    name: 'Pause',
    mode: '3d',
    gravity: [0, -9.81, 0],
    entities: [
      { id: 'probe', name: 'Probe', components: { behaviors: { Probe: {} } } },
      { id: 'ball', name: 'Ball', transform: { position: [0, 10, 0] }, components: { body: { kind: 'dynamic' }, collider: { shape: 'sphere' } } },
    ],
  })

  it('stops game time, physics, timers and update; only pausedUpdate runs; keys pressed while paused are forgotten', async () => {
    t = await createTestGame(scene(), modules)
    const probe = () => t!.world.getEntity('probe')!.get('Probe') as unknown as { counts: { updates: number; paused: number; jumps: number; timer: number } }
    const ball = () => t!.world.getEntity('ball')!
    t.step(5)
    expect(probe().counts.updates).toBe(5)
    t.game.pause()
    expect(t.game.paused).toBe(true)
    const y = ball().position.y
    const elapsed = t.game.time.elapsed
    t.step(60)
    expect(ball().position.y).toBe(y)
    expect(t.game.time.elapsed).toBe(elapsed)
    expect(probe().counts).toMatchObject({ updates: 5, paused: 60, timer: 0 })
    // Space pressed and let go while paused (the key that picks "Resume") doesn't jump afterwards.
    key('Space', true)
    t.step(1)
    t.game.resume()
    t.step(1)
    key('Space', false)
    t.step(30)
    expect(probe().counts.jumps).toBe(0)
    expect(ball().position.y).toBeLessThan(y)
    expect(probe().counts.timer).toBe(1)
  })

  it('keeps the editor’s Play pause apart: the clock’s paused flag is not the game’s', async () => {
    t = await createTestGame(scene(), modules)
    t.clock.paused = true
    expect(t.game.paused).toBe(false)
    t.clock.paused = false
    t.game.pause()
    expect(t.clock.paused).toBe(false)
    expect(t.clock.held).toBe(true)
  })
})

describe('GameRules: the pause menu', () => {
  it('Esc opens it: the world freezes and the hero ignores keys; Esc again resumes', async () => {
    t = await createTestGame(topDown({ goal: 'none' }))
    t.step(10)
    press('Escape')
    expect(t.game.paused).toBe(true)
    expect(rules().menuOpen).toBe(true)
    const x = hero().position.x
    key('KeyD', true)
    t.step(30)
    key('KeyD', false)
    expect(hero().position.x).toBe(x)
    press('Escape')
    expect(t.game.paused).toBe(false)
    expect(rules().menuOpen).toBe(false)
    // Walking works again.
    key('KeyD', true)
    t.step(20)
    key('KeyD', false)
    expect(hero().position.x).toBeGreaterThan(x + 0.2)
  })

  it('Restart level starts the level over, unpaused, and puts the coins back', async () => {
    t = await createTestGame(topDown({ goal: 'none' }, [coin('c1', 2)]))
    t.step(3)
    hero().position.set(2, 0, 0)
    t.step(5)
    expect(inventoryOf(t.game).count('coins')).toBe(1)
    press('Escape')
    t.step(10)
    // A held arrow moves the pick once (the arrows also move "move": counted once together).
    key('ArrowDown', true)
    t.step(12)
    key('ArrowDown', false)
    t.step(2)
    press('Enter')
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
    t.step(2)
    expect(t.game.paused).toBe(false)
    expect(inventoryOf(t.game).count('coins')).toBe(0)
    expect(t.world.getEntity('c1')).not.toBeNull()
    expect(hero().position.x).toBeCloseTo(0, 1)
  })

  it('pauses when the window loses focus (an exported game), unless that setting is off', async () => {
    t = await createTestGame(topDown({ goal: 'none' }))
    t.step(5)
    focusLost(t.game)
    expect(t.game.paused).toBe(true)
    expect(rules().menuOpen).toBe(true)
    t.dispose()
    t = await createTestGame(topDown({ goal: 'none', pauseOnBlur: false }))
    t.step(5)
    focusLost(t.game)
    expect(t.game.paused).toBe(false)
  })

  it('stays out of the way of a game whose own code reads the pause keys, and when turned off', async () => {
    const OwnPause = defineBehavior({
      name: 'OwnPause',
      setup({ game }) {
        let opened = 0
        return {
          get opened() {
            return opened
          },
          update() {
            if (game.input.pressed('pause')) opened++
          },
        }
      },
    })
    t = await createTestGame(topDown({ goal: 'none' }, [{ id: 'own', name: 'Menu', components: { behaviors: { OwnPause: {} } } }]), [{ path: 'behaviors/OwnPause.ts', exports: { default: OwnPause } }])
    t.step(5)
    press('Escape')
    expect(t.game.paused).toBe(false)
    expect((t.world.getEntity('own')!.get('OwnPause') as unknown as { opened: number }).opened).toBe(1)
    t.dispose()
    t = await createTestGame(topDown({ goal: 'none', pauseMenu: 'off' }))
    t.step(5)
    press('Escape')
    expect(t.game.paused).toBe(false)
  })
})

describe('Saved progress', () => {
  const level = () => [coin('c1', 2), coin('c2', 6), flag('cp', 4), chest('box', -3)]

  it('saves at a checkpoint: the scene, the checkpoint, lives, inventory and the coins taken', async () => {
    t = await createTestGame(topDown({ goal: 'none', save: 'on' }, level()))
    t.step(3)
    // Saved as play started (a fresh level).
    expect(savedJson()?.format).toBe(SAVE_FORMAT)
    expect(savedJson().progress.checkpoint).toBeNull()
    hero().position.set(2, 0, 0)
    t.step(5)
    hero().position.set(4, 0, 0)
    t.step(5)
    const save = savedJson()
    expect(save.progress.scene).toBe('scenes/main.scene.json')
    expect(save.progress.checkpoint).toEqual([4, 0, 0])
    expect(save.progress.inventory).toEqual([expect.objectContaining({ name: 'coins', count: 1 })])
    expect(save.progress.done['scenes/main.scene.json']).toMatchObject({ c1: 'taken', cp: 'reached' })
  })

  it('“Always” without a title continues by itself: back at the checkpoint, the coin stays taken, the chest stays open, nothing is given twice', async () => {
    t = await createTestGame(topDown({ goal: 'none', save: 'on' }, level()))
    t.step(3)
    hero().position.set(2, 0, 0)
    t.step(5)
    ;(t.world.getEntity('box')!.get('Chest') as unknown as { open(): void }).open()
    hero().position.set(4, 0, 0)
    t.step(5)
    const text = t.saved.text
    t.dispose()
    t = await createTestGame(topDown({ goal: 'none', save: 'on' }, level()), [], { save: text })
    // The continue happens as the game starts (a scene load).
    await new Promise((r) => setTimeout(r, 0))
    t.step(3)
    expect(t.world.getEntity('c1')).toBeNull()
    expect(t.world.getEntity('c2')).not.toBeNull()
    expect(hero().position.x).toBeCloseTo(4, 1)
    expect(checkpointOf(t.game)?.x).toBeCloseTo(4, 3)
    expect(inventoryOf(t.game).count('coins')).toBe(1)
    expect(inventoryOf(t.game).count('gems')).toBe(5)
    expect((t.world.getEntity('box')!.get('Chest') as unknown as { opened: boolean }).opened).toBe(true)
    // Restart level after Continue: the level as it began, fair (no coin counted twice).
    press('Escape')
    t.step(10)
    press('ArrowDown')
    press('Enter')
    await new Promise((r) => setTimeout(r, 0))
    t.step(2)
    expect(t.world.getEntity('c1')).not.toBeNull()
    expect(inventoryOf(t.game).count('coins')).toBe(0)
  })

  it('the title card offers Continue and New game; New game asks first (Back is picked) and then starts fresh', async () => {
    const save = JSON.stringify({ format: SAVE_FORMAT, version: 1, savedAt: 1, progress: { scene: 'scenes/main.scene.json', checkpoint: [4, 0, 0], lives: 2, inventory: [{ name: 'coins', count: 1 }], entry: [], done: { 'scenes/main.scene.json': { c1: 'taken' } } }, values: { best: 12 } })
    t = await createTestGame(topDown({ goal: 'none', title: true }, level()), [], { save })
    t.step(20)
    expect(rules().state).toBe('title')
    // New game: a question first, with Back picked.
    press('ArrowDown')
    press('Enter')
    t.step(20)
    press('Enter')
    t.step(20)
    expect(rules().state).toBe('title')
    expect(t.game.save.hasProgress).toBe(true)
    press('ArrowDown')
    press('Enter')
    t.step(20)
    press('ArrowUp')
    press('Enter')
    expect(rules().state).toBe('playing')
    expect(t.game.save.get('best')).toBeUndefined()
    expect(savedJson().progress.checkpoint).toBeNull()
    expect(t.world.getEntity('c1')).not.toBeNull()
  })

  it('Continue on the title card puts the run back where it was saved', async () => {
    const save = JSON.stringify({ format: SAVE_FORMAT, version: 1, savedAt: 1, progress: { scene: 'scenes/main.scene.json', checkpoint: [4, 0, 0], lives: 2, inventory: [{ name: 'coins', count: 1 }], entry: [], done: { 'scenes/main.scene.json': { c1: 'taken' } } }, values: {} })
    t = await createTestGame(topDown({ goal: 'none', title: true, lives: 3, useLives: 'on' }, level()), [], { save })
    t.step(20)
    press('Enter')
    await new Promise((r) => setTimeout(r, 0))
    t.step(3)
    expect(rules().state).toBe('playing')
    expect(rules().lives).toBe(2)
    expect(t.world.getEntity('c1')).toBeNull()
    expect(hero().position.x).toBeCloseTo(4, 1)
  })

  it('in the editor’s Play, a saved game continues by itself only from the main scene (as the exported game would)', async () => {
    const save = JSON.stringify({ format: SAVE_FORMAT, version: 1, savedAt: 1, progress: { scene: 'scenes/main.scene.json', checkpoint: [4, 0, 0], lives: null, inventory: [], entry: [], done: {} }, values: {} })
    t = await createTestGame(topDown({ goal: 'none', save: 'on' }, level()), [], { save, editor: true, scenePath: 'scenes/other.scene.json' })
    await new Promise((r) => setTimeout(r, 0))
    t.step(3)
    expect(t.game.scenePath).toBe('scenes/other.scene.json')
    expect(hero().position.x).toBeCloseTo(0, 1)
  })

  it('existing projects: GameRules without the new settings doesn’t save (no title screen), and its other screens work as before', async () => {
    t = await createTestGame(topDown({ goal: 'none' }, level()))
    t.step(3)
    hero().position.set(4, 0, 0)
    t.step(5)
    expect(t.saved.text).toBeNull()
  })

  it('game.save keeps values for game code, written with the progress', async () => {
    t = await createTestGame(topDown(null))
    t.game.save.set('bestTime', 42)
    expect(t.game.save.get('bestTime')).toBe(42)
    expect(t.game.save.get('missing', 'none')).toBe('none')
    expect(() => t!.game.save.set('bad', () => 1)).toThrow(/plain data/)
    expect(t.game.save.write()).toBe(true)
    expect(savedJson().values).toEqual({ bestTime: 42 })
    t.game.save.clear()
    expect(t.saved.text).toBeNull()
    expect(t.game.save.exists).toBe(false)
  })
})

describe('Saves fail soft', () => {
  it('reads broken, foreign and newer saves as "no save" with a reason, never throwing', () => {
    expect(parseSave('{not json')).toEqual({ ok: false, problem: 'broken' })
    expect(parseSave('{"format":"something.else","version":1}')).toEqual({ ok: false, problem: 'broken' })
    expect(parseSave(JSON.stringify({ format: SAVE_FORMAT, version: 99 }))).toEqual({ ok: false, problem: 'newer' })
    expect(parseSave('null')).toEqual({ ok: false, problem: 'broken' })
  })

  it('keeps only what is safe from an old or tampered save', () => {
    const parsed = parseSave(JSON.stringify({
      format: SAVE_FORMAT,
      version: 1,
      progress: { scene: '../../secret.scene.json', checkpoint: [1, 2, 3] },
      values: { ok: 1 },
    }))
    expect(parsed.ok && parsed.record.progress).toBeNull()
    expect(parsed.ok && parsed.record.values).toEqual({ ok: 1 })
    const odd = parseSave(JSON.stringify({ format: SAVE_FORMAT, version: 1, progress: { scene: 'scenes/a.scene.json', checkpoint: [1, 'x', 3], lives: 'many', inventory: [{ name: 'coins', count: -4 }, { name: 'keys', count: 2 }, 7], done: { 'scenes/a.scene.json': { door: { open: true } }, bad: {} } } }))
    expect(odd.ok && odd.record.progress).toEqual({ scene: 'scenes/a.scene.json', checkpoint: null, lives: null, inventory: [{ name: 'keys', count: 2 }], entry: [], done: { 'scenes/a.scene.json': { door: { open: true } } } })
  })

  it('a store over a broken save starts fresh and says why once; storage that refuses writes is reported, not thrown', () => {
    const warnings: string[] = []
    const store = new SaveStore(memoryBackend('garbage'), (m) => warnings.push(m))
    expect(store.record).toBeNull()
    expect(store.problem).toBe('broken')
    expect(warnings.length).toBe(1)
    const refusing = new SaveStore({ read: () => null, write: () => false }, (m) => warnings.push(m))
    expect(refusing.write(null)).toBe(false)
    expect(refusing.write(null)).toBe(false)
    expect(warnings.length).toBe(2)
    const unreadable = new SaveStore({ read: () => { throw new Error('denied') }, write: () => false })
    expect(unreadable.problem).toBe('unavailable')
  })

  it('a save whose level is gone from the game starts a new game with a message (headless: the load fails soft)', async () => {
    const save = JSON.stringify({ format: SAVE_FORMAT, version: 1, savedAt: 1, progress: { scene: 'scenes/gone.scene.json', checkpoint: null, lives: null, inventory: [], entry: [], done: {} }, values: {} })
    t = await createTestGame(topDown({ goal: 'none', title: true }), [], { save })
    // The headless game has no files to look at, so its loadScene fails: Continue must not crash the card.
    t.step(20)
    press('Enter')
    await new Promise((r) => setTimeout(r, 0))
    t.step(20)
    expect(t.errors).toEqual([])
    expect(rules().state).toBe('title')
  })
})

describe('The pause dip in the mixer', () => {
  it('quiets the world and softens the music while the game is paused; the menu’s clicks stay', () => {
    expect(groupLevel(DEFAULT_VOLUMES, 'effects', 1, true)).toBe(0)
    expect(groupLevel(DEFAULT_VOLUMES, 'music', 1, true)).toBeCloseTo(0.4)
    expect(groupLevel(DEFAULT_VOLUMES, 'interface', 1, true)).toBe(1)
    expect(groupLevel(DEFAULT_VOLUMES, 'effects', 1)).toBe(1)
  })
})

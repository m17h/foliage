/**
 * The game loop by default (blind quality review, 2026-11-17, Q5): GameRules,
 * played headlessly with real physics.
 *
 * - falls and defeats cost a life; the last one is game over (the player stays
 *   down, the world stops), and Space after a moment starts the level over with
 *   fresh lives; a restart after a defeat keeps the lives left;
 * - goals: reach the exit (the exit's Teleport wins instead of restarting by
 *   itself), collect every coin (an exit before that says "not yet"), survive,
 *   defeat every enemy, and "Automatic" picking one from what the level has;
 * - a time limit loses; starting over puts the run back (coins read "0 / 2"
 *   again, not "2 / 4"), with or without game rules;
 * - a 3D hero's fall off the world costs a life too.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { createTestGame, type TestGame } from './testing'
import { healthOf, inventoryOf, stillInScene, takeCarriedLives, takeRestarted } from './gameplay'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { screensOf } from './ui-doc/screens'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
type Rules = { state: string; lives: number | null; goal: string; time: number }

const camera = (rules: Record<string, unknown> | null) => ({
  id: 'cam',
  name: 'Camera',
  transform: { position: [0, 0, 50] },
  components: { camera: { projection: 'orthographic', orthoSize: 5.625, pixelPerfect: true, pixelsPerUnit: 16 }, behaviors: rules ? { GameRules: rules } : {} },
})

function topDown(rules: Record<string, unknown> | null, extra: unknown[] = [], health: Record<string, unknown> = { max: 3 }) {
  return {
    format: 'foliage.scene',
    name: 'Test',
    mode: '2d',
    gravity: [0, 0, 0],
    entities: [
      camera(rules),
      { id: 'player', name: 'Hero', transform: { position: [0, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { TopDownCharacter: {}, Health: health } } },
      ...extra,
    ],
  }
}

function sideView(rules: Record<string, unknown> | null, extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    name: 'Side',
    mode: '2d',
    gravity: [0, -9.81, 0],
    entities: [
      camera(rules),
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [8, 1, 1] }, components: { collider: { shape: 'box' } } },
      { id: 'player', name: 'Hero', transform: { position: [0, 0.05, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: {}, Health: { max: 3 } } } },
      ...extra,
    ],
  }
}

const coin = (id: string, x: number) => ({ id, name: 'Coin', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'sphere', size: [0.4, 0.4, 0.4], trigger: true }, behaviors: { Pickup: { name: 'coins' } } } })
const exit = (x: number) => ({ id: 'exit', name: 'Exit door', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'box', size: [0.6, 0.6, 1], trigger: true }, behaviors: { Teleport: { finish: true, restartAfter: 0.5 } } } })
const slime = (id: string, x: number, health = true) => ({
  id,
  name: 'Slime',
  transform: { position: [x, 0, 0] },
  components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Enemy: { does: 'guard', sight: 0, hearing: 0, touchDamage: 0, attack: 'none' }, ...(health ? { Health: { max: 1 } } : {}) } },
})

const rules = () => t!.world.getEntity('cam')!.get('GameRules') as unknown as Rules
const hero = () => t!.world.getEntity('player')!
const loads: string[] = []
function stubLoads() {
  loads.length = 0
  ;(t!.game as unknown as { loadScene: (path: string) => Promise<void> }).loadScene = async (path) => {
    loads.push(String(path))
  }
}
const press = (code: string) => {
  t!.input.applySynthetic([{ kind: 'key', code, down: true }])
  t!.step(1)
  t!.input.applySynthetic([{ kind: 'key', code, down: false }])
  t!.step(1)
}
/** Puts the hero far below the level: the platformer's fall reset brings it back. */
const fallOff = () => {
  hero().position.set(0, -40, 0)
  t!.step(2)
}

describe('GameRules: lives, game over and starting over', () => {
  it('each fall costs a life and brings the hero back; the last is game over; Space starts over with fresh lives', async () => {
    t = await createTestGame(sideView({ goal: 'none', lives: 3 }))
    stubLoads()
    t.step(10)
    let lost = 0
    t.events.on('lifeLost', () => lost++)
    expect(rules().lives).toBe(3)
    fallOff()
    expect(rules().lives).toBe(2)
    expect(hero().position.y).toBeGreaterThan(-2)
    expect(rules().state).toBe('playing')
    t.step(60)
    fallOff()
    t.step(60)
    fallOff()
    expect(lost).toBe(3)
    expect(rules().lives).toBe(0)
    expect(rules().state).toBe('lost')
    // The card comes up and the world stands still.
    t.step(40)
    expect(t.game.time.scale).toBe(0)
    // Keys count only after a moment (a jump pressed as the hero fell doesn't restart at once).
    press('Space')
    expect(loads).toEqual([])
    t.step(45)
    press('Space')
    expect(loads.length).toBe(1)
    expect(t.game.time.scale).toBe(1)
    // A new game: no lives carried in.
    expect(takeCarriedLives(t.game)).toBe(null)
    expect(t.errors).toEqual([])
  })

  it('a defeat costs a life and the hero comes back; at the last it stays down (no respawn under the game-over card)', async () => {
    t = await createTestGame(topDown({ goal: 'none', lives: 2, useLives: 'on' }, [], { max: 1 }))
    stubLoads()
    t.step(5)
    healthOf(hero())!.kill()
    expect(rules().lives).toBe(1)
    t.step(90)
    expect(healthOf(hero())!.defeated).toBe(false)
    expect(rules().state).toBe('playing')
    t.step(70)
    healthOf(hero())!.kill()
    expect(rules().state).toBe('lost')
    t.step(180)
    expect(healthOf(hero())!.defeated).toBe(true)
    expect(t.errors).toEqual([])
  })

  it('endless lives never end the game; without GameRules falls and defeats work as before', async () => {
    t = await createTestGame(sideView({ goal: 'none', lives: 0 }))
    t.step(10)
    for (let i = 0; i < 5; i++) {
      fallOff()
      t.step(30)
    }
    expect(rules().state).toBe('playing')
    expect(rules().lives).toBe(null)
    t.dispose()
    t = await createTestGame(sideView(null))
    t.step(10)
    let back = 0
    t.events.on('player-respawned', () => back++)
    fallOff()
    expect(back).toBe(1)
    expect(hero().position.y).toBeGreaterThan(-2)
  })

  it('a restart after a defeat (Health "Restarts the scene") keeps the lives left', async () => {
    t = await createTestGame(topDown({ goal: 'none', lives: 3, useLives: 'on' }, [], { max: 1, atZero: 'restart' }))
    stubLoads()
    t.step(5)
    healthOf(hero())!.kill()
    t.step(90)
    expect(loads.length).toBe(1)
    expect(takeCarriedLives(t.game)).toBe(2)
  })

  it('a title card holds the game until Enter; a restart does not show it again', async () => {
    t = await createTestGame(topDown({ goal: 'none', title: true }))
    stubLoads()
    t.step(2)
    expect(rules().state).toBe('title')
    expect(t.game.time.scale).toBe(0)
    t.step(20)
    press('Enter')
    expect(rules().state).toBe('playing')
    expect(t.game.time.scale).toBe(1)
    ;(rules() as unknown as { restart: () => void }).restart()
    expect(loads.length).toBe(1)
    // The next start of the scene is a restart (GameRules reads this once when it starts).
    expect(takeRestarted(t.game)).toBe(true)
    expect(takeRestarted(t.game)).toBe(false)
  })

  it('a time limit runs out: game over', async () => {
    t = await createTestGame(topDown({ goal: 'none', lives: 3, timeLimit: 1 }))
    t.step(50)
    expect(rules().state).toBe('playing')
    t.step(20)
    expect(rules().state).toBe('lost')
  })
})

describe('GameRules: goals', () => {
  it('reach the exit: the exit wins (the card, not the exit restarting by itself); Enter plays again', async () => {
    t = await createTestGame(topDown({ goal: 'exit' }, [exit(-4)]))
    stubLoads()
    t.step(3)
    let finished = 0
    t.events.on('finished', () => finished++)
    hero().position.set(-4, 0, 0)
    t.step(5)
    expect(finished).toBe(1)
    expect(rules().state).toBe('won')
    t.step(120)
    expect(loads).toEqual([])
    press('Enter')
    expect(loads.length).toBe(1)
  })

  it('collect every coin: the exit says "not yet" first; the last coin wins; starting over puts the coins back', async () => {
    t = await createTestGame(topDown({ goal: 'collect' }, [coin('c1', 3), coin('c2', 5), exit(-4)]))
    stubLoads()
    t.step(3)
    expect(stillInScene(t.game, 'coins')).toBe(2)
    hero().position.set(-4, 0, 0)
    t.step(5)
    expect(rules().state).toBe('playing')
    hero().position.set(3, 0, 0)
    t.step(5)
    expect(inventoryOf(t.game).count('coins')).toBe(1)
    expect(rules().state).toBe('playing')
    hero().position.set(5, 0, 0)
    t.step(5)
    expect(rules().state).toBe('won')
    t.step(100)
    press('Space')
    expect(loads.length).toBe(1)
    // The run is back as the level began: "0 / 2", not "2 / 4", once the level is built again.
    expect(inventoryOf(t.game).count('coins')).toBe(0)
  })

  it('a game event of the game’s own code wins ("Wins on event")', async () => {
    t = await createTestGame(topDown({ goal: 'none', winEvent: 'goal-reached' }))
    t.step(3)
    t.events.emit('goal-reached')
    t.step(2)
    expect(rules().state).toBe('won')
  })

  it('survive: lasting the time wins', async () => {
    t = await createTestGame(topDown({ goal: 'survive', surviveFor: 2 }))
    t.step(100)
    expect(rules().state).toBe('playing')
    t.step(30)
    expect(rules().state).toBe('won')
  })

  it('defeat every enemy: the last one down wins', async () => {
    t = await createTestGame(topDown({ goal: 'defeat' }, [slime('a', 4), slime('b', 6)]))
    t.step(3)
    expect(rules().goal).toBe('defeat')
    healthOf(t.world.getEntity('a'))!.kill()
    t.step(5)
    expect(rules().state).toBe('playing')
    healthOf(t.world.getEntity('b'))!.kill()
    t.step(5)
    expect(rules().state).toBe('won')
  })

  it('"Automatic" picks the exit, else the coins, else the enemies (survive when they can\'t be beaten), else nothing', async () => {
    const goalOf = async (extra: unknown[]) => {
      t?.dispose()
      t = await createTestGame(topDown({}, extra))
      t.step(2)
      return rules().goal
    }
    expect(await goalOf([exit(-4), coin('c', 3)])).toBe('exit')
    expect(await goalOf([coin('c', 3)])).toBe('collect')
    expect(await goalOf([slime('a', 4)])).toBe('defeat')
    expect(await goalOf([slime('a', 4, false)])).toBe('survive')
    expect(await goalOf([])).toBe('none')
  })
})

describe('starting over without game rules', () => {
  it('an exit that ends the level puts the coins back when it starts over (no "10 / 20")', async () => {
    t = await createTestGame(topDown(null, [coin('c1', 3), exit(-4)]))
    stubLoads()
    t.step(3)
    hero().position.set(3, 0, 0)
    t.step(5)
    expect(inventoryOf(t.game).count('coins')).toBe(1)
    hero().position.set(-4, 0, 0)
    t.step(50)
    expect(loads.length).toBe(1)
    expect(inventoryOf(t.game).count('coins')).toBe(0)
  })
})

describe('GameRules: what its cards say and hear', () => {
  const line = () => screensOf(t!.game)!.rules!.read('text')
  const press = (code: string) => {
    t!.input.applySynthetic([{ kind: 'key', code, down: true }])
    t!.step(1)
    t!.input.applySynthetic([{ kind: 'key', code, down: false }])
    t!.step(1)
  }

  it('says "Out of lives" only when they ran out, not when the game itself is lost (what you defend falls)', async () => {
    t = await createTestGame(topDown({ goal: 'none', lives: 3, useLives: 'on' }))
    t.step(5)
    ;(rules() as unknown as { lose(): void }).lose()
    t.step(90)
    expect(rules().state).toBe('lost')
    expect(rules().lives).toBe(3)
    expect(line()).toBe('')
    t.dispose()
    t = await createTestGame(topDown({ goal: 'none', lives: 1, useLives: 'on' }))
    t.step(5)
    healthOf(hero())!.damage(99)
    t.step(150)
    expect(rules().state).toBe('lost')
    expect(line()).toBe('Out of lives')
  })

  it('takes Enter on the title card from its first frame', async () => {
    t = await createTestGame(topDown({ goal: 'none', title: true }))
    expect(rules().state).toBe('title')
    press('Enter')
    expect(rules().state).toBe('playing')
  })

  it('keeps the mouse for the title card: code behind it catches it once play starts', async () => {
    t = await createTestGame(topDown({ goal: 'none', title: true }))
    let asked = 0
    ;(t.game.input as unknown as { requestLock: () => void }).requestLock = () => { asked++ }
    t.game.input.lockPointer()
    expect(asked).toBe(0)
    press('Enter')
    expect(asked).toBe(1)
    t.game.input.lockPointer()
    expect(asked).toBe(2)
  })

  it('still waits a moment on the game-over card (a jump pressed as the player was caught)', async () => {
    t = await createTestGame(topDown({ goal: 'none', lives: 1, useLives: 'on' }))
    t.step(5)
    ;(rules() as unknown as { lose(): void }).lose()
    t.step(32)
    press('Space')
    t.step(5)
    expect(rules().state).toBe('lost')
  })
})

describe('GameRules in 3D', () => {
  it('a third-person hero running off the world loses a life and comes back', async () => {
    const scene = {
      format: 'foliage.scene',
      name: 'Arena',
      mode: '3d',
      entities: [
        { id: 'cam', name: 'Camera', transform: { position: [0, 3, 8] }, components: { camera: {}, behaviors: { ThirdPersonCamera: {}, GameRules: { goal: 'none', lives: 3 } } } },
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [10, 1, 10] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
        { id: 'player', name: 'Player', transform: { position: [0, 0.5, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} }, tags: ['player'] } },
      ],
    }
    t = await createTestGame(scene)
    t.step(10)
    let back = 0
    t.events.on('player-respawned', () => back++)
    for (let i = 0; i < 300 && !back; i++) {
      t.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 1] }])
      t.step(1)
    }
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 0] }])
    expect(back).toBe(1)
    expect(rules().lives).toBe(2)
    t.step(20)
    const at = hero().getWorldPosition(new Vector3())
    expect(at.y).toBeGreaterThan(-1)
    expect(t.errors).toEqual([])
  })
})

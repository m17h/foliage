/**
 * Telling the player what to do and how (blind quality review round 2, Q8), played headlessly:
 *
 * - the goal's count on screen says what it counts, with an icon to match ("Defeated 0 / 2" with a
 *   sword, not a bare "★ 0 / 2"); the survive clock says "Survive";
 * - "Automatic" picks "defeat every enemy" only when the player can defeat them (an attack, a stomp
 *   in a side view, the project's own fighting code), else "survive";
 * - the controls hint is built from the controls and what the character can do, in the names of the
 *   device in use (and follows it); it shows as play starts with the goal, then fades; not again on a
 *   restart; off, or in the user's own words with {action} keys;
 * - lives count only where something can cost one: enemies or hazards that hurt, a time limit, a fall
 *   the player can make (a side view, an open 3D edge), not a walled village; "on" and "off" force it;
 *   they start counting when an enemy turns up later.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from './testing'
import { controlsHint, gameplayUI, healthOf, playerAbilities, playerCanDefeat, playerCanFall } from './gameplay'
import { defineBehavior } from './behaviors'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
type Help = { goal?: string; controls: { keys: string; label: string }[]; text?: string }
type Rules = { state: string; lives: number | null; goal: string; howToPlay: Help; restart(): void }

const camera2d = (rules: Record<string, unknown> | null) => ({
  id: 'cam',
  name: 'Camera',
  transform: { position: [0, 0, 50] },
  components: { camera: { projection: 'orthographic', orthoSize: 5.625 }, behaviors: rules ? { GameRules: rules } : {} },
})
const topDown = (rules: Record<string, unknown> | null, extra: unknown[] = [], hero: Record<string, unknown> = {}) => ({
  format: 'foliage.scene',
  name: 'Top',
  mode: '2d',
  gravity: [0, 0, 0],
  entities: [camera2d(rules), { id: 'player', name: 'Hero', transform: { position: [0, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { TopDownCharacter: hero, Health: { max: 3 } } } }, ...extra],
})
const sideView = (rules: Record<string, unknown> | null, extra: unknown[] = [], hero: Record<string, unknown> = {}) => ({
  format: 'foliage.scene',
  name: 'Side',
  mode: '2d',
  gravity: [0, -9.81, 0],
  entities: [
    camera2d(rules),
    { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [8, 1, 1] }, components: { collider: { shape: 'box' } } },
    { id: 'player', name: 'Hero', transform: { position: [0, 0.05, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: hero, Health: { max: 3 } } } },
    ...extra,
  ],
})
const slime = (id: string, x: number, enemy: Record<string, unknown> = {}) => ({
  id,
  name: 'Slime',
  transform: { position: [x, 0, 0] },
  components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Enemy: { does: 'guard', sight: 0, hearing: 0, attack: 'none', touchDamage: 0, ...enemy }, Health: { max: 1 } } },
})
const sign = (x: number) => ({ id: 'sign', name: 'Sign', transform: { position: [x, 0, 0] }, components: { sprite: SPROUT, collider: { shape: 'box', size: [0.6, 0.6, 1] }, behaviors: { Sign: { text: 'Hello' } } } })
const spikes = (x: number, hazard: Record<string, unknown> = {}) => ({ id: 'spikes', name: 'Spikes', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'box', size: [0.6, 0.6, 1], trigger: true }, behaviors: { Hazard: hazard } } })

/** A 3D level: a ground, optional walls all around, a third-person hero (or another character). */
function arena3d(rules: Record<string, unknown> | null, options: { walls?: boolean; size?: number; character?: string; hero?: Record<string, unknown>; extra?: unknown[] } = {}) {
  const size = options.size ?? 20
  const h = size / 2
  const wall = (id: string, at: number[], scale: number[]) => ({ id, name: 'Wall', transform: { position: at, scale }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } })
  return {
    format: 'foliage.scene',
    name: 'Arena',
    mode: '3d',
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 3, 8] }, components: { camera: {}, behaviors: { ThirdPersonCamera: {}, ...(rules ? { GameRules: rules } : {}) } } },
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [size, 1, size] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
      ...(options.walls
        ? [wall('wn', [0, 1.5, -h], [size, 3, 0.4]), wall('ws', [0, 1.5, h], [size, 3, 0.4]), wall('ww', [-h, 1.5, 0], [0.4, 3, size]), wall('we', [h, 1.5, 0], [0.4, 3, size])]
        : []),
      { id: 'player', name: 'Player', transform: { position: [0, 0.5, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { [options.character ?? 'ThirdPersonCharacter']: options.hero ?? {} }, tags: ['player'] } },
      ...(options.extra ?? []),
    ],
  }
}
const knight = (id: string, x: number) => ({ id, name: 'Knight', transform: { position: [x, 0.5, -5] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Enemy: { does: 'guard', sight: 0, hearing: 0 }, Health: { max: 2 } } } })

const rules = () => t!.world.getEntity('cam')!.get('GameRules') as unknown as Rules
const labels = (help: Help | Help["controls"]) => (Array.isArray(help) ? help : help.controls).map((c) => `${c.keys} ${c.label}`)

describe('the goal on screen says what it is', () => {
  it('defeat: a sword and "Defeated 0 / 2", counting up as they fall', async () => {
    t = await createTestGame(topDown({}, [slime('a', 4), slime('b', 6)]))
    t.step(3)
    expect(rules().goal).toBe('defeat')
    expect(gameplayUI(t.game).statusShown?.goal).toEqual({ icon: 'sword', label: 'Defeated', text: '0 / 2' })
    healthOf(t.world.getEntity('a'))!.kill()
    t.step(3)
    expect(gameplayUI(t.game).statusShown?.goal?.text).toBe('1 / 2')
    expect(rules().howToPlay.goal).toBe('Defeat both enemies')
  })

  it('collect (no HUD showing the counter): its icon and name; survive: the clock says "Survive"', async () => {
    const coin = (id: string, x: number) => ({ id, name: 'Coin', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'sphere', size: [0.4, 0.4, 0.4], trigger: true }, behaviors: { Pickup: { name: 'gems' } } } })
    t = await createTestGame(topDown({ goal: 'collect', collect: 'gems' }, [coin('g1', 3), coin('g2', 5)]))
    t.step(3)
    expect(gameplayUI(t.game).statusShown?.goal).toEqual({ icon: 'gem', label: 'Gems', text: '0 / 2' })
    t.dispose()
    t = await createTestGame(topDown({ goal: 'survive', surviveFor: 30 }))
    t.step(3)
    const st = gameplayUI(t.game).statusShown!
    expect(st.timeLabel).toBe('Survive')
    expect(st.time).toBe('0:30')
    expect(st.goal).toBe(null)
  })
})

describe('"Automatic" picks "defeat" only when the player can defeat them', () => {
  const goalOf = async (scene: unknown, modules: { path: string; exports: Record<string, unknown> }[] = []) => {
    t?.dispose()
    t = await createTestGame(scene, modules)
    t.step(2)
    return rules().goal
  }

  it('a top-down hero swings (defeat); one that doesn\'t attack can only survive', async () => {
    expect(await goalOf(topDown({}, [slime('a', 4)]))).toBe('defeat')
    expect(await goalOf(topDown({}, [slime('a', 4)], { attack: 'none' }))).toBe('survive')
    expect(playerCanDefeat(t!.game)).toBe(false)
  })

  it('a platformer hero stomps (defeat), unless its enemies can\'t be stomped and it has no attack (survive)', async () => {
    expect(await goalOf(sideView({}, [slime('a', 3)]))).toBe('defeat')
    expect(await goalOf(sideView({}, [slime('a', 3, { stomp: false })]))).toBe('survive')
    expect(await goalOf(sideView({}, [slime('a', 3, { stomp: false })], { attack: 'melee' }))).toBe('defeat')
  })

  it('3D: the third-person hero\'s sword defeats (the arenas\' goal); a first-person hero only looks, so survive', async () => {
    expect(await goalOf(arena3d({}, { walls: true, extra: [knight('k1', -2), knight('k2', 2)] }))).toBe('defeat')
    expect(await goalOf(arena3d({}, { walls: true, hero: { attack: 'none' }, extra: [knight('k1', -2)] }))).toBe('survive')
    expect(await goalOf(arena3d({}, { walls: true, character: 'FirstPersonCharacter', extra: [knight('k1', -2)] }))).toBe('survive')
  })

  it('the third-person hero\'s "primary" (a click) swings and the hit lands on an enemy in front', async () => {
    t = await createTestGame(arena3d({}, { walls: true, extra: [{ ...knight('k1', 0), transform: { position: [0, 0.5, -1.3] } }] }))
    t.step(10)
    const health = healthOf(t.world.getEntity('k1'))!
    const before = health.amount
    for (let i = 0; i < 6 && health.amount === before; i++) {
      t.input.applySynthetic([{ kind: 'key', code: 'Mouse0', down: true }])
      t.step(2)
      t.input.applySynthetic([{ kind: 'key', code: 'Mouse0', down: false }])
      t.step(30)
    }
    expect(health.amount).toBeLessThan(before)
    expect(gameplayUI(t.game).statusShown?.goal?.label).toBe('Defeated')
  })

  it('the project\'s own behavior on the player may fight: "defeat" stays', async () => {
    const Blaster = defineBehavior({ name: 'Blaster', setup: () => ({}) })
    const scene = topDown({}, [slime('a', 4)], { attack: 'none' })
    ;(scene.entities[1] as { components: { behaviors: Record<string, unknown> } }).components.behaviors.Blaster = {}
    expect(await goalOf(scene, [{ path: 'behaviors/Blaster.ts', exports: { default: Blaster } }])).toBe('defeat')
  })
})

describe('the controls hint', () => {
  it('third person, keyboard: move, look, jump, attack, sprint, dodge in the keys\' short names', async () => {
    t = await createTestGame(arena3d({}, { walls: true, extra: [knight('k1', 3)] }))
    t.step(2)
    expect(labels(controlsHint(t.game, 'keyboard'))).toEqual(['WASD Move', 'Mouse Look', 'Space Jump', 'Click Attack', 'Shift Sprint', 'Q Dodge'])
    expect(labels(controlsHint(t.game, 'gamepad'))).toEqual(['Left stick Move', 'Right stick Look', 'A Jump', 'RT Attack', 'Left stick click Sprint', 'RB Dodge'])
  })

  it('a peaceful village: no "Attack" with nothing to hit, no "Dodge" with nothing that hurts', async () => {
    t = await createTestGame(arena3d({}, { walls: true }))
    t.step(2)
    expect(labels(controlsHint(t.game, 'keyboard'))).toEqual(['WASD Move', 'Mouse Look', 'Space Jump', 'Shift Sprint'])
    expect(playerAbilities(t.game).attack).not.toBe(null)
  })

  it('a platformer: left and right keys, jump; attack, dash and use only when it can', async () => {
    t = await createTestGame(sideView({}))
    t.step(2)
    expect(labels(controlsHint(t.game, 'keyboard'))).toEqual(['A D Move', 'Space Jump'])
    t.dispose()
    t = await createTestGame(sideView({}, [sign(2), slime('a', 3)], { attack: 'melee', dashSpeed: 14 }))
    t.step(2)
    expect(labels(controlsHint(t.game, 'keyboard'))).toEqual(['A D Move', 'Space Jump', 'Click Attack', 'Q Dash', 'E Use'])
    expect(playerAbilities(t.game).stomps).toBe(true)
  })

  it('a hero whose ↑ jumps too says so (keyboard only)', async () => {
    t = await createTestGame(sideView({}, [], { upJumps: true }))
    t.step(2)
    expect(labels(controlsHint(t.game, 'keyboard'))).toEqual(['A D Move', 'Space / W Jump'])
    expect(labels(controlsHint(t.game, 'gamepad')).find((l) => l.endsWith('Jump'))).not.toMatch(/\//)
  })

  it('shows with the goal as play starts, follows the device, fades after its time, and not again on a restart', async () => {
    t = await createTestGame(topDown({ helpFor: 2 }, [slime('a', 4)]))
    t.step(2)
    const shown = () => gameplayUI(t!.game).helpShown
    expect(shown()?.goal).toBe('Defeat the enemy')
    expect(labels(shown()!)).toContain('WASD Move')
    expect(labels(shown()!)).toContain('Click Attack')
    t.input.device = 'gamepad'
    t.step(1)
    expect(labels(shown()!)).toContain('Left stick Move')
    t.step(130)
    expect(shown()).toBe(null)
  })

  it('off, or in the user\'s own words with {action} keys (on the device in use)', async () => {
    t = await createTestGame(topDown({ help: false }))
    t.step(2)
    expect(gameplayUI(t.game).helpShown).toBe(null)
    t.dispose()
    t = await createTestGame(topDown({ helpText: '{move} to walk, {primary} to swing' }))
    t.step(2)
    expect(gameplayUI(t.game).helpShown?.text).toBe('WASD to walk, Click to swing')
    t.input.device = 'gamepad'
    t.step(1)
    expect(gameplayUI(t.game).helpShown?.text).toBe('Left stick to walk, RT to swing')
  })

  it('with a title card the card says it (the panel doesn\'t also show)', async () => {
    t = await createTestGame(topDown({ title: true }, [slime('a', 4)]))
    t.step(2)
    expect(rules().state).toBe('title')
    expect(gameplayUI(t.game).helpShown).toBe(null)
    expect(labels(rules().howToPlay)).toContain('Click Attack')
    t.input.device = 'gamepad'
    t.step(1)
    expect(labels(rules().howToPlay)).toContain('RT Attack')
    expect(t.errors).toEqual([])
  })

  it('no character, no GameRules: nothing breaks', async () => {
    t = await createTestGame({ format: 'foliage.scene', name: 'Empty', mode: '3d', entities: [{ id: 'cam', name: 'Camera', components: { camera: {}, behaviors: { GameRules: {} } } }] })
    t.step(5)
    expect(controlsHint(t.game)).toEqual([])
    expect(gameplayUI(t.game).helpShown).toBe(null)
    expect(t.errors).toEqual([])
  })
})

describe('lives only where something can cost one', () => {
  const livesOf = async (scene: unknown) => {
    t?.dispose()
    t = await createTestGame(scene)
    t.step(12)
    return rules().lives
  }

  it('a walled 3D village with nobody to fight: no lives; an open edge, an enemy or a time limit: 3', async () => {
    expect(await livesOf(arena3d({}, { walls: true }))).toBe(null)
    expect(playerCanFall(t!.game)).toBe(false)
    expect(gameplayUI(t!.game).statusShown?.lives ?? null).toBe(null)
    expect(await livesOf(arena3d({}, { walls: false }))).toBe(3)
    expect(playerCanFall(t!.game)).toBe(true)
    expect(await livesOf(arena3d({}, { walls: true, extra: [knight('k1', 2)] }))).toBe(3)
    expect(await livesOf(arena3d({ timeLimit: 60 }, { walls: true }))).toBe(3)
  })

  it('3D platforms over the void (walls far out, holes between): falls count', async () => {
    const scene = arena3d({}, { walls: true, size: 30 })
    // Only a small floor under the hero; the rest of the walled area is a drop.
    ;(scene.entities[1] as { transform: { scale: number[] } }).transform.scale = [4, 1, 4]
    expect(await livesOf(scene)).toBe(3)
  })

  it('2D: a side view can fall (3); top-down can\'t (none), unless a hazard or an enemy can hurt', async () => {
    expect(await livesOf(sideView({}))).toBe(3)
    expect(await livesOf(topDown({}))).toBe(null)
    expect(await livesOf(topDown({}, [spikes(3)]))).toBe(3)
    expect(await livesOf(topDown({}, [spikes(3, { hurts: 'enemies' })]))).toBe(null)
    expect(await livesOf(topDown({}, [slime('a', 4, { touchDamage: 1 })]))).toBe(3)
    // Harmless enemies (no touch, no attack) cost nothing.
    expect(await livesOf(topDown({}, [slime('a', 4)]))).toBe(null)
  })

  it('"Always" and "Never" force it; a lost life with nothing counting just brings the player back', async () => {
    expect(await livesOf(topDown({ useLives: 'on' }))).toBe(3)
    expect(await livesOf(topDown({ useLives: 'off' }, [slime('a', 4, { touchDamage: 1 })]))).toBe(null)
    expect(await livesOf(topDown({}))).toBe(null)
    healthOf(t!.world.getEntity('player'))!.kill()
    t!.step(120)
    expect(rules().state).toBe('playing')
  })

  it('they start counting when an enemy that hurts turns up later', async () => {
    expect(await livesOf(topDown({}))).toBe(null)
    t!.game.spawn(slime('late', 5, { touchDamage: 1 }) as never)
    t!.step(70)
    expect(rules().lives).toBe(3)
  })
})

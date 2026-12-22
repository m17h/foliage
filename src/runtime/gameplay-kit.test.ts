/**
 * The gameplay kit played headlessly with real physics and synthetic input:
 * a top-down hero's sword combo against a slime (Health, flash, defeat,
 * removal), teams, an enemy that notices, chases around a wall and hurts,
 * pickups and the inventory, a locked door and its key, a chest, links
 * (lever → door), hazards and checkpoints, the platformer's stomp, and the
 * 2D physics z lock.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { buildRegistry } from './behaviors'
import { BUILTIN_MODULES } from './builtin'
import { createTestGame, type TestGame } from './testing'
import { BUILTIN_ICONS, healthOf, inventoryOf, damage, iconFor, iconSvg, isBuiltinIcon } from './gameplay'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { GAMEPLAY_BEHAVIORS_REFERENCE, GAME_RULES_REFERENCE } from '@shared/gameplay/reference'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
const KIT = ['Health', 'Enemy', 'Companion', 'Projectile', 'Hazard', 'Pickup', 'Door', 'Switch', 'Chest', 'Breakable', 'Checkpoint', 'TriggerArea', 'Talk', 'Sign', 'Teleport', 'CameraZone', 'Timer', 'DayNightClock', 'Hud', 'GameRules', 'ScreenStyle']

function topDown(extra: unknown[] = [], player: Record<string, unknown> = {}, playerAt: [number, number, number] = [0, 0, 0]) {
  return {
    format: 'foliage.scene',
    name: 'Test',
    mode: '2d',
    gravity: [0, 0, 0],
    sort2d: 'feet',
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625, pixelPerfect: true, pixelsPerUnit: 16 } } },
      {
        id: 'player',
        name: 'Hero',
        transform: { position: playerAt },
        components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { TopDownCharacter: player, Health: { max: 3 } } },
      },
      ...extra,
    ],
  }
}

const slime = (id: string, at: [number, number, number], enemy: Record<string, unknown> = {}, health: Record<string, unknown> = { max: 2 }) => ({
  id,
  name: 'Slime',
  transform: { position: at },
  components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Enemy: enemy, Health: health } },
})

const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])
const press = (code: string) => {
  key(code, true)
  t!.step(1)
  key(code, false)
}

describe('gameplay kit: engine behaviors', () => {
  it('registers every behavior with a category, labels, ranges, events and actions', () => {
    const registry = buildRegistry(BUILTIN_MODULES)
    expect(registry.problems).toEqual([])
    for (const name of KIT) {
      const info = registry.infos.find((i) => i.name === name)!
      expect(info, name).toBeTruthy()
      expect(info.category, `${name} category`).toBeTruthy()
      for (const [k, spec] of Object.entries(info.params)) {
        expect(spec.label, `${name}.${k}`).toBeTruthy()
        if (spec.type === 'number') expect(spec.min !== undefined && spec.max !== undefined, `${name}.${k} range`).toBe(true)
      }
      for (const p of [...(info.events ?? []), ...(info.actions ?? [])]) expect(p.label, `${name} ${p.name}`).toBeTruthy()
    }
    expect(registry.infos.find((i) => i.name === 'Enemy')!.needs.behaviors).toEqual(['Health'])
  })

  it('the AI\'s reference ("gameplay-behaviors", "game-rules") lists every parameter, event and action of every kit behavior', () => {
    const registry = buildRegistry(BUILTIN_MODULES)
    for (const name of [...KIT, 'TopDownCharacter', 'PlatformerCharacter', 'ThirdPersonCharacter']) {
      const info = registry.infos.find((i) => i.name === name)!
      const section = `${GAMEPLAY_BEHAVIORS_REFERENCE}\n${GAME_RULES_REFERENCE}`.split(`### ${name}`)[1]?.split('###')[0] ?? ''
      expect(section, name).not.toBe('')
      for (const key of Object.keys(info.params)) if (!key.startsWith('play')) expect(section, `${name}.${key}`).toContain(`${key}=`)
      for (const e of info.events ?? []) expect(section, `${name} event ${e.name}`).toContain(e.name)
      for (const a of info.actions ?? []) expect(section, `${name} action ${a.name}`).toContain(a.name)
    }
  })

  it('a top-down hero swings a combo that hits a slime in front, which flashes, is pushed back and is defeated and removed', async () => {
    t = await createTestGame(topDown([slime('slime', [1.0, 0, 0], { does: 'guard', sight: 0, hearing: 0, touchDamage: 0, attack: 'none' })]))
    expect(t.errors).toEqual([])
    t.step(5)
    const hero = t.world.getEntity('player')!
    const enemy = t.world.getEntity('slime')!
    // Face right.
    key('KeyD', true)
    t.step(3)
    key('KeyD', false)
    t.step(10)
    const x0 = enemy.position.x
    press('Mouse0')
    t.step(20)
    const h = healthOf(enemy)!
    expect(h.amount).toBe(1)
    expect(enemy.position.x).toBeGreaterThan(x0) // pushed away from the hero
    // Not hurt again by the same swing.
    t.step(10)
    expect(h.amount).toBe(1)
    // A combo: the second swing chained during the first lands before the knockback carries it out of reach.
    healthOf(enemy)!.revive()
    t.step(70)
    enemy.position.set(1.0, 0, 0)
    t.step(2)
    press('Mouse0')
    t.step(8)
    press('Mouse0')
    t.step(40)
    expect(h.defeated).toBe(true)
    t.step(70)
    expect(enemy.destroyed).toBe(true)
    expect(healthOf(hero)!.amount).toBe(3)
  })

  it('enemies never hurt each other; the player hurts them; hazards hurt everyone but are not hurt', async () => {
    t = await createTestGame(topDown([slime('a', [5, 0, 0], { sight: 0, hearing: 0 }), slime('b', [7, 0, 0], { sight: 0, hearing: 0 })]))
    t.step(2)
    const a = t.world.getEntity('a')!
    const b = t.world.getEntity('b')!
    expect(damage(t.game, b, { amount: 1, from: a })).toBe('ignored')
    expect(healthOf(b)!.amount).toBe(2)
    expect(damage(t.game, b, { amount: 1, from: t.world.getEntity('player') })).toBe('hurt')
    expect(damage(t.game, a, { amount: 1, team: 'hazard' })).toBe('hurt')
  })

  it('an enemy notices the player it sees, reacts, chases around a wall and hurts on touch', async () => {
    const wall = { id: 'wall', name: 'Wall', transform: { position: [2.5, 0.5, 0], scale: [0.6, 3, 1] }, components: { collider: { shape: 'box' } } }
    t = await createTestGame(topDown([wall, slime('slime', [5, 0.5, 0], { does: 'guard', sight: 8, hearing: 0, reaction: 0.2, speed: 3 })]))
    t.step(10)
    const enemy = t.world.getEntity('slime')!
    const api = enemy.get('Enemy') as { state: string }
    const heard: string[] = []
    t.game.events.on('noticed', () => heard.push('noticed'))
    // Behind the wall it can't see the player.
    t.step(30)
    expect(api.state).toBe('idle')
    // The player steps out from behind the wall (up).
    t.world.getEntity('player')!.position.set(0, 4.5, 0)
    t.step(30)
    expect(heard).toContain('noticed')
    expect(['chase', 'attack']).toContain(api.state)
    const hero = healthOf(t.world.getEntity('player'))!
    for (let i = 0; i < 300 && hero.amount === 3; i++) t.step(1)
    expect(hero.amount).toBeLessThan(3)
    expect(t.errors).toEqual([])
  })

  it('a coin adds to the inventory; a door is locked without its key and opens with it; a chest gives coins', async () => {
    const coin = { id: 'coin', name: 'Coin', transform: { position: [0.6, 0, 0] }, components: { collider: { shape: 'box', size: [0.4, 0.4, 1], trigger: true }, behaviors: { Pickup: {} } } }
    const keyItem = { id: 'key', name: 'Key', transform: { position: [-5, 0, 0] }, components: { collider: { shape: 'box', size: [0.4, 0.4, 1], trigger: true }, behaviors: { Pickup: { name: 'key', sound: 'builtin:gem' } } } }
    const door = { id: 'door', name: 'Door', transform: { position: [0, 4, 0] }, components: { collider: { shape: 'box' }, behaviors: { Door: { opensWith: 'key' } } } }
    const chest = { id: 'chest', name: 'Chest', transform: { position: [0, -4, 0] }, components: { collider: { shape: 'box' }, behaviors: { Chest: { gives: 'coins', amount: 10 } } } }
    t = await createTestGame(topDown([coin, keyItem, door, chest]))
    t.step(2)
    const inv = inventoryOf(t.game)
    key('KeyD', true)
    t.step(20)
    key('KeyD', false)
    t.step(5)
    expect(inv.count('coins')).toBe(1)
    expect(t.world.getEntity('coin')?.destroyed ?? true).toBe(true)
    const hero = t.world.getEntity('player')!
    const doorApi = t.world.getEntity('door')!.get('Door') as { interact: (by: unknown) => void; opened: boolean; prompt: () => string | null }
    expect(doorApi.prompt()).toBe('Locked')
    doorApi.interact(hero)
    expect(doorApi.opened).toBe(false)
    inv.add('key')
    expect(doorApi.prompt()).toBe('Unlock')
    doorApi.interact(hero)
    expect(doorApi.opened).toBe(true)
    expect(inv.count('key')).toBe(0)
    expect(t.world.getEntity('door')!.collider!.trigger).toBe(true)
    const chestApi = t.world.getEntity('chest')!.get('Chest') as { interact: (by: unknown) => void }
    chestApi.interact(hero)
    expect(inv.count('coins')).toBe(11)
  })

  it('links: pulling a lever opens a door, a trigger area shows... and runs its links once', async () => {
    const lever = { id: 'lever', name: 'Lever', transform: { position: [3, 0, 0] }, components: { collider: { shape: 'box' }, behaviors: { Switch: {} }, links: [{ when: 'on', do: 'open', target: 'gate' }, { when: 'off', do: 'close', target: 'gate' }] } }
    const gate = { id: 'gate', name: 'Gate', transform: { position: [6, 0, 0] }, components: { collider: { shape: 'box' }, behaviors: { Door: { opensWith: 'link' } } } }
    const area = { id: 'area', name: 'Area', transform: { position: [0, -3, 0] }, components: { collider: { shape: 'box', size: [2, 1, 1], trigger: true }, behaviors: { TriggerArea: { once: true } }, links: [{ when: 'entered', do: 'give', value: 'gems 2' }] } }
    t = await createTestGame(topDown([lever, gate, area]))
    t.step(2)
    const hero = t.world.getEntity('player')!
    const gateApi = t.world.getEntity('gate')!.get('Door') as { opened: boolean; interact: (by: unknown) => void }
    gateApi.interact(hero)
    expect(gateApi.opened).toBe(false)
    ;(t.world.getEntity('lever')!.get('Switch') as { interact: (by: unknown) => void }).interact(hero)
    expect(gateApi.opened).toBe(true)
    ;(t.world.getEntity('lever')!.get('Switch') as { interact: (by: unknown) => void }).interact(hero)
    expect(gateApi.opened).toBe(false)
    key('KeyS', true)
    t.step(40)
    key('KeyS', false)
    t.step(3)
    expect(inventoryOf(t.game).count('gems')).toBe(2)
  })

  it('a hazard hurts the player; defeated, the player comes back at the checkpoint with full health', async () => {
    const spikes = { id: 'spikes', name: 'Spikes', transform: { position: [0, -2, 0] }, components: { collider: { shape: 'box', size: [2, 1, 1], trigger: true }, behaviors: { Hazard: { damage: 3 } } } }
    const flag = { id: 'flag', name: 'Flag', transform: { position: [3, 0, 0] }, components: { collider: { shape: 'box', size: [0.6, 1, 1], trigger: true }, behaviors: { Checkpoint: {} } } }
    t = await createTestGame(topDown([spikes, flag], {}, [0, 0, 0]))
    t.step(2)
    const hero = t.world.getEntity('player')!
    key('KeyD', true)
    for (let i = 0; i < 120 && hero.position.x < 3; i++) t.step(1)
    key('KeyD', false)
    t.step(5)
    hero.position.set(0, -2.3, 0)
    t.step(10)
    const h = healthOf(hero)!
    expect(h.defeated).toBe(true)
    t.step(90)
    expect(h.defeated).toBe(false)
    expect(h.amount).toBe(3)
    expect(hero.position.x).toBeCloseTo(3, 0)
  })

  it('a platformer stomps an enemy (it bounces), and touching it from the side hurts', async () => {
    const scene = {
      format: 'foliage.scene',
      name: 'P',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 1] }, components: { collider: { shape: 'box' } } },
        { id: 'player', name: 'Hero', transform: { position: [0, 3, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: {}, Health: { max: 3 } } } },
        slime('slime', [0, 0.02, 0], { does: 'guard', sight: 0, hearing: 0 }, { max: 1 }),
      ],
    }
    t = await createTestGame(scene)
    for (let i = 0; i < 90 && !healthOf(t.world.getEntity('slime'))?.defeated; i++) t.step(1)
    expect(healthOf(t.world.getEntity('slime'))!.defeated).toBe(true)
    expect(healthOf(t.world.getEntity('player'))!.amount).toBe(3)
    expect(t.errors).toEqual([])
  })

  it('side view: a flying enemy hovers off the ground and goes for the player through the air; a walking one stays on its feet', async () => {
    const scene = (sight: number) => ({
      format: 'foliage.scene',
      name: 'Bats',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 1] }, components: { collider: { shape: 'box' } } },
        { id: 'player', name: 'Hero', transform: { position: [-3, 0.02, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: {}, Health: { max: 30 } } } },
        slime('bat', [0, 3, 0], { flies: true, does: 'guard', sight, hearing: 0, touchDamage: 0, attack: 'none' }),
        slime('walker', [6, 3, 0], { does: 'guard', sight: 0, hearing: 0, touchDamage: 0 }),
      ],
    })
    t = await createTestGame(scene(0))
    t.step(120)
    // Two seconds in: the bat still hangs in the air (bobbing), the walker fell to the ground.
    expect(t.world.getEntity('bat')!.position.y).toBeGreaterThan(2)
    expect(t.world.getEntity('walker')!.position.y).toBeLessThan(0.3)
    t.dispose()
    // Seeing the player below, it comes down at them through the air.
    t = await createTestGame(scene(10))
    t.step(150)
    const bat = t.world.getEntity('bat')!.position
    expect(Math.hypot(bat.x + 3, bat.y - 0.5)).toBeLessThan(2)
    expect(t.errors).toEqual([])
  })

  it('an archer\'s bolt flies, hurts an enemy in its way, stops at walls; breakables break and drop; a timer runs out; a teleport moves the player', async () => {
    const crate = { id: 'crate', name: 'Crate', transform: { position: [0, -3, 0] }, components: { collider: { shape: 'box', size: [0.8, 0.8, 1] }, behaviors: { Breakable: { hits: 1 } } } }
    const timer = { id: 'timer', name: 'Timer', components: { behaviors: { Timer: { seconds: 0.5 } }, links: [{ when: 'finished', do: 'give', value: 'ticks 1' }] } }
    const pad = { id: 'pad', name: 'Pad', transform: { position: [-4, 0, 0] }, components: { collider: { shape: 'box', size: [0.6, 0.6, 1], trigger: true }, behaviors: { Teleport: { to: 'exit' } } } }
    const exit = { id: 'exit', name: 'Exit', transform: { position: [-4, 6, 0] }, components: {} }
    t = await createTestGame(topDown([slime('slime', [4, 0, 0], { does: 'guard', sight: 0, hearing: 0, attack: 'none', touchDamage: 0 }), crate, timer, pad, exit], { attack: 'ranged' }))
    t.step(3)
    key('KeyD', true)
    t.step(2)
    key('KeyD', false)
    press('Mouse0')
    for (let i = 0; i < 60 && healthOf(t.world.getEntity('slime'))!.amount === 2; i++) t.step(1)
    expect(healthOf(t.world.getEntity('slime'))!.amount).toBe(1)
    expect(t.game.findByName('Bolt')?.destroyed ?? true).toBe(true) // it stopped where it hit
    // A swing breaks the crate below.
    const hero = t.world.getEntity('player')!
    const actions = (hero.get('TopDownCharacter') as { actions: { attack(): void } }).actions
    key('KeyS', true)
    t.step(2)
    key('KeyS', false)
    t.step(2)
    hero.position.set(0, -2.25, 0)
    t.step(2)
    ;(hero.get('TopDownCharacter') as { facing: { x: number; y: number } }).facing.y = -1
    actions.attack()
    t.step(30)
    expect(t.world.getEntity('crate')?.destroyed ?? true).toBe(true)
    expect(inventoryOf(t.game).count('ticks')).toBe(1)
    // Onto the pad: taken to the exit.
    hero.position.set(-4, 0, 0)
    t.step(5)
    expect(hero.position.y).toBeGreaterThan(5)
    expect(t.errors).toEqual([])
  })

  it('a platformer standing on ground lower than "Respawn below" walks there instead of being sent back every step', async () => {
    const scene = {
      format: 'foliage.scene',
      version: 1,
      name: 'Low',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -22.5, 0], scale: [40, 1, 1] }, components: { collider: { shape: 'box' } } },
        { id: 'player', name: 'Hero', transform: { position: [0, -21, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: {} } } },
      ],
    }
    t = await createTestGame(scene)
    t.step(30)
    const hero = t.world.getEntity('player')!
    expect(hero.position.y).toBeLessThan(-21.5)
    key('KeyD', true)
    t.step(30)
    key('KeyD', false)
    expect(hero.position.x).toBeGreaterThan(1.5)
    expect(t.errors).toEqual([])
  })

  it('an exit that goes nowhere ends the level when asked ("finished", then the scene starts over, once); without it nothing happens', async () => {
    const door = (id: string, x: number, finish: boolean) => ({ id, name: id, transform: { position: [x, 0, 0] }, components: { collider: { shape: 'box', size: [0.6, 0.6, 1], trigger: true }, behaviors: { Teleport: { finish, restartAfter: 0.5 } }, links: [{ when: 'finished', do: 'give', value: `${id} 1` }] } })
    t = await createTestGame(topDown([door('exit', -4, true), door('plain', 4, false)]))
    const loads: string[] = []
    ;(t.game as unknown as { loadScene: (path: string) => Promise<void> }).loadScene = async (path) => {
      loads.push(path)
    }
    const hero = t.world.getEntity('player')!
    t.step(3)
    hero.position.set(4, 0, 0)
    t.step(40)
    expect(inventoryOf(t.game).count('plain')).toBe(0)
    expect(loads).toEqual([])
    hero.position.set(-4, 0, 0)
    t.step(5)
    expect(inventoryOf(t.game).count('exit')).toBe(1)
    expect(loads).toEqual([])
    t.step(40)
    expect(loads).toEqual([t.game.scenePath])
    // Starting over put the run back as the level began (what the finish gave is gone again).
    expect(inventoryOf(t.game).count('exit')).toBe(0)
    hero.position.set(0, 0, 0)
    t.step(5)
    hero.position.set(-4, 0, 0)
    t.step(40)
    // This copy of the level (the stub does not rebuild it) does not finish twice.
    expect(inventoryOf(t.game).count('exit')).toBe(0)
    expect(loads.length).toBe(1)
  })

  it('talking: interact opens it, the player is held, down picks the second choice, and links follow the choice', async () => {
    const npc = {
      id: 'npc',
      name: 'Elder',
      transform: { position: [0, 1.2, 0] },
      components: {
        sprite: SPROUT,
        collider: PLACEHOLDER_COLLIDER,
        behaviors: { Talk: { text: 'The bridge is out.\n\nWill you help?\n> Yes\n> No', later: 'Back again?' } },
        links: [
          { when: 'choice-1', do: 'give', value: 'yes 1' },
          { when: 'choice-2', do: 'give', value: 'no 1' },
        ],
      },
    }
    t = await createTestGame(topDown([npc]))
    const hero = t.world.getEntity('player')!
    const talk = t.world.getEntity('npc')!.get('Talk') as { talking: boolean }
    key('KeyW', true) // face the elder
    t.step(2)
    key('KeyW', false)
    t.step(3)
    press('KeyE')
    t.step(2)
    expect(talk.talking).toBe(true)
    // Held: walking keys do not move the hero while it talks.
    const before = hero.position.clone()
    key('KeyD', true)
    t.step(10)
    key('KeyD', false)
    expect(hero.position.distanceTo(before)).toBeLessThan(0.01)
    press('KeyE') // next page: the question
    t.step(2)
    expect(talk.talking).toBe(true)
    key('KeyS', true) // down: "No"
    t.step(2)
    key('KeyS', false)
    t.step(1)
    press('KeyE')
    await new Promise((r) => setTimeout(r, 0)) // the conversation ends in a promise, between frames
    t.step(3)
    expect(talk.talking).toBe(false)
    expect(inventoryOf(t.game).count('no')).toBe(1)
    expect(inventoryOf(t.game).count('yes')).toBe(0)
    // Free again.
    key('KeyD', true)
    t.step(10)
    key('KeyD', false)
    expect(hero.position.x).toBeGreaterThan(before.x + 0.3)
    expect(t.errors).toEqual([])
  })

  it('a companion follows the player through a gap in a wall', async () => {
    // A wall across the map at y = 3 with a 1.6 m gap at x = 0.
    const wallL = { id: 'wl', name: 'Wall', transform: { position: [-5.8, 3, 0], scale: [10, 0.6, 1] }, components: { collider: { shape: 'box' } } }
    const wallR = { id: 'wr', name: 'Wall', transform: { position: [5.8, 3, 0], scale: [10, 0.6, 1] }, components: { collider: { shape: 'box' } } }
    const pal = { id: 'pal', name: 'Pal', transform: { position: [-4, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Companion: { distance: 1.5 } } } }
    t = await createTestGame(topDown([wallL, wallR, pal]))
    t.step(5)
    const hero = t.world.getEntity('player')!
    const friend = t.world.getEntity('pal')!
    hero.position.set(4, 7, 0) // past the wall, far from the gap's line
    for (let i = 0; i < 600 && hero.position.distanceTo(friend.position) > 2.5; i++) t.step(1)
    expect(friend.position.y).toBeGreaterThan(3.5) // went through
    expect(hero.position.distanceTo(friend.position)).toBeLessThan(2.5)
    expect(t.errors).toEqual([])
  })

  it('every player character uses what is in front with interact: top-down (inside a big trigger area), platformer and 3D', async () => {
    const chest = (at: number[], size: number[]) => ({ id: 'chest', name: 'Chest', transform: { position: at }, components: { collider: { shape: 'box', size }, behaviors: { Chest: {} } } })
    // Top-down, standing in a camera zone: the zone does not hide the chest from interact.
    const zone = { id: 'zone', name: 'Room', transform: { position: [0, 0, 0] }, components: { collider: { shape: 'box', size: [20, 20, 1], trigger: true }, behaviors: { CameraZone: {} } } }
    t = await createTestGame(topDown([zone, chest([0, 1.1, 0], [0.8, 0.5, 1])]))
    key('KeyW', true)
    t.step(3)
    key('KeyW', false)
    t.step(3)
    press('KeyE')
    t.step(2)
    expect(inventoryOf(t.game).count('coins')).toBe(10)
    t.dispose()
    // Platformer: facing right, the chest beside it.
    t = await createTestGame({
      format: 'foliage.scene',
      name: 'P',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 1] }, components: { collider: { shape: 'box' } } },
        { id: 'player', name: 'Hero', transform: { position: [0, 0.5, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: {} } } },
        chest([0.9, 0.25, 0], [0.8, 0.5, 1]),
      ],
    })
    t.step(20)
    press('KeyE')
    t.step(2)
    expect(inventoryOf(t.game).count('coins')).toBe(10)
    t.dispose()
    // 3D: facing -Z, a low chest just ahead (under the chest-high look).
    t = await createTestGame({
      format: 'foliage.scene',
      name: 'D',
      mode: '3d',
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 40] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
        { id: 'player', name: 'Hero', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {} } } },
        chest([0, 0.25, -1.2], [0.8, 0.5, 0.6]),
      ],
    })
    t.step(20)
    press('KeyE')
    t.step(2)
    expect(inventoryOf(t.game).count('coins')).toBe(10)
    expect(t.errors).toEqual([])
  })

  it('2D physics ignores z: changing a body’s z in update only changes where it draws, and says so once', async () => {
    t = await createTestGame(topDown([{ id: 'wall', name: 'Wall', transform: { position: [0.8, 0, 0] }, components: { collider: { shape: 'box', size: [0.5, 4, 1] } } }]))
    t.step(5)
    const hero = t.world.getEntity('player')!
    key('KeyD', true)
    const ys: number[] = []
    for (let i = 0; i < 90; i++) {
      // What the owner's controller did: z from y every frame, while pushing into a wall.
      hero.position.z = -hero.position.y * 0.01
      t.frames(144, 1)
      ys.push(hero.position.y)
    }
    key('KeyD', false)
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.02) // no sliding up the wall
    expect(t.warnings.filter((w) => w.includes('changed its z')).length).toBe(1)
  })

  it('2D: a body put on a parent that draws at another depth keeps its place, with nothing to say about z', async () => {
    t = await createTestGame(topDown([{ id: 'boat', name: 'Boat', transform: { position: [3, 1, 2] } }]))
    t.step(5)
    const hero = t.world.getEntity('player')!
    const place = () => hero.object3D.getWorldPosition(hero.position.clone()).toArray().map((n) => +n.toFixed(3))
    const before = place()
    hero.setParent(t.world.getEntity('boat')!)
    t.frames(144, 20)
    expect(place()).toEqual(before)
    expect(t.warnings.filter((w) => w.includes('changed its z'))).toEqual([])
  })
})

describe('gameplay kit: icons', () => {
  it('counters get an icon from their name; rings have their own (not springs or earrings)', () => {
    expect(['coins', 'Gold', 'gems', 'rings', 'Ring', 'magic_ring', 'spring', 'earrings', 'keys'].map(iconFor)).toEqual(['coin', 'coin', 'gem', 'ring', 'ring', 'ring', 'star', 'star', 'key'])
    expect(isBuiltinIcon('ring')).toBe(true)
    // A hole in the middle: the ring is drawn with no pixel at its center.
    expect(iconSvg('ring')).toContain('viewBox="0 0 9 9"')
    expect(iconSvg('ring')).not.toMatch(/<rect x="4" y="4"/)
  })

  it('draws smooth vector icons (not pixel grids) for the clean and storybook looks, every built-in one', () => {
    for (const name of [...BUILTIN_ICONS, 'life', 'clock', 'sword', 'flag']) {
      const svg = iconSvg(name, { smooth: true })
      expect(svg).toContain('viewBox="0 0 24 24"')
      expect(svg).not.toContain('crispEdges')
      expect(svg).not.toMatch(/<rect x="\d+" y="\d+" width="\d+" height="1"/)
    }
    // Half a heart: the empty heart with the red half over it.
    expect(iconSvg('heart', { smooth: true, fill: 0.5 })).toContain('<svg x="0" y="0" width="12" height="24">')
    expect(iconSvg('heart', { fill: 1 })).toContain('crispEdges')
  })
})

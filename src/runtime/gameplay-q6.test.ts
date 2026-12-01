/**
 * Smaller gameplay fixes from the 2026-11-17 blind quality review (BUILD-PLAN 4c, Q6):
 * counters know their totals ("3 / 10"), "interact" finds the thing the player
 * stands at (the kit exit door from its far half), enemies wait for the player
 * at the start, and two chasing enemies stay two bodies. 2D and 3D.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from './testing'
import { inventoryOf, lastUsable, stillInScene } from './gameplay/kit'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { kit2dDoc } from '@shared/kit2d/catalog'
import { kitGameplay, newBehaviorSettings } from '@shared/gameplay/kit-defaults'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])
const press = (code: string) => {
  key(code, true)
  t!.step(1)
  key(code, false)
}

function topDown(extra: unknown[] = [], playerAt: [number, number, number] = [0, 0, 0]) {
  return {
    format: 'foliage.scene',
    name: 'Test',
    mode: '2d',
    gravity: [0, 0, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625 } } },
      { id: 'player', name: 'Hero', transform: { position: playerAt }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { TopDownCharacter: {}, Health: { max: 3 } } } },
      ...extra,
    ],
  }
}

function arena(extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    name: 'Arena',
    mode: '3d',
    entities: [
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [60, 1, 60] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
      { id: 'player', name: 'Hero', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {}, Health: { max: 50 } } } },
      ...extra,
    ],
  }
}

const enemy3d = (id: string, at: [number, number, number], params: Record<string, unknown> = {}) => ({
  id, name: id, transform: { position: at, rotation: [0, 180, 0] },
  components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Enemy: { does: 'guard', sight: 40, hearing: 6, reaction: 0.1, touchDamage: 0, attack: 'none', ...params }, Health: { max: 3 } } },
})

const coin = (id: string, at: [number, number, number], pickup: Record<string, unknown> = {}) => ({
  id, name: 'Coin', transform: { position: at }, components: { collider: { shape: 'box', size: [0.4, 0.4, 1], trigger: true }, behaviors: { Pickup: pickup } },
})

describe('counters know how many there are in all', () => {
  it('counts the coins still lying about and in closed chests; the total stays as they are taken; none when coins come back', async () => {
    const chest = { id: 'chest', name: 'Chest', transform: { position: [0, -4, 0] }, components: { collider: { shape: 'box' }, behaviors: { Chest: { gives: 'coins', amount: 10 } } } }
    t = await createTestGame(topDown([coin('c1', [0.6, 0, 0]), coin('c2', [6, 3, 0]), coin('c3', [-6, 3, 0]), coin('gem', [6, -3, 0], { name: 'gems' }), chest]))
    t.step(2)
    const inv = inventoryOf(t.game)
    expect(stillInScene(t.game, 'coins')).toBe(13)
    expect(stillInScene(t.game, 'Gems')).toBe(1)
    expect(stillInScene(t.game, 'keys')).toBeNull()
    // Walk into the first coin.
    key('KeyD', true)
    t.step(20)
    key('KeyD', false)
    t.step(3)
    expect(inv.count('coins')).toBe(1)
    expect(inv.count('coins') + stillInScene(t.game, 'coins')!).toBe(13)
    // The chest opened: its coins are the player's now.
    ;(t.world.getEntity('chest')!.get('Chest') as { interact: (by: unknown) => void }).interact(t.world.getEntity('player'))
    expect(inv.count('coins')).toBe(11)
    expect(stillInScene(t.game, 'coins')).toBe(2)
    expect(t.errors).toEqual([])
    t.dispose()
    // A coin that comes back: no total.
    t = await createTestGame(topDown([coin('c1', [3, 0, 0]), coin('again', [-3, 0, 0], { comesBack: 5 })]))
    t.step(2)
    expect(stillInScene(t.game, 'coins')).toBeNull()
  })
})

describe('using things', () => {
  it('the kit exit door is used from anywhere in front of it, facing either way; new doors cover the drawn door', async () => {
    // A door as projects already have it (the old small ball at its middle) and the hero on its far right half, facing away.
    const door = { id: 'door', name: 'Exit door', transform: { position: [0, 0, 0] }, components: { collider: { shape: 'sphere', size: [0.6, 0.6, 1], offset: [0, 0.6, 0], trigger: true }, behaviors: { Teleport: { on: 'use', finish: true, restartAfter: 0 } }, links: [{ when: 'finished', do: 'give', value: 'exits 1' }] } }
    t = await createTestGame({
      format: 'foliage.scene',
      name: 'P',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 1] }, components: { collider: { shape: 'box' } } },
        door,
        { id: 'player', name: 'Hero', transform: { position: [0.6, 0.5, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { PlatformerCharacter: {} } } },
      ],
    })
    t.step(20)
    expect(lastUsable(t.game)?.id).toBe('door')
    press('KeyE')
    t.step(2)
    expect(inventoryOf(t.game).count('exits')).toBe(1)
    expect(t.errors).toEqual([])
    // New kit doors: a trigger box over the whole door, not a 0.6 m ball.
    const made = kit2dDoc({ look: 'classic', view: 'side', id: 'exit-door' })
    const collider = (made.entities[0]!.components as { collider: { shape: string; size: number[]; trigger: boolean } }).collider
    expect(collider.shape).toBe('box')
    expect(collider.trigger).toBe(true)
    expect(collider.size[0]).toBeGreaterThan(1)
    expect(collider.size[1]).toBeGreaterThan(2)
  })
})

describe('enemies at the start', () => {
  it('an enemy already in a game (no setting) still notices at once; new ones get the wait written onto them', async () => {
    t = await createTestGame(arena([enemy3d('old', [0, 1, -12])]))
    t.step(20)
    expect((t.world.getEntity('old')!.get('Enemy') as { state: string }).state).not.toBe('idle')
    // The ways enemies are made new: the 2D kit, Add > Enemy, set_up_character and the card's Add all use these.
    expect(newBehaviorSettings('Enemy')).toEqual({ waitsAtStart: 4 })
    expect(newBehaviorSettings('Enemy', { waitsAtStart: 0, sight: 9 })).toEqual({ waitsAtStart: 0, sight: 9 })
    expect(newBehaviorSettings('Chest')).toEqual({})
    expect(kitGameplay('slime', ['creature', 'enemy'])!.behaviors.Enemy).toEqual({ waitsAtStart: 4 })
    const slime = kit2dDoc({ look: 'classic', view: 'side', id: 'slime' })
    expect((slime.entities[0]!.components as { behaviors: Record<string, unknown> }).behaviors.Enemy).toEqual({ waitsAtStart: 4 })
  })

  it('3D: a new enemy that sees the whole arena waits until the player moves', async () => {
    t = await createTestGame(arena([enemy3d('e1', [0, 1, -12], { waitsAtStart: 4 })]))
    const api = t.world.getEntity('e1')!.get('Enemy') as { state: string }
    t.step(120)
    expect(api.state).toBe('idle')
    // The player moves: it notices and goes after them.
    t.world.getEntity('player')!.position.set(1.5, 1, 0)
    t.step(60)
    expect(['alert', 'chase', 'attack']).toContain(api.state)
    expect(t.errors).toEqual([])
  })

  it('it stops waiting when the time is up or the player comes close; 0 notices at once; 2D top-down too', async () => {
    t = await createTestGame(arena([enemy3d('late', [0, 1, -12], { waitsAtStart: 1 }), enemy3d('now', [8, 1, -12], { waitsAtStart: 0 }), enemy3d('near', [0, 1, -3], { waitsAtStart: 4 })]))
    const state = (id: string) => (t!.world.getEntity(id)!.get('Enemy') as { state: string }).state
    t.step(20)
    expect(state('now')).not.toBe('idle')
    // Within its hearing it notices the player standing still.
    expect(state('near')).not.toBe('idle')
    expect(state('late')).toBe('idle')
    t.step(70)
    expect(state('late')).not.toBe('idle')
    t.dispose()
    const slime = { id: 'slime', name: 'Slime', transform: { position: [5, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Enemy: { does: 'guard', sight: 30, hearing: 1, reaction: 0.1, waitsAtStart: 4 }, Health: { max: 2 } } } }
    t = await createTestGame(topDown([slime]))
    t.step(90)
    expect(state('slime')).toBe('idle')
    key('KeyA', true)
    t.step(30)
    key('KeyA', false)
    t.step(20)
    expect(state('slime')).not.toBe('idle')
  })
})

describe('enemies keep apart', () => {
  const gap = () => {
    const a = t!.world.getEntity('a')!.position
    const b = t!.world.getEntity('b')!.position
    return Math.hypot(a.x - b.x, a.z - b.z)
  }
  /** Steps 300 frames; the closest the two came once under way (after the first half second). */
  const chase = () => {
    let closest = Infinity
    for (let i = 0; i < 300; i++) {
      t!.step(1)
      if (i >= 30) closest = Math.min(closest, gap())
    }
    return closest
  }
  it('3D: two enemies chasing one player stay two bodies; "Keeps apart" sets how far', async () => {
    t = await createTestGame(arena([enemy3d('a', [-0.4, 1, -8], { waitsAtStart: 0 }), enemy3d('b', [0.4, 1, -8], { waitsAtStart: 0 })]))
    expect(chase()).toBeGreaterThan(0.9)
    expect(gap()).toBeGreaterThan(0.9)
    expect(t.errors).toEqual([])
    t.dispose()
    // Farther apart when asked; a small value lets them touch. (Where they end up round the player
    // depends on how they came, so "touch" is measured over the chase, not only at the end.)
    t = await createTestGame(arena([enemy3d('a', [-0.4, 1, -8], { waitsAtStart: 0, spacing: 1.8 }), enemy3d('b', [0.4, 1, -8], { waitsAtStart: 0, spacing: 1.8 })]))
    chase()
    expect(gap()).toBeGreaterThan(1.45)
    t.dispose()
    t = await createTestGame(arena([enemy3d('a', [-0.4, 1, -8], { waitsAtStart: 0, spacing: 0.1 }), enemy3d('b', [0.4, 1, -8], { waitsAtStart: 0, spacing: 0.1 })]))
    expect(chase()).toBeLessThan(0.8)
  })
})

import { describe, expect, it } from 'vitest'
import { kitGameplay } from './kit-defaults'
import { checkLinks } from './links'

describe('kit items get the gameplay kit by tags and ids', () => {
  it('pickups add to counters or heal, and are triggers', () => {
    expect(kitGameplay('coin', ['coin', 'money', 'gold', 'pickup', 'treasure'])).toEqual({ behaviors: { Pickup: { name: 'coins', icon: 'coin' } }, collider: { trigger: true } })
    expect(kitGameplay('coins', ['coins', 'money', 'gold', 'treasure', 'pile'])!.behaviors.Pickup).toMatchObject({ name: 'coins', amount: 5 })
    expect(kitGameplay('key', ['key', 'unlock', 'door', 'pickup', 'gold'])!.behaviors.Pickup).toMatchObject({ name: 'key' })
    expect(kitGameplay('heart', ['heart', 'health', 'life', 'pickup', 'heal'])!.behaviors.Pickup).toMatchObject({ gives: 'health' })
    expect(kitGameplay('gem-red', ['gem', 'ruby', 'pickup'])!.behaviors.Pickup).toMatchObject({ name: 'gems' })
  })
  it('things in the world: chests, doors, levers, plates, spikes, pots, checkpoints, exits', () => {
    expect(kitGameplay('chest', ['chest', 'treasure', 'closed'])!.behaviors).toEqual({ Chest: {} })
    expect(kitGameplay('dungeon-door', ['door', 'dungeon', 'gate'])!.behaviors).toEqual({ Door: {} })
    expect(kitGameplay('lever', ['lever', 'switch', 'off'])!.behaviors).toEqual({ Switch: { kind: 'lever' } })
    expect(kitGameplay('pressure-plate', ['plate', 'switch', 'trap'])).toEqual({ behaviors: { Switch: { kind: 'plate' } }, collider: { trigger: true } })
    expect(kitGameplay('spikes', ['spikes', 'trap', 'hazard'])!.behaviors).toEqual({ Hazard: {} })
    expect(kitGameplay('pot', ['pot', 'breakable'])!.behaviors).toEqual({ Breakable: {} })
    expect(kitGameplay('checkpoint', ['checkpoint', 'flag', 'respawn'])!.behaviors).toEqual({ Checkpoint: {} })
    expect(kitGameplay('exit-door', ['door', 'exit', 'goal'])!.behaviors).toEqual({ Teleport: { on: 'use', finish: true } })
    // Used with interact or blocking: a solid collider is needed even when the art has no footprint.
    for (const [id, tags] of [['chest', ['chest']], ['door', ['door']], ['lever', ['lever']], ['pot', ['pot', 'breakable']], ['sign', ['sign']], ['elder', ['townsfolk', 'npc']]] as const) {
      expect(kitGameplay(id, [...tags])!.collider, id).toEqual({ solid: true })
    }
    expect(kitGameplay('coin', ['coin', 'pickup'])!.collider).toEqual({ trigger: true })
  })
  it('creatures are enemies with health; townsfolk stand and talk; heroes and scenery get nothing; open variants get nothing', () => {
    expect(kitGameplay('slime', ['creature', 'enemy', 'slime'])).toEqual({ behaviors: { Enemy: { waitsAtStart: 4 }, Health: { max: 2 } }, body: { kind: 'kinematic' }, tags: ['enemy'] })
    expect(kitGameplay('villager', ['character', 'townsfolk', 'npc'])!.behaviors).toHaveProperty('Talk')
    expect(kitGameplay('knight', ['character', 'hero', 'player'])).toBeNull()
    expect(kitGameplay('oak', ['tree', 'nature'])).toBeNull()
    expect(kitGameplay('door-open', ['door', 'open'])).toBeNull()
    expect(kitGameplay('barrel', ['barrel', 'container'])).toBeNull()
  })
  it('checks links in files with plain messages', () => {
    expect(checkLinks([{ when: 'on', do: 'open', target: 'gate' }])).toEqual([])
    expect(checkLinks([{ do: 'open' }])[0]).toContain('links.0.when')
  })
})

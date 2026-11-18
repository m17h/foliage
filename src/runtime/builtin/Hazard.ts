import * as THREE from 'three'
import { defineBehavior, checkpointOf, damage, damageOwner, findPlayer, fire, teamOf, type Entity } from 'engine'

/**
 * Hurts what touches it: spikes, lava, thorns, a fire, a bottomless pit.
 * Choose who it hurts and how much; standing in it hurts again every so
 * often. A pit can also send the player back to the last checkpoint.
 * Its Collision is a trigger, so things go into it rather than stand on it.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Hazard',
  description: 'Hurts what touches it: spikes, lava, thorns, a pit.',
  category: 'Rules',
  needs: { collider: { trigger: true } },
  events: [{ name: 'touched', label: 'Hurts something' }],
  actions: [
    { name: 'turnOn', label: 'Turn on' },
    { name: 'turnOff', label: 'Turn off' },
    { name: 'toggle', label: 'Switch on or off' },
  ],
  params: {
    damage: { type: 'number', default: 1, min: 0, max: 10000, step: 0.5, label: 'Damage', description: 'Health a touch takes (1 = one heart).' },
    hurts: { type: 'select', default: 'all', options: [{ value: 'all', label: 'Everyone' }, { value: 'player', label: 'The player' }, { value: 'enemies', label: 'Enemies' }], label: 'Hurts' },
    sendBack: { type: 'boolean', default: false, label: 'Sends back to the checkpoint', description: 'A pit: the player goes back to the last checkpoint (or where it started).' },
    every: { type: 'number', default: 0.6, min: 0.05, max: 10, step: 0.05, unit: 's', label: 'Hurts again after', description: 'While something stays in it.', group: 'More' },
    knockback: { type: 'number', default: 1, min: 0, max: 5, step: 0.1, unit: '×', label: 'Knockback', group: 'More' },
    on: { type: 'boolean', default: true, label: 'On', description: 'Off: harmless until a link turns it on.', group: 'More' },
    sound: { type: 'sound', default: '', label: 'Sound', description: 'Plays when it hurts something (empty: only the hurt sound).', group: 'More' },
  },

  setup({ entity, params, game }) {
    const touching = new Map<Entity, number>()
    let on = params.on
    const here = new THREE.Vector3()
    const wanted = (e: Entity) => {
      const team = teamOf(e)
      if (params.hurts === 'player') return team === 'player'
      if (params.hurts === 'enemies') return team === 'enemy'
      return true
    }
    const hurt = (e: Entity) => {
      const owner = damageOwner(e) ?? e
      if (!wanted(owner)) return
      if (params.sendBack && owner === findPlayer(game)) {
        const back = checkpointOf(game)
        if (back) {
          if (owner.body) owner.body.teleport(back)
          else owner.position.copy(back)
        } else {
          // No checkpoint: the player's own way back (its character behavior respawns where it started).
          for (const name of ['PlatformerCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter']) {
            const api = owner.get(name) as { respawn?: () => void } | null
            if (api?.respawn) {
              api.respawn()
              break
            }
          }
        }
      }
      const outcome = damage(game, owner, { amount: params.damage, from: entity.getWorldPosition(here), team: 'hazard', knockback: params.knockback, kind: 'hazard', ignoreSafe: params.sendBack })
      if (outcome !== 'ignored' && outcome !== 'safe') {
        if (params.sound) game.sound.play(params.sound, { at: entity })
        fire(game, entity, 'touched', { target: owner })
      }
    }
    return {
      turnOn() {
        on = true
      },
      turnOff() {
        on = false
      },
      toggle() {
        on = !on
      },
      onTriggerEnter(other: Entity) {
        touching.set(other, 0)
        if (on) hurt(other)
      },
      onTriggerExit(other: Entity) {
        touching.delete(other)
      },
      onCollisionEnter(other: Entity) {
        touching.set(other, 0)
        if (on) hurt(other)
      },
      onCollisionExit(other: Entity) {
        touching.delete(other)
      },
      fixedUpdate(dt: number) {
        if (!on) return
        for (const [e, t] of touching) {
          if (e.destroyed) {
            touching.delete(e)
            continue
          }
          const next = t + dt
          if (next >= params.every) {
            touching.set(e, 0)
            hurt(e)
          } else touching.set(e, next)
        }
      },
    }
  },
})

import * as THREE from 'three'
import { defineBehavior, arriveAt, damageOwner, findPlayer, fire, takeArrival, type Entity } from 'engine'

/**
 * Takes the player somewhere: to another object of this scene (a portal, a
 * ladder down, a cave mouth) or to another scene (a door out of the house,
 * the end of a level), on touch or when the player uses it. Going to a
 * scene can put the player at an object there ("Arrive at"), so two
 * Teleports make a door between scenes.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Teleport',
  description: 'Takes the player to another place or another scene, on touch or when used.',
  category: 'Rules',
  needs: { collider: { trigger: true } },
  events: [{ name: 'used', label: 'Takes the player' }],
  actions: [{ name: 'send', label: 'Take the player now' }],
  params: {
    to: { type: 'entity', label: 'Goes to', description: 'An object of this scene to arrive at (empty: use "Scene").' },
    scene: { type: 'string', default: '', label: 'Scene', description: 'Another scene to go to ("scenes/house.scene.json"; empty: stays in this one).' },
    arriveAt: { type: 'string', default: '', label: 'Arrive at', description: 'Name of an object in that scene to arrive at (empty: where its player starts).', group: 'More' },
    on: { type: 'select', default: 'touch', options: [{ value: 'touch', label: 'Touch' }, { value: 'use', label: 'When used' }], label: 'Works on' },
    sound: { type: 'sound', default: 'builtin:portal', label: 'Sound', group: 'More' },
    effect: { type: 'string', default: 'portal', label: 'Effect', group: 'More' },
  },

  setup({ entity, params, game }) {
    let cooldown = 0
    const here = new THREE.Vector3()
    const send = (who: Entity | null) => {
      if (!who || cooldown > 0) return
      fire(game, entity, 'used', { by: who })
      if (params.sound) game.sound.play(params.sound, { at: entity })
      if (params.scene) {
        arriveAt(game, params.arriveAt)
        void game.loadScene(params.scene.endsWith('.scene.json') ? params.scene : `${params.scene}.scene.json`)
        return
      }
      const to = params.to
      if (!to) return console.warn(`Teleport: "${entity.name}" goes nowhere: on its card choose "Goes to" or a "Scene".`)
      to.getWorldPosition(here)
      if (game.sceneMode === '2d') here.z = who.position.z
      if (who.body) who.body.teleport(here)
      else who.position.copy(here)
      if (params.effect) game.effects?.spawn(params.effect, here, { size: game.sceneMode === '2d' ? 0.5 : 1, light: false })
      // The other end does not send it straight back.
      const other = to.get('Teleport') as { rest?: (s: number) => void } | null
      other?.rest?.(1)
      cooldown = 0.5
      ;(game.findByBehavior('FollowCamera2D')[0]?.get('FollowCamera2D') as { snap?: () => void } | null)?.snap?.()
    }
    return {
      /** Ignores touches for `seconds` (arriving through it). */
      rest(seconds: number) {
        cooldown = Math.max(cooldown, seconds)
      },
      send(by?: Entity) {
        send(by ?? findPlayer(game))
      },
      interact(by: Entity) {
        if (params.on === 'use') send(by)
      },
      prompt() {
        return params.on === 'use' ? (params.scene ? 'Go in' : 'Use') : null
      },
      start() {
        // Arriving from another scene at this object (or one named so).
        const name = takeArrival(game)
        if (!name) return
        const target = game.getEntity(name) ?? game.findByName(name)
        const player = findPlayer(game)
        if (!target || !player) return
        target.getWorldPosition(here)
        if (game.sceneMode === '2d') here.z = player.position.z
        if (player.body) player.body.teleport(here)
        else player.position.copy(here)
        ;(target.get('Teleport') as { rest?: (s: number) => void } | null)?.rest?.(1)
      },
      onTriggerEnter(other: Entity) {
        if (params.on !== 'touch') return
        const player = findPlayer(game)
        const owner = damageOwner(other) ?? other
        if (player && (owner === player || other === player)) send(player)
      },
      update(dt: number) {
        cooldown = Math.max(0, cooldown - dt)
      },
    }
  },
})

import * as THREE from 'three'
import { defineBehavior, fire, remember, remembered, type DamageInfo, type DamageOutcome } from 'engine'

/**
 * Something that breaks when hit: a crate, a pot, a cracked wall, tall
 * grass. It takes a few hits (it shakes on each), then breaks in a puff,
 * with a sound, and can drop something (a coin, a heart).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Breakable',
  description: 'Breaks after a few hits: crates, pots, cracked walls. Can drop something.',
  category: 'Things',
  needs: { collider: {} },
  events: [
    { name: 'hit', label: 'Is hit' },
    { name: 'broken', label: 'Breaks' },
  ],
  actions: [{ name: 'shatter', label: 'Break' }],
  params: {
    hits: { type: 'number', default: 1, min: 0.5, max: 1000, step: 0.5, label: 'Hits to break' },
    drop: { type: 'object', default: '', label: 'Drops', description: 'A reusable object left behind (a coin, a heart).' },
    dropChance: { type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Drop chance', group: 'More' },
    sound: { type: 'sound', default: 'builtin:thud', label: 'Sound', group: 'More' },
    effect: { type: 'effect', default: 'dust-puff', label: 'Effect', description: 'Effect when it breaks. Pixel burst and Crumble break its own picture into its pixels.', group: 'More' },
  },

  setup({ entity, params, game }) {
    let left = params.hits
    let shake = 0
    let broken = false
    const base = entity.position.clone()
    const here = new THREE.Vector3()
    const shatter = () => {
      if (broken) return
      broken = true
      entity.getWorldPosition(here)
      if (params.sound) game.sound.play(params.sound, { at: here })
      if (params.effect) game.effects?.spawn(params.effect, here.clone().add(new THREE.Vector3(0, game.sceneMode === '2d' ? 0.3 : 0.4, 0.01)), { size: game.sceneMode === '2d' ? 0.7 : 1, light: false, source: entity })
      if (params.drop && Math.random() < params.dropChance) {
        try {
          game.spawn(params.drop, { position: [here.x, here.y, game.sceneMode === '2d' ? entity.position.z : here.z] })
        } catch (error) {
          console.warn(`Breakable: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      fire(game, entity, 'broken', {})
      remember(game, entity, 'broken')
      entity.destroy()
    }
    return {
      /** Moved by hand (the editor's paused game): it shakes around where it was put. */
      edited(change) {
        if (change.transform) base.add(entity.position).sub(change.transform.position)
      },
      start() {
        // Broken before (saved progress): gone, quietly.
        if (remembered(game, entity) === 'broken') {
          broken = true
          entity.destroy()
        }
      },
      /** Hits from attacks and shots (`damage()` from engine). */
      takeDamage(info: DamageInfo): DamageOutcome {
        if (broken) return 'ignored'
        left -= info.amount ?? 1
        shake = 0.18
        fire(game, entity, 'hit', {})
        if (left <= 0) {
          shatter()
          return 'defeated'
        }
        game.sound.play('builtin:hit', { at: entity, volume: 0.6, pitch: 0.8 })
        return 'hurt'
      },
      shatter,
      update(dt: number) {
        if (shake <= 0) return
        shake = Math.max(0, shake - dt)
        const s = shake > 0 ? Math.sin(shake * 90) * 0.04 : 0
        entity.position.x = base.x + s
      },
    }
  },
})

import * as THREE from 'three'
import { defineBehavior, remember, remembered } from 'engine'

/**
 * A spinning gem that floats up and down. When an entity tagged "player"
 * touches it, it announces the "collected" event and disappears. The entity
 * needs a trigger collider (`"collider": { "trigger": true }`) and a sprite.
 * A gem taken stays taken in saved progress: `remember` when it is picked up,
 * `remembered` when the level starts again from a save (Continue).
 */
export default defineBehavior({
  name: 'Gem',
  description: 'A floating gem the player picks up by touching it.',
  params: {
    points: { type: 'number', default: 1, min: 0, max: 100, step: 1, label: 'Points', description: 'How much picking this up adds to the score.' },
    bobHeight: { type: 'number', default: 0.12, min: 0, max: 1, step: 0.01, unit: 'm', label: 'Bob height', description: 'How far the gem floats up and down.' },
    bobSpeed: { type: 'number', default: 2.5, min: 0, max: 10, step: 0.1, unit: 'rad/s', label: 'Bob speed', description: 'How fast the gem floats up and down.' },
    sound: { type: 'sound', default: 'builtin:gem', label: 'Pickup sound', description: 'Plays when the gem is picked up.' },
  },

  setup({ entity, params, game }) {
    let baseY = entity.position.y
    let phase = entity.position.x * 0.7 // neighbouring gems do not bob in sync
    let collected = false
    // Start each gem's spin at a different point too.
    if (entity.sprite) entity.sprite.time = phase

    return {
      /** Picked up before (saved progress): it stays gone. */
      get taken() {
        return collected
      },
      start() {
        if (remembered(game, entity) !== 'taken') return
        collected = true
        // Hidden and out of the way, but still counted by the HUD ("3 / 8").
        entity.enabled = false
      },
      /** Moved by hand in the paused game: it floats around the new place, from the middle of its bob (no jump). */
      edited(change) {
        if (!change.transform) return
        baseY = entity.position.y
        phase = -game.time.elapsed * params.bobSpeed
      },

      update() {
        entity.position.y = baseY + Math.sin(game.time.elapsed * params.bobSpeed + phase) * params.bobHeight
      },

      onTriggerEnter(other) {
        if (collected || !other.hasTag('player')) return
        collected = true
        remember(game, entity, 'taken')
        game.events.emit('collected', { points: params.points })
        game.sound.play(params.sound, { at: entity.getWorldPosition(new THREE.Vector3()) })
        entity.destroy()
      },
    }
  },
})

import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * A spinning gem that floats up and down. When an entity tagged "player"
 * touches it, it announces the "collected" event and disappears. The entity
 * needs a trigger collider (`"collider": { "trigger": true }`) and a sprite.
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
    const baseY = entity.position.y
    const phase = entity.position.x * 0.7 // neighbouring gems do not bob in sync
    let collected = false
    // Start each gem's spin at a different point too.
    if (entity.sprite) entity.sprite.time = phase

    return {
      update() {
        entity.position.y = baseY + Math.sin(game.time.elapsed * params.bobSpeed + phase) * params.bobHeight
      },

      onTriggerEnter(other) {
        if (collected || !other.hasTag('player')) return
        collected = true
        game.events.emit('collected', { points: params.points })
        game.sound.play(params.sound, { at: entity.getWorldPosition(new THREE.Vector3()) })
        entity.destroy()
      },
    }
  },
})

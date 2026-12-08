import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * A glowing pickup that spins and bobs. When an entity tagged "player"
 * touches it, it announces the "collected" event and disappears. The entity
 * needs a trigger collider (`"collider": { "trigger": true }`).
 */
export default defineBehavior({
  name: 'Collectible',
  description: 'A glowing item the player picks up by touching it.',
  params: {
    points: { type: 'number', default: 1, min: 0, max: 100, step: 1, label: 'Points', description: 'How much picking this up adds to the score.' },
    glowColor: { type: 'color', default: '#ffc23d', label: 'Glow color' },
    glowStrength: { type: 'number', default: 1.5, min: 0, max: 5, step: 0.1, label: 'Glow strength', description: 'How brightly the item glows.' },
    spinSpeed: { type: 'number', default: 120, min: 0, max: 720, step: 5, unit: '°/s', label: 'Spin speed' },
    bobHeight: { type: 'number', default: 0.15, min: 0, max: 1, step: 0.01, unit: 'm', label: 'Bob height', description: 'How far the item floats up and down.' },
  },

  setup({ entity, params, game }) {
    const UP = new THREE.Vector3(0, 1, 0)
    let baseY = entity.position.y
    let phase = Math.random() * Math.PI * 2 // so items do not bob in sync
    let collected = false

    return {
      /** Moved by hand in the paused game: it floats around the new place, from the middle of its bob (no jump). */
      edited(change) {
        if (!change.transform) return
        baseY = entity.position.y
        phase = -game.time.elapsed * 2.5
      },

      update(dt) {
        // Read the glow every frame so slider changes show up immediately.
        const material = entity.mesh?.material
        if (material) {
          material.emissive.set(params.glowColor)
          material.emissiveIntensity = params.glowStrength
        }
        entity.object3D.rotateOnWorldAxis(UP, THREE.MathUtils.degToRad(params.spinSpeed) * dt)
        entity.position.y = baseY + Math.sin(game.time.elapsed * 2.5 + phase) * params.bobHeight
      },

      onTriggerEnter(other) {
        if (collected || !other.hasTag('player')) return
        collected = true
        game.events.emit('collected', { points: params.points, item: entity })
        game.sound.play('pickup', { at: entity.getWorldPosition(new THREE.Vector3()) })
        entity.destroy()
      },
    }
  },
})

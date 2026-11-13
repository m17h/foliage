import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * The level's exit: a real 3D ring spinning inside the 2D scene, glowing and
 * pulsing. When the player touches its trigger collider it announces
 * "goal-reached". The entity needs a mesh (a torus) and a trigger collider.
 */
export default defineBehavior({
  name: 'Portal',
  description: 'A glowing 3D ring that ends the level when the player reaches it.',
  params: {
    spinSpeed: { type: 'number', default: 70, min: 0, max: 720, step: 5, unit: '°/s', label: 'Spin speed', description: 'How fast the ring turns.' },
    glowColor: { type: 'color', default: '#8be9ff', label: 'Glow color' },
    glowStrength: { type: 'number', default: 1.4, min: 0, max: 5, step: 0.1, label: 'Glow strength', description: 'How brightly the ring glows.' },
  },

  setup({ entity, params, game }) {
    const UP = new THREE.Vector3(0, 1, 0)
    let reached = false

    return {
      update(dt) {
        entity.object3D.rotateOnWorldAxis(UP, THREE.MathUtils.degToRad(params.spinSpeed) * dt)
        const material = entity.mesh?.material
        if (material) {
          material.emissive.set(params.glowColor)
          material.emissiveIntensity = params.glowStrength * (0.8 + Math.sin(game.time.elapsed * 3) * 0.2)
        }
      },

      onTriggerEnter(other) {
        if (reached || !other.hasTag('player')) return
        reached = true
        game.events.emit('goal-reached')
      },
    }
  },
})

import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { paint } from '../lib/painted'

export default defineBehavior({
  name: 'Jellyfish',
  description: 'Pulses slowly around its spot. Touching it stings: some air and the helm for a moment.',
  params: {
    wander: { type: 'vec3', default: [2, 2.5, 0], label: 'Wanders', description: 'How far to each side and up and down.' },
    pace: { type: 'number', default: 0.35, min: 0.02, max: 3, label: 'Pace' },
    air: { type: 'number', default: 4, min: 0, max: 30, unit: 's', label: 'Air lost by a sting' },
    sting: { type: 'sound', default: 'sounds/sting.sound.json', label: 'Sting sound', group: 'Sounds' },
  },
  setup({ entity, params, game }) {
    const home = entity.position.clone()
    const size = entity.scale.x
    const phase = home.x * 1.7 + home.y
    let rest = 0
    const away = new THREE.Vector3()
    const off = new THREE.Vector3() // off: how far it has drifted from its spot
    return {
      update(dt) {
        const t = game.time.elapsed * params.pace + phase
        const beat = t * 6
        const squeeze = Math.max(0, Math.sin(beat)) ** 2
        off.set(Math.sin(t * 0.8) * params.wander.x, Math.sin(t) * params.wander.y + squeeze * 0.12, 0)
        entity.position.x = home.x + off.x
        entity.position.y = home.y + off.y
        entity.scale.set(size * (1 - squeeze * 0.2), size * (1 + squeeze * 0.16), 1)
        entity.rotation.z = Math.cos(t * 0.8) * 0.18
        rest -= dt
        const sub = game.getEntity('dunnock')
        if (!sub || rest > 0) return
        away.copy(sub.position).sub(entity.position)
        away.z = 0
        const dx = Math.max(0, Math.abs(away.x) - 1.3)
        if (Math.hypot(dx, away.y) < 0.95 * size) {
          rest = 1.6
          away.normalize()
          sub.get('AirSupply')?.spend(params.air)
          sub.get('Submarine')?.knock(away.x * 3, away.y * 3, 0.9)
          game.sound.play(params.sting, { at: entity.position })
          paint(game, 'effects/sting.effect.json', entity.position)
          game.events.emit('camera-shake', { strength: 0.2, seconds: 0.25 })
        }
      },
      edited({ transform }) {
        if (transform) home.copy(entity.position).sub(off)
      }, // moved by hand: it stays where it was put and drifts on from there
    }
  },
})

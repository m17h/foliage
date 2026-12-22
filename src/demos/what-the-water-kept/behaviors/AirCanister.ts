import { defineBehavior } from 'engine'
import { paint } from '../lib/painted'

export default defineBehavior({
  name: 'AirCanister',
  description: 'A lost bottle of air. Touch it with the claw or the hull to breathe it.',
  params: {
    air: { type: 'number', default: 22, min: 1, max: 200, unit: 's', label: 'Air inside' },
    returns: {
      type: 'number',
      default: 45,
      min: 0,
      max: 600,
      unit: 's',
      label: 'Another drifts in after',
      description: 'Seconds until there is one here again. 0 never.',
    },
    sound: { type: 'sound', default: 'sounds/air-fill.sound.json', label: 'Sound' },
    effect: { type: 'effect', default: 'effects/air-leak.effect.json', label: 'Effect' },
  },
  setup({ entity, params, game }) {
    let y = entity.position.y
    let bob = 0
    let away = 0
    return {
      update(dt) {
        const t = game.time.elapsed * 1.4 + entity.position.x
        bob = Math.sin(t) * 0.14
        entity.position.y = y + bob
        entity.rotation.z = Math.sin(t * 0.7) * 0.16
        if (away > 0) {
          away -= dt
          if (away <= 0) game.tween(entity.scale, 1, { from: 0.01, seconds: 0.6, ease: 'backOut' })
          return
        }
        const sub = game.getEntity('dunnock')
        const arm = game.getEntity('arm')?.get('MechanicalArm')
        if (!sub) return
        const near = Math.abs(sub.position.x - entity.position.x) < 1.9 && Math.abs(sub.position.y - entity.position.y) < 1.15
        if (near || (arm && arm.claw().distanceTo(entity.position) < 0.6)) {
          away = params.returns || 1e9
          entity.scale.setScalar(0.01)
          sub.get('AirSupply')?.add(params.air)
          game.sound.play(params.sound, { at: entity.position })
          paint(game, params.effect, entity.position)
        }
      },
      edited({ transform }) {
        if (transform) y = entity.position.y - bob
      },
    }
  },
})

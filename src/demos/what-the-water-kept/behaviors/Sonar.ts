import * as THREE from 'three'
import { defineBehavior, type Entity } from 'engine'

export default defineBehavior({
  name: 'Sonar',
  description: 'Sends a ping. The nearest keepsake answers with a glint pointing the way. With a keepsake in the claw, the glint shows the way home.',
  params: {
    wait: { type: 'number', default: 3.5, min: 0.5, max: 20, unit: 's', label: 'Time between pings' },
    showFor: { type: 'number', default: 3.2, min: 0.5, max: 10, unit: 's', label: 'Answer lasts' },
    ringSize: { type: 'number', default: 8, min: 1, max: 30, unit: 'm', label: 'Ring size', description: 'How far the ring spreads.' },
    ringColor: { type: 'color', default: '#a6efd2', label: 'Ring color' },
    showHome: {
      type: 'boolean',
      default: true,
      label: 'Shows the way home',
      description: 'A glint points to the crane all the while she carries a keepsake.',
    },
    ping: { type: 'sound', default: 'sounds/sonar.sound.json', label: 'Ping sound', group: 'Sounds' },
    answer: { type: 'sound', default: 'sounds/sonar-answer.sound.json', label: 'Answer sound', group: 'Sounds' },
  },
  setup({ entity, params, game }) {
    const to = new THREE.Vector3()
    let rest = 0
    let show = 0
    let goal: Entity | null = null

    const night = () => game.findByBehavior('Salvage')[0]?.get('Salvage')
    const cargo = () => {
      const held = game.getEntity('arm')?.get('MechanicalArm')?.holding() as Entity | null
      return held?.get('Keepsake') ? held : null
    }

    /** A painted ring that spreads through the water and is gone. */
    function ring(delay: number, strength: number) {
      game.after(delay, () => {
        const sprite = { image: 'assets/art/fx/ring.sprite.json', color: params.ringColor, opacity: 0 }
        const e = game.spawn({ name: 'Sonar ring', layer: 'glow', components: { sprite } }, {
          position: [entity.position.x, entity.position.y, 2],
        })
        const p = { t: 0 }
        const spread = () => {
          e.scale.setScalar(0.3 + p.t * params.ringSize)
          if (e.sprite) e.sprite.opacity = strength * Math.min(1, p.t * 8) * (1 - p.t) ** 1.4
        }
        game.tween(p, { t: 1 }, { seconds: 1.7, ease: 'quadOut', onUpdate: spread, onFinish: () => e.destroy() })
      })
    }

    /** The nearest keepsake still below; the one "found last" only when it is the only one left. */
    function nearest(): Entity | null {
      const left = (night()?.left() ?? []) as Entity[]
      const early = left.filter((k) => !k.get('Keepsake')!.info().last)
      const far = (k: Entity) => k.position.distanceTo(entity.position)
      return (early.length ? early : left).sort((a, b) => far(a) - far(b))[0] ?? null
    }

    function ping() {
      rest = params.wait
      game.sound.play(params.ping)
      ring(0.01, 0.55)
      ring(0.22, 0.3)
      goal = cargo() ? game.getEntity('crane-hook') : nearest()
      if (!goal) return
      game.after(0.5, () => {
        show = params.showFor
        game.sound.play(params.answer, { volume: 0.7 })
        const hint = goal?.get('Keepsake')?.info().hint
        if (hint) night()?.tip(hint, 5)
      })
    }

    return {
      update(dt) {
        rest -= dt
        show -= dt
        if (game.input.pressed('sonar') && rest <= 0) ping()

        const mark = game.getEntity('sonar-mark')
        if (!mark?.sprite) return
        const answering = show > 0 && goal && !goal.destroyed
        const target = answering ? goal : params.showHome && cargo() ? game.getEntity('crane-hook') : null
        if (!target) {
          mark.sprite.opacity = 0
          return
        }
        target.getWorldPosition(to).sub(entity.position)
        to.z = 0
        const far = to.length()
        to.setLength(Math.min(3.4, far))
        mark.position.set(entity.position.x + to.x, entity.position.y + to.y, 1.2)
        mark.scale.setScalar(1.3 + Math.sin(game.time.elapsed * (answering ? 9 : 3)) * 0.2)
        mark.sprite.opacity = answering ? Math.min(1, show * 1.5, (params.showFor - show) * 5) * 0.95 : 0.5 * THREE.MathUtils.smoothstep(far, 4, 8)
      },
      ping,
    }
  },
})

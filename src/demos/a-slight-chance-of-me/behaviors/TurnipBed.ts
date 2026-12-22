import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { clamp, middlePivot, whenReady } from '../lib/world'
import { story, wish } from '../lib/town'
import { speech } from '../lib/speech'

export default defineBehavior({
  name: 'TurnipBed',
  description: 'Wilted stalks that become turnips with faces as the wish on this object fills up.',
  params: {
    murmurs: {
      type: 'list',
      label: 'Turnips murmur',
      itemLabel: 'Line',
      item: { type: 'string', default: 'hm' },
      default: ['we are awake now', 'please do not make soup', 'hello. we are vegetables', 'we heard about soup'],
    },
  },
  setup({ entity, params, game }) {
    const roots: THREE.Group[] = []
    const wilts: THREE.Group[] = []
    const talk = speech(game)
    let grown = 0
    let chat = 6
    let popped = 0
    const ready = whenReady(entity, (r) => {
      for (let i = 1; i <= 11; i++) {
        roots.push(middlePivot(r, 'Turnip' + i))
        wilts.push(middlePivot(r, 'Wilt' + i))
      }
    })
    return {
      update(dt) {
        const w = wish(entity)
        if (!ready() || !w) return
        grown = THREE.MathUtils.damp(grown, w.progress * 1.25, 5, dt)
        const t = game.time.elapsed
        roots.forEach((g, i) => {
          const k = clamp((grown - i * 0.09) * 5, 0, 1)
          const pop = k < 1 ? k * (1 + 0.5 * Math.sin(k * Math.PI)) : 1
          g.scale.setScalar(Math.max(0.0001, pop))
          g.rotation.z = w.done ? Math.sin(t * 2.2 + i) * 0.09 : 0
          g.position.y = (g.userData.y ??= g.position.y) + (w.done ? Math.max(0, Math.sin(t * 2.2 + i * 1.7)) * 0.05 : 0)
          wilts[i]!.scale.setScalar(Math.max(0.0001, 1 - k * 1.4))
          if (k > 0.5 && popped <= i) {
            popped = i + 1
            game.sound.play('builtin:pop', { at: entity, pitch: 0.9 + i * 0.07, volume: 0.6 })
          }
        })
        if (w.done && story(game)?.playing && (chat -= dt) < 0) {
          chat = 13 + Math.random() * 12
          const g = roots[Math.floor(Math.random() * roots.length)]!
          talk.say(
            g,
            (v) => {
              g.getWorldPosition(v)
              v.y += 0.6
              return v
            },
            params.murmurs[Math.floor(Math.random() * params.murmurs.length)] ?? 'hm',
            3,
          )
        }
      },
    }
  },
})

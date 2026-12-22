import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, footprints, ground, middlePivot, whenReady } from '../lib/world'
import { rainOn, storm, story } from '../lib/town'
import { speech } from '../lib/speech'

export default defineBehavior({
  name: 'CloudSheep',
  description: 'A cotton-bud sheep. Thinks the storm is its mother and follows it about.',
  params: {
    sees: { type: 'number', default: 6.5, min: 0, max: 20, step: 0.5, unit: 'm', label: 'Notices you from' },
    pace: { type: 'number', default: 1.5, min: 0.2, max: 5, step: 0.1, unit: 'm/s', label: 'Trots at' },
    says: {
      type: 'list',
      label: 'Says',
      itemLabel: 'Line',
      item: { type: 'string', default: 'mum?' },
      default: ['mum?', 'MUM', 'baa (mum)', 'look mum i am also round', "mum's wet"],
    },
  },
  setup({ entity, params, game }) {
    const home = entity.position.clone()
    const goal = home.clone()
    const talk = speech(game)
    let head: THREE.Group
    let yaw = entity.rotation.y
    let step = 0
    let wait = Math.random() * 4
    let chat = 5 + Math.random() * 12
    let swell = 1
    let jump = 0
    let vy = 0
    const ready = whenReady(entity, (r) => {
      head = middlePivot(r, 'Head')
    })
    const offset = Math.random() * 6.283
    game.events.on('strike', (e: { x: number; z: number; radius: number }) => {
      const d = Math.hypot(e.x - entity.position.x, e.z - entity.position.z)
      if (d < e.radius + 1.6) {
        vy = 4.5
        if (d < e.radius + 0.4) swell = 1.7
        game.sound.play('sounds/baa.sound.json', { at: entity, pitch: 1.5 })
      }
    })
    return {
      edited(change: { transform?: unknown }) {
        if (change.transform) {
          home.copy(entity.position)
          goal.copy(home)
        }
      },
      update(dt) {
        const g = ground(game)
        const s = storm(game)
        if (!ready() || !g) return
        const p = entity.position
        const t = game.time.elapsed
        const d = s ? Math.hypot(s.x - p.x, s.z - p.z) : 99
        const near = !!s && d < params.sees && (story(game)?.playing ?? false)
        if (near) goal.set(s!.x + Math.cos(offset) * 0.9, 0, s!.z + Math.sin(offset) * 0.7)
        else if ((wait -= dt) < 0) {
          wait = 3 + Math.random() * 5
          const a = Math.random() * 6.283
          goal.set(home.x + Math.cos(a) * 1.5, 0, home.z + Math.sin(a) * 1.5)
        }
        const dx = goal.x - p.x
        const dz = goal.z - p.z
        const left = Math.hypot(dx, dz)
        let walking = left > 0.25
        if (walking) {
          const m = Math.min(left, dt * params.pace * (near ? 1 : 0.5))
          let ok = false
          for (const turn of [0, 0.7, -0.7, 1.4, -1.4]) {
            const a = Math.atan2(dz, dx) + turn
            const nx = p.x + Math.cos(a) * m
            const nz = p.z + Math.sin(a) * m
            const h = g.height(nx, nz)
            if (h < 0.42 || h > 1.9 || footprints(game).some((f) => Math.hypot(f.x - nx, f.z - nz) < f.r + 0.3)) continue
            p.x = nx
            p.z = nz
            yaw = Math.atan2(-Math.cos(a), -Math.sin(a))
            ok = true
            break
          }
          walking = ok
          step += dt * 11
        }
        jump = Math.max(0, jump + vy * dt)
        vy = jump > 0 ? vy - 14 * dt : 0
        swell = damp(swell, rainOn(game, p.x, p.z, 0.3) > 0 ? 1.32 : 1, 1.2, dt)
        p.y = g.height(p.x, p.z) + jump + (walking ? Math.abs(Math.sin(step)) * 0.09 : 0)
        entity.rotation.set(
          walking ? Math.sin(step * 2) * 0.05 : 0,
          entity.rotation.y + Math.atan2(Math.sin(yaw - entity.rotation.y), Math.cos(yaw - entity.rotation.y)) * Math.min(1, dt * 6),
          walking ? Math.sin(step) * 0.05 : 0,
        )
        entity.scale.setScalar(swell)
        head.rotation.x = damp(head.rotation.x, near && d < 3 ? -0.5 : walking ? 0 : 0.45 + Math.sin(t * 5) * 0.06, 5, dt)
        if (near && (chat -= dt) < 0) {
          chat = 9 + Math.random() * 14
          talk.say(
            entity,
            (v) => {
              entity.getWorldPosition(v)
              v.y += 0.95 * swell
              return v
            },
            params.says[Math.floor(Math.random() * params.says.length)] ?? 'baa',
            1.8,
          )
          game.sound.play('sounds/baa.sound.json', { at: entity, pitch: 0.9 + Math.random() * 0.3, volume: 0.6 })
        }
      },
    }
  },
})

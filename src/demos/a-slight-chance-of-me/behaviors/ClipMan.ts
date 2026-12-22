import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, footprints, ground, pivot, whenReady } from '../lib/world'
import { story, wish } from '../lib/town'
import { speech } from '../lib/speech'

export default defineBehavior({
  name: 'ClipMan',
  description: 'A paperclip on an operating table. One good bolt and he gets up, and then he will not stop helping.',
  params: {
    says: {
      type: 'list',
      label: 'Says once alive',
      itemLabel: 'Line',
      item: { type: 'string', default: 'hello' },
      default: [
        'it looks like you are raining.\nwould you like help?',
        'i hold things together',
        'father?',
        'i have never been bent before',
        'would you like to open\na wizard?',
        'i was office supplies',
      ],
    },
    roam: { type: 'number', default: 2.6, min: 0, max: 8, step: 0.1, unit: 'm', label: 'Roams' },
  },
  setup({ entity, params, game }) {
    const parts: THREE.Group[] = []
    const talk = speech(game)
    const from = entity.position.clone()
    const fromQ = entity.quaternion.clone()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const stand = new THREE.Vector3(from.x - 1.5, 0, from.z + 1.7)
    const goal = stand.clone()
    let up = 0
    let alive = 0
    let chat = 1.2
    let yaw = Math.PI
    let step = 0
    let wait = 3
    let first = true
    const ready = whenReady(entity, (r) => {
      parts.push(pivot(r, 'ArmL', 0.21, 1.08, 0), pivot(r, 'ArmR', -0.21, 1.08, 0), pivot(r, 'LegL', 0.13, 0.64, 0), pivot(r, 'LegR', -0.13, 0.64, 0))
    })
    game.events.on('rumble', () => {
      if (up >= 1) chat = Math.min(chat, 0.4)
    })
    return {
      edited(change: { transform?: unknown }) {
        if (change.transform && up <= 0) {
          from.copy(entity.position)
          fromQ.copy(entity.quaternion)
          stand.set(from.x - 1.5, 0, from.z + 1.7)
          goal.copy(stand)
        }
      },
      update(dt) {
        if (!ready()) return
        const w = wish(entity)
        const t = game.time.elapsed
        if (!w?.done) {
          if ((w?.progress ?? 0) > 0)
            parts.forEach((p, i) => {
              p.rotation.z = Math.sin(t * 30 + i) * 0.2
            })
          return
        }
        alive += dt
        up = Math.min(1, Math.max(0, (alive - 0.7) / 0.9))
        const g = ground(game)
        if (up < 1) {
          const k = 1 - Math.pow(1 - up, 3)
          const y = g ? g.height(stand.x, stand.z) : 0.9
          entity.position.set(
            from.x + (stand.x - from.x) * k,
            from.y + (y - from.y) * k + Math.sin(k * Math.PI) * 1.6,
            from.z + (stand.z - from.z) * k,
          )
          entity.quaternion.copy(fromQ).slerp(q.setFromEuler(e.set(0, Math.PI, 0)), k)
          parts.forEach((p, i) => {
            p.rotation.z = Math.sin(t * 34 + i * 2) * 0.35 * (1 - k)
          })
          return
        }
        if (first) {
          first = false
          game.sound.play('builtin:creak', { at: entity, pitch: 1.8 })
        }
        const dx = goal.x - entity.position.x
        const dz = goal.z - entity.position.z
        const d = Math.hypot(dx, dz)
        const walking = d > 0.08
        if (walking && g) {
          const m = Math.min(d, dt * 0.95)
          const nx = entity.position.x + (dx / d) * m
          const nz = entity.position.z + (dz / d) * m
          if (g.height(nx, nz) < 0.4 || footprints(game).some((f) => Math.hypot(f.x - nx, f.z - nz) < f.r + 0.15)) goal.copy(entity.position)
          else {
            entity.position.x = nx
            entity.position.z = nz
          }
          yaw = Math.atan2(-dx, -dz)
          step += dt * 9
          wait = 2 + Math.random() * 3
        } else if ((wait -= dt) < 0) {
          const a = Math.random() * 6.283
          const r = Math.random() * params.roam
          goal.set(stand.x + Math.cos(a) * r, 0, stand.z + Math.sin(a) * r)
          wait = 1
        } else yaw = Math.PI
        if (g) entity.position.y = g.height(entity.position.x, entity.position.z) + (walking ? Math.abs(Math.sin(step)) * 0.07 : 0)
        entity.rotation.set(
          0,
          entity.rotation.y + Math.atan2(Math.sin(yaw - entity.rotation.y), Math.cos(yaw - entity.rotation.y)) * Math.min(1, dt * 7),
          Math.sin(walking ? step : t * 1.8) * (walking ? 0.1 : 0.03),
        )
        const s = walking ? Math.sin(step) : 0
        parts[2]!.rotation.x = damp(parts[2]!.rotation.x, s * 0.8, 20, dt)
        parts[3]!.rotation.x = damp(parts[3]!.rotation.x, -s * 0.8, 20, dt)
        parts[0]!.rotation.z = talk.speaking(entity) ? 1.6 + Math.sin(t * 8) * 0.3 : 0.1
        parts[1]!.rotation.z = -0.1
        if (story(game)?.playing && (chat -= dt) < 0) {
          talk.say(
            entity,
            (v) => {
              entity.getWorldPosition(v)
              v.y += 1.7
              return v
            },
            alive < 6 ? (params.says[0] ?? '') : (params.says[Math.floor(Math.random() * params.says.length)] ?? ''),
            3.4,
          )
          game.sound.play('sounds/clip.sound.json', { at: entity })
          chat = 9 + Math.random() * 9
        }
      },
    }
  },
})

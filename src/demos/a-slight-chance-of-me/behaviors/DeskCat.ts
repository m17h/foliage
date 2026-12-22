import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, middlePivot, pivot, whenReady } from '../lib/world'
import { rainOn, storm, story } from '../lib/town'
import { fluff, type Fluff } from '../lib/fluff'
import { speech } from '../lib/speech'

export default defineBehavior({
  name: 'DeskCat',
  description: 'A mountain range that purrs. Do not rain on it.',
  params: {
    fur: { type: 'number', default: 0.55, min: 0, max: 1.5, step: 0.01, unit: 'm', label: 'Fur length' },
    patience: { type: 'number', default: 1.1, min: 0.1, max: 6, step: 0.1, unit: 's', label: 'Puts up with rain for' },
    swat: { type: 'number', default: 0.7, min: 0, max: 3, step: 0.1, unit: 'cm', label: 'A swat costs you' },
  },
  setup({ entity, params, game }) {
    const coats: Fluff[] = []
    const talk = speech(game)
    const c = new THREE.Vector3()
    let tail: THREE.Group
    let head: THREE.Group
    let ears: THREE.Group[] = []
    let shut: THREE.Object3D | undefined
    let open: THREE.Group
    let nose: THREE.Object3D | undefined
    let cross = 0
    let awake = 0
    let puff = 0
    let twitch = 3
    let flick = 0
    let purr = 0
    const ready = whenReady(entity, (r) => {
      for (const [n, d] of [
        ['Body', 2.6],
        ['Head', 3.4],
        ['Tail', 3.2],
      ] as const)
        coats.push(
          fluff(r.getObjectByName(n) as THREE.Mesh, {
            layers: 12,
            length: n === 'Head' ? params.fur * 0.55 : params.fur,
            density: d * 1.9,
            droop: 0.5,
          }),
        )
      nose = r.getObjectByName('Face')
      open = pivot(r, 'EyesOpen', -7.45, 4.45, 7.3)
      shut = r.getObjectByName('EyesShut')
      ears = [middlePivot(r, 'EarL'), middlePivot(r, 'EarR')]
      tail = new THREE.Group()
      tail.position.set(8.5, 1.2, 4.6)
      coats[2]!.mesh.parent!.add(tail)
      tail.add(coats[2]!.mesh)
      coats[2]!.mesh.position.sub(tail.position)
      head = new THREE.Group()
      const hc = new THREE.Vector3(-5, 3, 3)
      head.position.copy(hc)
      coats[1]!.mesh.parent!.add(head)
      for (const o of [coats[1]!.mesh, open, shut!, r.getObjectByName('Face')!, ...ears]) {
        head.add(o)
        o.position.sub(hc)
      }
    })
    const middle = () => {
      entity.getWorldPosition(c)
      c.x -= 4
      c.z += 4
    } // between the head and the hill of the back
    const mind = (text: string) =>
      talk.say(
        entity,
        (v) => {
          entity.getWorldPosition(v)
          v.x -= 7
          v.y += 9
          v.z += 6
          return v
        },
        text,
        2.4,
      )
    const swat = () => {
      const s = storm(game)
      if (!s) return
      awake = 4
      puff = 1
      cross = 0
      s.push(-14 - Math.random() * 6, 17)
      s.grow(-params.swat)
      mind('mrrRRP.')
      game.sound.play('sounds/hiss.sound.json')
      game.events.emit('camera-shake', { strength: 0.25, seconds: 0.4 })
    }
    game.events.on('strike', (e: { x: number; z: number }) => {
      middle()
      if (Math.hypot(e.x - c.x, e.z - c.z) < 10.5) swat()
    })
    return {
      update(dt) {
        if (!ready()) return
        const t = game.time.elapsed
        middle()
        cross = rainOn(game, c.x, c.z, 9) > 0 ? cross + dt : Math.max(0, cross - dt * 0.5)
        if (cross > 0.25 && awake <= 0) {
          awake = Math.max(awake, 0.3)
          flick = 1
        }
        if (cross > params.patience) swat()
        awake = Math.max(0, awake - dt)
        puff = damp(puff, awake > 2 ? 1 : 0, 6, dt)
        const breath = Math.sin(t * 1.15)
        coats[0]!.mesh.scale.set(1 + breath * 0.006, 1 + breath * 0.022, 1 + breath * 0.01)
        coats.forEach((f, i) => {
          f.uniforms.uLen.value = (i === 1 ? params.fur * 0.55 : params.fur) * (1 + puff * (i === 1 ? 0.25 : 0.9))
          f.uniforms.uDroop.value = 0.5 - puff * 0.6
          f.uniforms.uTime.value = t
        })
        tail.rotation.y = Math.sin(t * (awake > 0 ? 6 : 0.8)) * (awake > 0 ? 0.14 : 0.05)
        head.rotation.x = breath * 0.01 - Math.min(1, awake) * 0.07
        head.rotation.z = Math.sin(t * 0.4) * 0.01
        twitch -= dt
        if (twitch < 0) {
          twitch = 2 + Math.random() * 5
          flick = 1
        }
        flick = Math.max(0, flick - dt * 3)
        ears.forEach((e, i) => {
          e.rotation.z = (i ? 1 : -1) * (Math.sin(flick * 12) * 0.14 * flick + Math.min(1, awake) * 0.25)
        })
        const seen = awake > 0
        open.scale.setScalar(seen ? 1000 : 0.0001)
        open.position.z = (open.userData.z ??= open.position.z) + 0.28
        if (nose) nose.position.z = (nose.userData.z ??= nose.position.z) + puff * 0.12
        if (shut) shut.visible = !seen
        const s = storm(game)
        if (s && story(game)?.playing && Math.hypot(s.x - c.x, s.z - c.z) < 12 && (purr -= dt) < 0) {
          purr = 4.5
          game.sound.play('sounds/purr.sound.json', { volume: 0.5 })
        }
      },
    }
  },
})

import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { paint } from '../lib/painted'

const PIECES = 11

export default defineBehavior({
  name: 'Eel',
  description: 'A moray in a hole. It peers out, opens its mouth, then lunges at the submarine. The object sits at the hole.',
  params: {
    reach: { type: 'number', default: 4.2, min: 1, max: 12, unit: 'm', label: 'Reach', description: 'How far it can lunge out of its hole.' },
    warning: {
      type: 'number',
      default: 0.95,
      min: 0.2,
      max: 4,
      unit: 's',
      label: 'Warning',
      description: 'How long it bares its teeth before it lunges.',
    },
    rest: { type: 'number', default: 2.8, min: 0.5, max: 15, unit: 's', label: 'Rest', description: 'Time between lunges.' },
    air: { type: 'number', default: 6, min: 0, max: 40, unit: 's', label: 'Air lost by a bite' },
    shakesLoose: { type: 'boolean', default: true, label: 'Shakes things loose', description: 'Its bite makes the claw let go.' },
    facing: { type: 'number', default: 180, min: -180, max: 180, unit: '°', label: 'Looks toward', description: '0 right, 90 up, 180 left.' },
    hiss: { type: 'sound', default: 'sounds/eel-hiss.sound.json', label: 'Warning sound', group: 'Sounds' },
    bite: { type: 'sound', default: 'sounds/eel-bite.sound.json', label: 'Bite sound', group: 'Sounds' },
  },
  setup({ entity, params, game }) {
    const head = new THREE.Vector3()
    const home = new THREE.Vector3()
    const aim = new THREE.Vector3()
    const from = new THREE.Vector3()
    const p = new THREE.Vector3()
    const look = new THREE.Vector3()
    let state: 'hide' | 'warn' | 'lunge' | 'back' = 'hide'
    let t = 0
    let wait = 1
    let bit = false
    let mouth = 0
    let skull: any
    let jaw: any
    const body: any[] = []
    const sprite = (name: string, image: string, order: number, scale: number) =>
      game.spawn(
        {
          name,
          components: { sprite: { image: `assets/art/life/${image}.sprite.json`, order } },
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [scale, scale, 1] },
        },
        { parent: entity },
      )
    return {
      start() {
        const a = THREE.MathUtils.degToRad(params.facing)
        look.set(Math.cos(a), Math.sin(a), 0)
        for (let i = 0; i < PIECES; i++) body.push(sprite('Eel body', 'eel-body', i, 0.62 + 0.36 * (i / PIECES)))
        jaw = sprite('Eel jaw', 'eel-jaw', PIECES + 1, 0.85)
        skull = sprite('Eel head', 'eel-head', PIECES + 2, 0.85)
        head.copy(look).multiplyScalar(0.1)
      },
      update(dt) {
        const sub = game.getEntity('dunnock')
        if (!sub || !skull) return
        t += dt
        aim.copy(sub.position).sub(entity.position)
        aim.z = 0
        const d = aim.length()
        const sees = d < params.reach + 1.4 && aim.dot(look) > -0.5
        const idle = game.time.elapsed * 0.9 + entity.position.x
        if (state === 'hide') {
          // nose in the doorway, watching
          home.copy(look).multiplyScalar(d < params.reach * 2.2 ? 0.55 : 0.05)
          home.y += Math.sin(idle) * 0.08
          head.lerp(home, 1 - Math.exp(-2.5 * dt))
          mouth += (0.1 + Math.sin(idle * 1.6) * 0.06 - mouth) * 0.1
          wait -= dt
          if (sees && wait <= 0) {
            state = 'warn'
            t = 0
            game.sound.play(params.hiss, { at: entity.position })
          }
        } else if (state === 'warn') {
          home.copy(aim).setLength(Math.min(1.25, d * 0.4))
          home.x += Math.sin(t * 26) * 0.05
          head.lerp(home, 1 - Math.exp(-6 * dt))
          mouth += (0.75 - mouth) * 0.14
          if (t > params.warning) {
            state = 'lunge'
            t = 0
            bit = false
            from.copy(head)
            home.copy(aim).setLength(Math.min(params.reach, d + 0.3))
          }
        } else if (state === 'lunge') {
          const k = Math.min(1, t / 0.24)
          head.lerpVectors(from, home, k * k * (3 - 2 * k))
          mouth = 0.85 - k * 0.3
          p.copy(head).add(entity.position)
          if (!bit && p.distanceTo(sub.position) < 1.5) {
            bit = true
            mouth = 0
            sub.get('AirSupply')?.spend(params.air)
            aim.normalize()
            sub.get('Submarine')?.knock(aim.x * 5, aim.y * 5, 0.5)
            if (params.shakesLoose) game.getEntity('arm')?.get('MechanicalArm')?.release(true)
            game.sound.play(params.bite, { at: p })
            paint(game, 'effects/air-leak.effect.json', p)
            game.events.emit('camera-shake', { strength: 0.45, seconds: 0.35 })
            game.input.vibrate(0.9, 0.3)
          }
          if (t > 0.42) {
            state = 'back'
            t = 0
            wait = params.rest
          }
        } else {
          home.copy(look).multiplyScalar(0.2)
          head.lerp(home, 1 - Math.exp(-2.4 * dt))
          mouth += (0.05 - mouth) * 0.08
          if (t > 1.3) state = 'hide'
        }
        const L = head.length()
        const a = state === 'warn' || state === 'lunge' ? Math.atan2(aim.y, aim.x) : Math.atan2(head.y * 0.6 + look.y, head.x * 0.6 + look.x)
        const flip = Math.cos(a) < 0
        const side = flip ? -1 : 1
        for (let i = 0; i < PIECES; i++) {
          const k = i / (PIECES - 1)
          const w = Math.sin(k * 5 - game.time.elapsed * 5) * 0.16 * Math.min(1, L) * k * (1 - k) * 4
          const b = body[i]
          b.position.set(head.x * k - (head.y / (L || 1)) * w - look.x * 0.25 * (1 - k), head.y * k + (head.x / (L || 1)) * w, 0)
          b.rotation.z = a
        }
        for (const [e, open] of [
          [skull, mouth * 0.35],
          [jaw, -mouth * 0.75],
        ]) {
          e.position.set(head.x, head.y, 0)
          e.scale.y = 0.85 * side
          e.rotation.z = a + open * side
        }
      },
    }
  },
})

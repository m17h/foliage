import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { clamp, damp, footprints, ground, pick, pivot, whenReady } from '../lib/world'
import { rainOn, storm, story } from '../lib/town'
import { speech } from '../lib/speech'
import { LINES } from '../lib/lines'

let lastWord = -9 // one person at a time, mostly

export default defineBehavior({
  name: 'TinyPerson',
  description: 'A wooden peg person: hops about, chats, and has feelings about the weather.',
  params: {
    says: {
      type: 'list',
      label: 'Says',
      itemLabel: 'Line',
      item: { type: 'string', default: 'hm.' },
      default: ['hm.'],
      description: 'Their own small talk.',
    },
    job: {
      type: 'select',
      options: [
        { value: 'wander', label: 'Wanders' },
        { value: 'sleep', label: 'Asleep until coffee' },
        { value: 'sit', label: 'Stays put' },
      ],
      default: 'wander',
      label: 'Does',
    },
    roam: { type: 'number', default: 2.4, min: 0, max: 8, step: 0.1, unit: 'm', label: 'Roams', description: 'How far from home they hop.' },
    nerve: {
      type: 'number',
      default: 0.4,
      min: 0,
      max: 1,
      step: 0.05,
      label: 'Nerve',
      description: '0 runs from any shadow, 1 stands under a full thunderstorm.',
    },
    lovesRain: { type: 'boolean', default: false, label: 'Loves rain', description: 'Dances instead of opening an umbrella.' },
    small: {
      type: 'number',
      default: 1,
      min: 0.3,
      max: 1.5,
      step: 0.01,
      label: 'Body size in the model',
      description: 'Children are 0.7: keeps arms and umbrella on their joints.',
    },
    voice: { type: 'number', default: 1, min: 0.5, max: 2, step: 0.05, label: 'Voice pitch' },
    voiceSound: { type: 'sound', default: 'sounds/babble.sound.json', label: 'Voice' },
  },
  setup({ entity, params, game }) {
    const home = entity.position.clone()
    const target = home.clone()
    const v = new THREE.Vector3()
    const w = new THREE.Vector3()
    const talk = speech(game)
    let mode: 'idle' | 'walk' | 'flee' | 'air' | 'floor' | 'cheer' | 'sleep' = params.job === 'sleep' ? 'sleep' : 'idle'
    let seat = entity.rotation.y
    let wait = Math.random() * 3
    let hop = 0
    let yaw = seat
    let face = yaw
    let tilt = 0
    let roll = 0
    let squash = 0
    let vy = 0
    let lift = 0
    let spin = 0
    let floor = 0
    let sooty = 0
    let wet = 0
    let caffeine = 0
    let fright = 0
    let cheering = 0
    let quiet = 2 + Math.random() * 6
    let waving = 0
    let brolly = 0
    let scared = 0
    let grump = 0
    let gulp = 0
    let root: THREE.Object3D | null = null
    let armL: THREE.Group
    let armR: THREE.Group
    let eyes: THREE.Group
    let eyesX: THREE.Group
    let mouth: THREE.Group
    let frizz: THREE.Group
    let umbrella: THREE.Group
    let hat: THREE.Group
    const k = params.small
    const still = params.job === 'sit'
    const ready = whenReady(entity, (r) => {
      root = r
      armL = pivot(r, 'ArmL', 0.175 * k, 0.5 * k, 0)
      armR = pivot(r, 'ArmR', -0.175 * k, 0.5 * k, 0)
      eyes = pivot(r, 'Eyes', 0, 0.765 * k, 0.178 * k)
      eyesX = pivot(r, 'EyesX', 0, 0.765 * k, 0.178 * k)
      mouth = pivot(r, 'MouthO', 0, 0.665 * k, 0.183 * k)
      frizz = pivot(r, 'Frizz', 0, 0.84 * k, 0)
      umbrella = pivot(r, 'Umbrella', 0.27 * k, 0.3 * k, 0.03 * k)
      hat = pivot(r, 'Hat', 0, 0.86 * k, 0)
    })
    const head = (out: THREE.Vector3) => {
      entity.getWorldPosition(out)
      out.y += 1.28 * k + (brolly > 0.5 ? 0.5 : 0)
      return out
    }
    const say = (text: string, seconds = 0, force = true) => {
      const now = game.time.elapsed
      if (now < lastWord) lastWord = -9
      if (!force && now - lastWord < 1.1) return
      lastWord = now
      quiet = 5 + Math.random() * 7
      talk.say(entity, head, text, seconds, caffeine > 0 ? 'jitter' : text === text.toUpperCase() && text.length > 5 ? 'loud' : '')
      game.sound.play(params.voiceSound, { pitch: params.voice * (caffeine > 0 ? 1.35 : 1) * (0.95 + Math.random() * 0.1), at: entity, volume: 0.55 })
    }
    const open = (x: number, z: number) => {
      const g = ground(game)
      if (!g) return false
      const h = g.height(x, z)
      if (h < 0.42 || h > 2) return false
      return !footprints(game).some((f) => Math.hypot(f.x - x, f.z - z) < f.r + 0.22)
    }
    const wander = (from: THREE.Vector3, r0: number, r1: number, away?: number) => {
      for (let i = 0; i < 14; i++) {
        const a = away === undefined ? Math.random() * 6.283 : away + (Math.random() - 0.5) * (0.6 + i * 0.22)
        const r = r0 + Math.random() * (r1 - r0)
        const x = from.x + Math.cos(a) * r
        const z = from.z + Math.sin(a) * r
        if (open(x, z)) {
          target.set(x, 0, z)
          return true
        }
      }
      return false
    }
    const awake = () => mode !== 'sleep' && mode !== 'air' && mode !== 'floor'
    const flee = (x: number, z: number, seconds: number) => {
      if (!awake() || still) return
      if (wander(entity.position, 1.8, 3.4, Math.atan2(entity.position.z - z, entity.position.x - x))) {
        mode = 'flee'
        scared = seconds
      }
    }

    game.events.on('strike', (e: { x: number; z: number; size: number; radius: number }) => {
      entity.getWorldPosition(w)
      const d = Math.hypot(e.x - w.x, e.z - w.z)
      if (d < e.radius + 0.35) {
        if (mode === 'air' || mode === 'floor') return
        mode = 'air'
        vy = 5.2 + e.size * 0.3
        spin = (Math.random() < 0.5 ? -1 : 1) * (9 + Math.random() * 4)
        sooty = 14
        fright = 3
        caffeine = 0
        brolly = 0
        game.events.emit('complaint', { who: entity.name, why: 'zapped' })
        game.sound.play(params.voiceSound, { pitch: params.voice * 1.9, at: entity, volume: 0.9 })
      } else if (d < e.radius + 2.8 && awake()) {
        fright = 0.9
        squash = -0.35
        if (Math.random() < 0.45) say(pick(LINES.startled), 1.4, false)
        if (params.nerve < 0.85) flee(e.x, e.z, 1.4)
      }
    })
    game.events.on('rumble', (e: { x: number; z: number; size: number; radius: number }) => {
      entity.getWorldPosition(w)
      if (Math.hypot(e.x - w.x, e.z - w.z) > e.radius || !awake()) return
      if (e.size > 2.6 + params.nerve * 3) {
        flee(e.x, e.z, 2.2)
        fright = 1.2
        say(pick(LINES.scatter), 1.4, false)
      } else {
        waving = 1.6
        squash = -0.2
        say(pick(e.size < 3 ? LINES.hello : LINES.big), 1.6, false)
      }
    })
    game.events.on('lamp-out', () => {
      if (awake()) {
        fright = 2
        grump = 0
        quiet = Math.random() * 4
      }
    })
    game.events.on('fan', (on: boolean) => {
      if (on && awake() && Math.random() < 0.6) game.after(Math.random() * 1.2, () => say(pick(LINES.fan), 1.8))
    })
    const cheer = (seconds = 2.4) => {
      if (awake()) {
        cheering = seconds * (0.8 + Math.random() * 0.4)
        mode = 'cheer'
      }
    }

    return {
      update(dt) {
        const s = storm(game)
        const st = story(game)
        const t = game.time.elapsed
        const loaded = ready()
        entity.getWorldPosition(w)
        const d = s ? Math.hypot(s.x - w.x, s.z - w.z) : 99
        const dark = st?.dark ?? false
        const on = st?.playing ?? false
        const rained = rainOn(game, w.x, w.z, 0.3) > 0 && mode !== 'air'
        sooty = Math.max(0, sooty - dt)
        caffeine = Math.max(0, caffeine - dt)
        fright = Math.max(0, fright - dt)
        waving = Math.max(0, waving - dt)
        scared = Math.max(0, scared - dt)
        grump = Math.max(0, grump - dt)
        wet = clamp(wet + (rained ? dt * 3 : -dt * 0.9), 0, 1.4)
        quiet -= dt
        const fast = caffeine > 0 ? 2.5 : 1

        if (rained && s && awake()) {
          if (s.coffee > 0.5) {
            gulp += dt
            if (gulp > 0.5 && caffeine < 6) {
              caffeine = 13
              gulp = 0
              say(pick(LINES.coffee), 2.2)
            }
          } else if (grump <= 0) {
            grump = 9
            say(pick(params.lovesRain ? LINES.wetHappy : LINES.wet), 0, false)
          }
        }
        // --- what to do next
        if (mode === 'idle') {
          wait -= dt * fast
          if (on && s && d < s.radius + 0.9 && s.size > 3 + params.nerve * 3.4 && !still) {
            flee(s.x, s.z, 1.2)
            if (quiet < 4) say(pick(LINES.big), 1.6, false)
          } else if (dark && wait < 1 && !still) {
            if (wander(entity.position, 1, 3)) mode = 'walk'
          } else if (wait <= 0 && !still) {
            if (wander(home, 0.4, params.roam)) mode = 'walk'
            else wait = 1
          }
          if (on && quiet <= 0) {
            if (dark) say(pick(LINES.dark), 0, false)
            else if (caffeine > 0) say(pick(LINES.coffee), 0, false)
            else if (s && d < 3.4 && s.size < 2.9 && Math.random() < 0.6) {
              waving = 1.8
              say(pick(LINES.aww), 0, false)
            } else if (d < 11 && params.says.length) say(pick(params.says), 0, false)
            quiet = 4 + Math.random() * 7
          }
        } else if (mode === 'sleep') {
          if (rained && s && s.coffee > 0.5) gulp += dt
          if (quiet <= 0 && d < 9) {
            talk.say(entity, head, pick(['zzz', 'zzzz... biscuits...', 'zz. not my shift. zz']), 2.4)
            quiet = 5 + Math.random() * 4
          }
        } else if (mode === 'cheer') {
          if ((cheering -= dt) <= 0) {
            mode = 'idle'
            wait = 0.5 + Math.random()
          }
        }

        // --- moving, in hops
        let up = 0
        if (mode === 'walk' || mode === 'flee') {
          const rush = (mode === 'flee' || dark ? 1.9 : 1) * fast
          v.set(target.x - entity.position.x, 0, target.z - entity.position.z)
          const left = v.length()
          hop += dt * 2.5 * Math.sqrt(rush)
          up = Math.abs(Math.sin(hop * Math.PI)) * (0.16 + 0.05 * rush)
          if (left < 0.12 || (mode === 'flee' && scared <= 0)) {
            mode = 'idle'
            wait = 0.6 + Math.random() * 3
            squash = -0.12
          } else {
            const step = Math.min(left, dt * 1.15 * rush * (0.35 + Math.abs(Math.sin(hop * Math.PI))))
            v.multiplyScalar(step / left)
            if (open(entity.position.x + v.x, entity.position.z + v.z)) {
              entity.position.x += v.x
              entity.position.z += v.z
            } else {
              mode = 'idle'
              wait = 0.2
            }
            yaw = Math.atan2(-v.x, -v.z)
          }
        } else if (mode === 'cheer') {
          hop += dt * 2.7 * fast
          up = Math.abs(Math.sin(hop * Math.PI)) * 0.42
          yaw += dt * 3
        } else if (awake() && caffeine > 0) up = Math.abs(Math.sin(t * 17)) * 0.07
        else if (awake() && params.lovesRain && rained) up = Math.abs(Math.sin(t * 7)) * 0.25
        // --- blown up, falling, lying there, getting up
        if (mode === 'air') {
          vy -= 15 * dt
          lift += vy * dt
          roll += spin * dt
          if (lift <= 0) {
            lift = 0
            mode = 'floor'
            floor = 2.1
            squash = -0.35
            game.sound.play('builtin:footstep-wood', { at: entity, volume: 1 })
          }
        } else if (mode === 'floor') {
          floor -= dt
          if (floor < 0) {
            mode = 'idle'
            wait = 1.2
            squash = 0.3
            lift = 0
            say(pick(LINES.zapped), 2.2)
          }
        }

        // --- facing: the storm when it is near and nothing else is going on
        const watching = on && awake() && (mode === 'idle' || mode === 'cheer') && s && d < 5.5
        if (watching && mode === 'idle') yaw = Math.atan2(-(s!.x - w.x), -(s!.z - w.z))
        else if (mode === 'idle' && still) yaw = seat
        face += Math.atan2(Math.sin(yaw - face), Math.cos(yaw - face)) * Math.min(1, dt * 9)
        const lying = mode === 'floor' ? Math.min(1, floor * 3) : 0
        if (mode !== 'air') roll = damp(roll, ((lying * Math.PI) / 2) * Math.sign(spin || 1), lying ? 20 : 9, dt)
        tilt = damp(tilt, watching ? 0.24 : mode === 'flee' ? -0.3 : 0, 7, dt)
        squash = damp(squash, 0, 9, dt)
        if (!still) {
          const g = ground(game)
          if (g) entity.position.y = g.height(entity.position.x, entity.position.z) + up + lift + lying * 0.16
        } else entity.position.y = home.y + up + lift
        const shiver = caffeine > 0 ? Math.sin(t * 70) * 0.035 : fright > 0 ? Math.sin(t * 50) * 0.03 : 0
        if (mode === 'sleep') entity.rotation.set(0, face, 0.3 + Math.sin(t * 1.3) * 0.03)
        else entity.rotation.set(tilt, face + shiver, roll + shiver)
        const b = 1 + squash + (mode === 'sleep' ? Math.sin(t * 1.3) * 0.02 : 0)
        entity.scale.set(1 / Math.sqrt(b), b, 1 / Math.sqrt(b))

        if (loaded && root) {
          const wantBrolly = wet > 0.35 && !params.lovesRain && awake() && caffeine <= 0
          if (wantBrolly && brolly < 0.05) game.sound.play('builtin:pop', { at: entity, pitch: 1.5, volume: 0.35 })
          brolly = damp(brolly, wantBrolly ? 1 : 0, 12, dt)
          if (brolly < 0.01) brolly = 0
          umbrella.scale.setScalar(Math.max(0.0001, brolly) * 1000)
          umbrella.rotation.y = t * 0.4
          const joy = mode === 'cheer'
          const panic = mode === 'flee' || mode === 'air' || (dark && mode === 'walk')
          const wave = Math.sin(t * 13) * 0.45
          armL.rotation.z = damp(
            armL.rotation.z,
            brolly > 0.3 ? 0.35 : joy ? 2.5 + wave * 0.5 : panic ? 2.3 + wave : Math.abs(Math.sin(hop * 3)) * 0.2,
            16,
            dt,
          )
          armR.rotation.z = damp(
            armR.rotation.z,
            joy ? -2.5 + wave * 0.5 : panic ? -2.3 + wave : waving > 0 ? -2.5 + wave : -Math.abs(Math.sin(hop * 3)) * 0.2,
            16,
            dt,
          )
          const out = mode === 'air' || mode === 'floor'
          const blinkNow = mode === 'sleep' || Math.sin(t * 0.9 + home.x * 7) > 0.992
          eyes.scale.setScalar(out ? 0.0001 : caffeine > 0 || fright > 0 ? 1.45 : 1)
          if (blinkNow && !out) eyes.scale.y = 0.14
          eyesX.scale.setScalar(out ? 1000 : 0.0001)
          mouth.scale.setScalar(fright > 0 || panic || joy || (talk.speaking(entity) && Math.sin(t * 16) > 0) ? 1000 * (joy ? 1.25 : 1) : 0.0001)
          const fz = damp(frizz.scale.x / 1000, sooty > 0 ? 1 : 0, 10, dt)
          frizz.scale.setScalar(Math.max(0.0001, fz * 1000))
          hat.position.y = 0.86 * k + (sooty > 0 ? 0.17 : 0) * k + (fright > 0 ? 0.1 : 0) * k
          const tint = sooty > 8 ? '#6d6373' : sooty > 0 ? '#a69ba6' : '#ffffff'
          if (entity.model!.color !== tint) entity.model!.color = tint
        }
      },
      edited(change: { transform?: unknown }) {
        if (change.transform) {
          home.copy(entity.position)
          target.copy(home)
          seat = yaw = face = entity.rotation.y
        }
      },
      say,
      cheer,
      wake() {
        mode = 'idle'
        wait = 2
        caffeine = 16
        squash = 0.35
      },
      get calm() {
        return awake()
      },
    }
  },
})

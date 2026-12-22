import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { clamp, damp, DISH_IN, footprints, lerp, middlePivot, overSea, pivot, SHORE, surface, whenReady } from '../lib/world'
import { fluff, type Fluff } from '../lib/fluff'
import { drape } from '../lib/drape'
import { lightning, rainfall, vapour } from '../lib/weather'
import { story, wish } from '../lib/town'

const SMILE = 0
const FROWN = 1
const OH = 2
const BIG = 3
const GRR = 4
/** What it drinks from: the middle, how far out the vapour may rise, the height of the water and its color. */
const SEA_BOWL = { x: 0, z: 0, r: SHORE, y: 0.1, color: '#dff6f6' }

export default defineBehavior({
  name: 'Storm',
  description: 'You: a small thunderstorm that floats, drinks, rains, zaps and grumbles. Its size in centimetres is its strength and its life.',
  params: {
    mug: { type: 'entity', label: 'Coffee mug', description: 'Where it can drink coffee.', group: 'Size' },
    startSize: { type: 'number', default: 2.4, min: 1, max: 8, step: 0.1, unit: 'cm', label: 'Starting size', group: 'Size' },
    startCap: {
      type: 'number',
      default: 3.4,
      min: 2,
      max: 10,
      step: 0.1,
      unit: 'cm',
      label: 'Biggest at first',
      description: 'Every wish granted raises this (Forecast card).',
      group: 'Size',
    },
    drink: {
      type: 'number',
      default: 0.95,
      min: 0.1,
      max: 4,
      step: 0.05,
      unit: 'cm/s',
      label: 'Drinking',
      description: 'How fast it grows over water.',
      group: 'Size',
    },
    rainCost: { type: 'number', default: 0.36, min: 0, max: 2, step: 0.02, unit: 'cm/s', label: 'Raining costs', group: 'Size' },
    zapCost: { type: 'number', default: 0.5, min: 0, max: 2, step: 0.05, unit: 'cm', label: 'A zap costs', group: 'Size' },
    drying: {
      type: 'number',
      default: 0.025,
      min: 0,
      max: 0.5,
      step: 0.005,
      unit: 'cm/s',
      label: 'Lamp dries it',
      description: 'It slowly shrinks under the lamp.',
      group: 'Size',
    },
    gone: { type: 'number', default: 0.65, min: 0.2, max: 1, step: 0.05, unit: 'cm', label: 'Evaporates at', group: 'Size' },
    speed: { type: 'number', default: 8.5, min: 2, max: 20, step: 0.5, unit: 'm/s', label: 'Speed', group: 'Moving' },
    glide: {
      type: 'number',
      default: 3.4,
      min: 0.5,
      max: 12,
      step: 0.1,
      label: 'Grip',
      description: 'Low: drifts like a cloud. High: stops at once.',
      group: 'Moving',
    },
    height: { type: 'number', default: 2.9, min: 2, max: 10, step: 0.1, unit: 'm', label: 'Floating height', group: 'Moving' },
    zapEvery: { type: 'number', default: 0.8, min: 0.2, max: 4, step: 0.1, unit: 's', label: 'Between zaps', group: 'Moving' },
    lean: {
      type: 'number',
      default: 3.8,
      min: 0,
      max: 8,
      step: 0.1,
      unit: 'm',
      label: 'Aim help',
      description: 'Rain and lightning lean toward something that wants them within this distance.',
      group: 'Moving',
    },
    pale: { type: 'color', default: '#fbf7ff', label: 'Small cloud color', group: 'Look' },
    dark: { type: 'color', default: '#8d84bb', label: 'Big storm color', group: 'Look' },
    rainColor: { type: 'color', default: '#bfeaf6', label: 'Rain color', group: 'Look' },
    fluffLength: { type: 'number', default: 0.2, min: 0, max: 0.6, step: 0.01, unit: 'm', label: 'Cotton length', group: 'Look' },
    rainSound: { type: 'sound', default: 'builtin:rain-light', label: 'Rain', group: 'Sounds' },
    zapSound: { type: 'sound', default: 'sounds/zap.sound.json', label: 'Zap', group: 'Sounds' },
    thunderSound: { type: 'sound', default: 'builtin:thunder', label: 'Thunder', group: 'Sounds' },
    drinkSound: { type: 'sound', default: 'sounds/slurp.sound.json', label: 'Drinking', group: 'Sounds' },
    smallRumble: { type: 'sound', default: 'sounds/squeak.sound.json', label: 'Little grumble', group: 'Sounds' },
    bigRumble: { type: 'sound', default: 'sounds/grumble.sound.json', label: 'Big grumble', group: 'Sounds' },
    strikeEffect: { type: 'effect', default: 'effects/zap-hit.effect.json', label: 'Where a zap lands', group: 'Look' },
  },
  setup({ entity, params, game }) {
    let size = params.startSize
    let cap = params.startCap
    let coffee = 0
    let raining = false
    let drinking: '' | 'sea' | 'coffee' = ''
    let frozen = false
    let gone = false
    let cool = 0
    let windup = 0
    let rumbleCool = 0
    let rumbling = 0
    let flash = 0
    let happy = 0
    let shock = 0
    let blink = 2
    let squash = 0
    let squashV = 0
    let lean = 0
    let full = 0
    let topped = false
    let guide: { x: number; z: number } | null = null
    const pos = entity.position
    const vel = new THREE.Vector3()
    const shove = new THREE.Vector3()
    const a = new THREE.Vector3()
    const b = new THREE.Vector3()
    const top = new THREE.Color()
    const belly = new THREE.Color()
    const c = new THREE.Color()
    const rainC = new THREE.Color()
    const ringAt = { x: pos.x, z: pos.z }
    const COFFEE = new THREE.Color('#8a5a38')
    const COFFEE2 = new THREE.Color('#5a3420')
    const NIGHT = new THREE.Color('#5f5592')
    let wool: Fluff | null = null
    const eyes: THREE.Group[] = []
    const brows: THREE.Group[] = []
    const cheeks: THREE.Group[] = []
    const mouths: THREE.Group[] = []
    const home = [new THREE.Vector3(), new THREE.Vector3()]
    const rain = rainfall(game.scene, 300)
    const steam = vapour(game.scene)
    const bolt = lightning(game.scene)
    const shadow = drape('#1c1440', [
      [0, 0.62],
      [0.55, 0.55],
      [0.85, 0.3],
      [1.15, 0],
    ])
    const ring = drape(
      '#fff6da',
      [
        [0.93, 0],
        [0.97, 0.8],
        [1.03, 0.8],
        [1.07, 0],
      ],
      56,
    )
    game.scene.add(shadow.mesh, ring.mesh)
    let bowl = SEA_BOWL
    let rainNoise: ReturnType<typeof game.sound.play> = null
    let drinkNoise: ReturnType<typeof game.sound.play> = null
    const radius = () => 0.3 + 0.3 * size
    const ground = (x: number, z: number) => surface(game, x, z)

    const ready = whenReady(entity, (root) => {
      const cloud = root.getObjectByName('Cloud') as THREE.Mesh
      wool = fluff(cloud, { layers: 16, length: params.fluffLength, density: 6.5, cotton: true, droop: 0.12, wobble: 0.035 })
      for (const s of ['L', 'R']) {
        eyes.push(middlePivot(root, 'Eye' + s))
        brows.push(middlePivot(root, 'Brow' + s))
        cheeks.push(middlePivot(root, 'Cheek' + s))
      }
      for (const g of [...eyes, ...brows, ...cheeks]) {
        g.position.multiplyScalar(1.06)
        g.position.z += 0.05
        g.children[0]!.scale.setScalar(1.35)
        g.children[0]!.position.multiplyScalar(1.35)
      }
      eyes.forEach((e, i) => home[i]!.copy(e.position))
      const face: [string, number, number, number][] = [
        ['MouthSmile', 0, 0.1981, 0.7299],
        ['MouthFrown', 0, 0.1981, 0.7299],
        ['MouthO', 0, 0.1861, 0.7272],
        ['MouthBig', 0, 0, 0],
        ['MouthGrr', 0, 0.1981, 0.7299],
      ]
      for (const [n, x, y, z] of face) mouths.push(pivot(root, n, x, y, z))
      for (const g of mouths) g.position.z += 0.07
      for (const g of cheeks)
        g.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
          if (m?.emissive) {
            m.emissive.set('#ff6f7d')
            m.emissiveIntensity = 0.45
          }
        })
      root.traverse((o) => {
        o.castShadow = false
      })
    })

    // Lightning and rain lean toward whatever is asking for them.
    const aim = new THREE.Vector3()
    const w = new THREE.Vector3()
    const slant = { x: 0, z: 0 }
    const findAim = (kind = 'zap') => {
      let best = params.lean
      let found = false
      for (const e of game.findByBehavior('Wish')) {
        const q = wish(e)
        if (!q?.active || q.kind !== kind) continue
        e.getWorldPosition(w)
        const d = Math.hypot(w.x - pos.x, w.z - pos.z)
        if (d < best) {
          best = d
          found = true
          aim.copy(w)
        }
      }
      return found
    }
    const strike = () => {
      const power = size
      if (!findAim()) aim.copy(pos)
      a.set(pos.x, pos.y - radius() * 0.3, pos.z)
      b.set(aim.x, ground(aim.x, aim.z), aim.z)
      for (const f of footprints(game)) if (Math.hypot(f.x - aim.x, f.z - aim.z) < f.r * 0.8) b.y = Math.max(b.y, f.h)
      bolt.strike(a, b, 0.6 + power * 0.22)
      flash = 1
      shock = 0.45
      squashV -= 9
      size = Math.max(1, size - params.zapCost)
      if (params.strikeEffect) game.effects.spawn(params.strikeEffect, b, { size: 0.55 + power * 0.14 })
      game.sound.play(params.zapSound, { pitch: 1.35 - power * 0.09 })
      if (power > 2.6) game.sound.play(params.thunderSound, { volume: clamp((power - 2) * 0.22, 0, 1), delay: 0.12 })
      game.input.vibrate(0.4 + power * 0.08, 0.18)
      game.events.emit('camera-shake', { strength: 0.05 + power * 0.035, seconds: 0.35 })
      game.events.emit('strike', { x: aim.x, z: aim.z, size: power, radius: 0.75 + power * 0.14 })
    }

    game.events.on('chapter', () => {
      happy = 2
    })
    return {
      start() {
        entity.scale.setScalar(radius())
        void game.sound.preload([params.zapSound, params.rainSound, params.drinkSound, params.smallRumble, params.bigRumble])
      },
      update(dt) {
        const playing = (story(game)?.playing ?? true) && !frozen && !gone
        const loaded = ready()
        const t = game.time.elapsed
        // --- steering: drifts like a cloud, heavier when big
        const m = game.input.move
        const top_ = params.speed * (1 - 0.035 * (size - 2))
        const grip = params.glide / (0.75 + size * 0.1)
        const gx = guide ? guide.x - pos.x : 0
        const gz = guide ? guide.z - pos.z : 0
        const gl = Math.max(2.5, Math.hypot(gx, gz))
        const mx = guide ? (gx / gl) * 1.5 : playing ? m.x : 0
        const mz = guide ? (gz / gl) * 1.5 : playing ? -m.y : 0
        vel.x = damp(vel.x, mx * top_ * (raining ? 0.72 : 1), grip, dt)
        vel.z = damp(vel.z, mz * top_ * (raining ? 0.72 : 1), grip, dt)
        shove.multiplyScalar(Math.exp(-2.2 * dt))
        pos.x = clamp(pos.x + (vel.x + shove.x) * dt, -31, 32)
        pos.z = clamp(pos.z + (vel.z + shove.z) * dt, -19, 18.5)
        let want = Math.max(0, ground(pos.x, pos.z)) + params.height + size * 0.34
        for (const f of footprints(game)) {
          const d = Math.hypot(f.x - pos.x, f.z - pos.z) - f.r - radius()
          if (d < 1.4) want = Math.max(want, lerp(f.h + 0.9 + radius() * 0.75, want, clamp(d / 1.4, 0, 1)))
        }
        pos.y = damp(pos.y, want + Math.sin(t * 1.4) * 0.14, 3.2, dt)

        // --- drinking, raining, drying
        const overWater = overSea(game, pos.x, pos.z)
        const mug = params.mug
        const overMug = !!mug && Math.hypot(mug.position.x - pos.x, mug.position.z - pos.z) < 3.4
        const wantRain = playing && game.input.down('rain') && size > 1.02
        raining = wantRain && windup <= 0
        if (size < cap - 0.12 || !(overMug || overWater)) topped = false
        drinking =
          playing && !raining && !topped && (size < cap || (overMug && coffee < 0.95)) && Math.hypot(vel.x, vel.z) < params.speed * 0.98
            ? overMug
              ? 'coffee'
              : overWater
                ? 'sea'
                : ''
            : ''
        if (drinking) {
          const got = params.drink * (0.75 + size * 0.09) * dt
          coffee = clamp(drinking === 'coffee' ? coffee + dt * 0.75 : coffee - dt * 0.3, 0, 1)
          size = Math.min(cap, size + got)
          if (size >= cap && !(drinking === 'coffee' && coffee < 0.95)) {
            topped = true
            full = 1.2
            squashV += 5
            game.sound.play('builtin:pop', { pitch: 0.7 })
          }
        }
        if (raining) size = Math.max(1, size - params.rainCost * (0.6 + size * 0.14) * dt)
        if (playing && !drinking && !topped) size -= params.drying * dt * (size < 1.15 ? 1.8 : 1)
        if (playing && size < params.gone) {
          gone = true
          game.sound.play('builtin:pop', { pitch: 1.6 })
          game.events.emit('evaporated')
        }
        if (raining && !rainNoise) rainNoise = game.sound.play(params.rainSound, { loop: true, volume: 0.9, fadeIn: 0.15 })
        if (!raining && rainNoise) {
          rainNoise.stop(0.35)
          rainNoise = null
        }
        if (drinking && !drinkNoise) drinkNoise = game.sound.play(params.drinkSound, { loop: true, volume: 0.55, fadeIn: 0.1 })
        if (drinkNoise) {
          drinkNoise.pitch = 0.75 + (size / cap) * 0.6
          if (!drinking) {
            drinkNoise.stop(0.15)
            drinkNoise = null
          }
        }

        const asked = raining && findAim(coffee > 0.45 ? 'coffee' : 'rain')
        const far = asked ? Math.max(2.2, Math.hypot(aim.x - pos.x, aim.z - pos.z)) : 1
        slant.x = damp(slant.x, asked ? ((aim.x - pos.x) / far) * 2.2 : 0, 5, dt)
        slant.z = damp(slant.z, asked ? ((aim.z - pos.z) / far) * 2.2 : 0, 5, dt)

        // --- zap: a short swell, then the bolt
        cool -= dt
        if (playing && windup <= 0 && cool <= 0 && game.input.pressed('zap')) {
          if (size > 1.35) {
            windup = 0.17
            cool = params.zapEvery
          } else {
            cool = 0.4
            shock = 0.3
            squashV += 4
            game.sound.play(params.smallRumble, { pitch: 1.5 })
            game.events.emit('fizzle')
          }
        }
        if (windup > 0) {
          squashV += 60 * dt
          flash = Math.max(flash, 0.35)
          if ((windup -= dt) <= 0) strike()
        }
        // --- grumble: hello, or look out
        rumbleCool -= dt
        rumbling = Math.max(0, rumbling - dt)
        if (playing && rumbleCool <= 0 && game.input.pressed('grumble')) {
          rumbleCool = 1.1
          rumbling = 0.7
          squashV += 5
          const big = clamp((size - 2.6) / 2.2, 0, 1)
          if (big < 0.95) game.sound.play(params.smallRumble, { volume: 1 - big * 0.7, pitch: 1.25 - size * 0.08 })
          if (big > 0.05) game.sound.play(params.bigRumble, { volume: 0.3 + big * 0.7, pitch: 1.3 - size * 0.07 })
          game.events.emit('rumble', { x: pos.x, z: pos.z, size, radius: 3.2 + size * 0.9 })
        }

        // --- body: springy, leans into the wind
        squashV += (-squash * 150 - squashV * 9) * dt
        squash = clamp(squash + squashV * dt, -0.4, 0.4)
        const r = radius()
        const breathe = Math.sin(t * 2.1) * 0.018 + (rumbling > 0 ? Math.sin(t * 55) * 0.03 : 0) + (drinking ? Math.sin(t * 13) * 0.022 : 0)
        const vanish = gone ? Math.max(0.001, entity.scale.x / Math.max(r, 0.01) - dt * 1.6) : 1
        entity.scale.set(r * (1 - squash * 0.5 - breathe) * vanish, r * (1 + squash + breathe) * vanish, r * (1 - squash * 0.5 - breathe) * vanish)
        lean = damp(lean, vel.x, 5, dt)
        entity.rotation.set(vel.z * 0.018, Math.PI + clamp(lean * 0.045, -0.4, 0.4), lean * 0.016)
        flash = Math.max(0, flash - dt * 3.2)
        happy = Math.max(0, happy - dt)
        shock = Math.max(0, shock - dt)
        full = Math.max(0, full - dt)

        if (loaded && wool) {
          const heavy = clamp((size - 1.6) / 5, 0, 1)
          top.set(params.pale).lerp(c.set(params.dark), heavy * 0.85)
          belly
            .set(params.pale)
            .multiplyScalar(0.72)
            .lerp(NIGHT, 0.25 + heavy * 0.7)
          top.lerp(COFFEE, coffee * 0.72)
          belly.lerp(COFFEE2, coffee * 0.85)
          const u = wool.uniforms
          u.uTop.value.copy(top)
          u.uBelly.value.copy(belly)
          u.uTime.value = t
          u.uLen.value = params.fluffLength * (0.8 + 0.5 / size)
          u.uFlash.value = flash * 1.5
          u.uDrag.value.set(vel.x * 0.09, 0, vel.z * 0.09)
          // the face
          blink -= dt
          if (blink < -0.13) blink = 1.6 + Math.random() * 3
          const lidded = blink < 0 ? 0.12 : drinking ? 0.35 : happy > 0 || full > 0 ? 0.28 : size < 1.2 ? 0.75 : shock > 0 ? 1.25 : 1
          const lx = clamp(vel.x * 0.006, -0.045, 0.045)
          const ly = clamp(-vel.z * 0.005 - (raining ? 0.03 : 0), -0.05, 0.04)
          eyes.forEach((e, i) => {
            e.scale.y = damp(e.scale.y, lidded, 26, dt)
            e.position.x = damp(e.position.x, home[i]!.x + lx, 9, dt)
            e.position.y = damp(e.position.y, home[i]!.y + ly, 9, dt)
          })
          const cross = windup > 0 || shock > 0 || rumbling > 0
          brows.forEach((g, i) => {
            g.rotation.z = damp(g.rotation.z, (i ? -1 : 1) * (cross ? 0.5 : size < 1.3 ? -0.42 : -0.08), 14, dt)
          })
          cheeks.forEach((g) => g.scale.setScalar(damp(g.scale.x, full > 0 || drinking ? 1.6 : 1, 8, dt)))
          const mouth = drinking
            ? OH
            : windup > 0 || shock > 0
              ? GRR
              : happy > 0
                ? BIG
                : rumbling > 0
                  ? size > 3
                    ? GRR
                    : BIG
                  : raining
                    ? OH
                    : size < 1.3
                      ? FROWN
                      : SMILE
          mouths.forEach((g, i) => g.scale.setScalar(i !== mouth ? 0.0001 : i === SMILE ? 1 : 1000))
        }
        // --- on the ground below
        shadow.place(pos.x, pos.z, r * 1.02, ground)
        shadow.material.opacity = gone ? 0 : 0.8
        const showRing = playing
        ring.mesh.visible = showRing
        const drawn = showRing && !raining && findAim()
        if (drawn) {
          ringAt.x = damp(ringAt.x, aim.x, 14, dt)
          ringAt.z = damp(ringAt.z, aim.z, 14, dt)
        } else {
          ringAt.x = damp(ringAt.x, pos.x + slant.x, 22, dt)
          ringAt.z = damp(ringAt.z, pos.z + slant.z, 22, dt)
        }
        if (showRing) ring.place(ringAt.x, ringAt.z, (drawn ? 1.25 + Math.sin(t * 6) * 0.08 : r * 0.95) + (windup > 0 ? 0.2 : 0), ground, 1, t * 0.35)
        ring.material.color.set(size < 1.35 ? '#ff9d8a' : windup > 0 || drawn ? '#ffe14d' : raining ? '#bff0ff' : '#fff6da')
        ring.material.opacity = size < 1.35 ? 0.5 + Math.sin(t * 9) * 0.4 : drawn ? 0.95 : 0.55
        rainC.set(params.rainColor).lerp(c.set('#7d4a2a'), coffee)
        rain.update(dt, raining, pos.x, pos.y - r * 0.32, pos.z, r * 0.92, vel.x, vel.z, ground, rainC, slant.x, slant.z)
        if (drinking === 'sea') bowl = SEA_BOWL
        else if (drinking && mug) bowl = { x: mug.position.x, z: mug.position.z, r: 2.7, y: 3, color: '#c79a72' }
        steam.update(dt, !!drinking, pos.x, bowl.y, pos.y - r * 0.2, pos.z, r * 1.25, bowl.color, bowl)
        bolt.update(dt)
      },
      destroy() {
        rain.destroy()
        steam.destroy()
        bolt.destroy()
        shadow.mesh.removeFromParent()
        ring.mesh.removeFromParent()
        rainNoise?.stop()
        drinkNoise?.stop()
      },
      get x() {
        return pos.x
      },
      get y() {
        return pos.y
      },
      get z() {
        return pos.z
      },
      get size() {
        return size
      },
      get cap() {
        return cap
      },
      get radius() {
        return radius()
      },
      get rainRadius() {
        return radius() * 0.92
      },
      get raining() {
        return raining
      },
      get rainX() {
        return pos.x + slant.x
      },
      get rainZ() {
        return pos.z + slant.z
      },
      get coffee() {
        return coffee
      },
      get drinking() {
        return drinking
      },
      grow(cm: number, softly = false) {
        size = clamp(size + cm, softly ? 0.78 : 0.9, cap)
        if (!softly) squashV += cm > 0 ? 6 : -6
      },
      push(x: number, z: number) {
        shove.x += x
        shove.z += z
      },
      setCap(cm: number) {
        cap = cm
      },
      cheer() {
        happy = 2.2
        squashV += 7
      },
      freeze(on: boolean) {
        frozen = on
      },
      /** Back after evaporating, small and wide awake. */
      reform() {
        size = params.startSize
        gone = false
        coffee = 0
        happy = 2
        vel.set(0, 0, 0)
        shove.set(0, 0, 0)
      },
      glideTo(x: number, z: number) {
        guide = { x, z }
        frozen = true
      },
    }
  },
})

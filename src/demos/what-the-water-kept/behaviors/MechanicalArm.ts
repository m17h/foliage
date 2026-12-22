import * as THREE from 'three'
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'MechanicalArm',
  description: 'The jointed arm: reaches for the mouse, helps itself to things nearby, grips, pulls and lets go.',
  params: {
    upper: {
      type: 'number',
      default: 1.7,
      min: 0.5,
      max: 5,
      unit: 'm',
      label: 'Upper arm',
      description: 'Length of the first piece, as drawn.',
      group: 'More',
    },
    fore: {
      type: 'number',
      default: 1.6,
      min: 0.5,
      max: 5,
      unit: 'm',
      label: 'Forearm',
      description: 'Length of the second piece, as drawn.',
      group: 'More',
    },
    quickness: { type: 'number', default: 7, min: 1, max: 25, label: 'Quickness', description: 'How fast the claw follows the aim.' },
    help: {
      type: 'number',
      default: 1.1,
      min: 0,
      max: 3,
      unit: 'm',
      label: 'Helping hand',
      description: 'The claw is drawn to things this close to the aim.',
    },
    grabRange: {
      type: 'number',
      default: 0.75,
      min: 0.2,
      max: 2,
      unit: 'm',
      label: 'Grab range',
      description: 'How far from a thing the claw can still close on it.',
    },
    snag: {
      type: 'number',
      default: 1.4,
      min: 0.5,
      max: 5,
      unit: 'm',
      label: 'Slides free at',
      description: 'A carried thing caught this far behind the claw slides past what it caught on.',
    },
    gripSound: { type: 'sound', default: 'sounds/claw-grip.sound.json', label: 'Grip sound', group: 'Sounds' },
    openSound: { type: 'sound', default: 'sounds/claw-open.sound.json', label: 'Open sound', group: 'Sounds' },
    creakSound: { type: 'sound', default: 'builtin:creak', label: 'Pulling sound', group: 'Sounds' },
    tearSound: { type: 'sound', default: 'sounds/tear-loose.sound.json', label: 'Torn loose sound', group: 'Sounds' },
  },
  setup({ entity, params, game }) {
    const shoulder = new THREE.Vector3()
    const rel = new THREE.Vector3(0.9, -0.9, 0)
    const aim = new THREE.Vector3()
    const claw = new THREE.Vector3()
    const elbow = new THREE.Vector3()
    const mouse = new THREE.Vector3()
    const lastNdc = new THREE.Vector2(9, 9)
    const dir = new THREE.Vector3()
    const spot = new THREE.Vector3()
    const stick = new THREE.Vector3(1.4, -0.8, 0)
    let held: any = null
    let bend = 1
    let closing = 0
    let idle = 99
    let strain = 0
    let lag = 0
    let creak = 0
    let near: any = null
    let hover = 0
    let sub: any = null
    let upper: any
    let fore: any
    let wrist: any
    let f1: any
    let f2: any
    const reach = () => params.upper + params.fore - 0.06

    function things() {
      return game.findByBehavior('Grabbable')
    }
    function closest(from: THREE.Vector3, within: number) {
      let best: any = null
      let d0 = within
      for (const t of things()) {
        const g = t.get('Grabbable')
        if (!g || !g.free() || !t.active) continue
        const d = Math.max(0, t.getWorldPosition(spot).distanceTo(from) - g.radius())
        if (d < d0) {
          d0 = d
          best = t
        }
      }
      return best
    }
    function grip(thing: any) {
      held = thing
      closing = 1
      strain = 0
      lag = 0
      const g = thing.get('Grabbable')
      g.taken()
      if (!g.stuck()) sub.get('Submarine').setLoad(g.weight())
      game.sound.play(params.gripSound, { at: claw })
      game.input.vibrate(0.4, 0.1)
      game.events.emit('gripped', { thing })
    }
    function release(torn = false) {
      if (!held) return
      const thing = held
      held = null
      closing = 0
      if (thing.get('Grabbable')?.sliding()) thing.body.teleport(spot.set(claw.x, claw.y, thing.position.z)) // never let go of it inside a wall
      sub.get('Submarine').setLoad(0)
      if (!thing.destroyed) thing.get('Grabbable')?.dropped()
      game.sound.play(params.openSound, { at: claw, volume: 0.8 })
      game.events.emit('released', { thing, torn })
    }

    return {
      start() {
        sub = entity.parent
        const part = (n: string) => game.getEntity(n)
        upper = part('arm-upper')
        fore = part('arm-fore')
        wrist = part('arm-wrist')
        f1 = part('arm-finger-a')
        f2 = part('arm-finger-b')
      },
      fixedUpdate(dt) {
        const s = sub.get('Submarine')
        const face = s.facing()
        shoulder.set(sub.position.x + 0.62 * face, sub.position.y - 0.72, 0)
        // where the player points: mouse, right stick, or nothing (then she helps herself)
        const n = game.input.pointerNdc
        idle += dt
        if (Math.abs(n.x - lastNdc.x) + Math.abs(n.y - lastNdc.y) > 0.002) {
          if (lastNdc.x !== 9) idle = 0
          lastNdc.set(n.x, n.y)
        }
        if (game.input.device === 'gamepad') {
          const l = game.input.look
          if (l.lengthSq() > 0.5) {
            stick.x += l.x * 0.012
            stick.y -= l.y * 0.012
            if (stick.length() > reach()) stick.setLength(reach())
            idle = 0
          }
          aim.copy(shoulder).add(stick)
        } else aim.copy(game.pointerToWorld(mouse))
        aim.z = 0
        const pointed = idle < 4
        near = held ? null : closest(pointed ? aim : shoulder, pointed ? params.help : reach() + 0.5)
        if (near && near.getWorldPosition(spot).distanceTo(shoulder) < reach() + near.get('Grabbable').radius() + 0.3) aim.copy(spot)
        else {
          near = null
          if (!pointed)
            aim.set(shoulder.x + (held ? 1.15 : 1.25) * face, shoulder.y - (held ? 1.35 : 0.75) + Math.sin(game.time.elapsed * 1.1) * 0.08, 0)
        }
        dir.copy(aim).sub(shoulder)
        dir.z = 0
        const far = THREE.MathUtils.clamp(dir.length(), 0.55, reach())
        dir.normalize()
        const wall = game.physics.raycast(shoulder, dir, far + 0.3, { exclude: held ? [sub, held] : [sub] })
        let stop = far
        if (wall && !wall.entity.get('Grabbable')) stop = Math.max(0.5, Math.min(far, wall.distance - 0.25))
        spot.copy(dir).multiplyScalar(stop)
        const heavy = held ? 1 - held.get('Grabbable').weight() * 0.6 : 1
        spot
          .sub(rel)
          .multiplyScalar(1 - Math.exp(-params.quickness * heavy * dt))
          .clampLength(0, (held ? 6.5 : 22) * dt)
        rel.add(spot) // a loaded claw swings round, it does not whip

        const g = held?.get('Grabbable')
        if (held && (held.destroyed || !g)) {
          held = null
          closing = 0
          s.setLoad(0)
        }
        if (held && g.stuck()) {
          // the thing is still fixed: the claw stays on it, pulling makes it give
          held.getWorldPosition(claw)
          rel.copy(claw).sub(shoulder)
          const over = rel.length() - reach() * 0.86
          const lean = dir.dot(rel.clone().normalize()) < 0.55 && pointed ? 0.8 : 0
          const pull = Math.max(0, over) * 2.6 + lean + Math.min(1.2, sub.body.velocity.length() * 0.22)
          if (over > 0) s.pull(rel.x * over * 9, rel.y * over * 9)
          strain += (pull > 0.75 ? pull : -0.6) * dt
          strain = Math.max(0, strain)
          creak -= dt
          if (pull > 0.75 && creak <= 0) {
            creak = 0.55
            game.sound.play(params.creakSound, { at: claw, pitch: 0.7 + strain * 0.2 })
            game.events.emit('camera-shake', { strength: 0.06, seconds: 0.2 })
          }
          g.wiggle(Math.min(1, pull))
          if (strain > g.hold()) {
            g.loosen(rel)
            s.setLoad(g.weight())
            game.sound.play(params.tearSound, { at: claw })
            game.events.emit('camera-shake', { strength: 0.3, seconds: 0.3 })
          }
          if (rel.length() > reach() + 0.9) release(true)
        } else {
          claw.copy(shoulder).add(rel)
          if (held) {
            // carried by its handle, swinging a little behind the claw
            const b = held.body
            const h = g.handle()
            dir.set(claw.x + rel.x * 0.04, claw.y - h, 0)
            spot.copy(dir).sub(held.position)
            spot.z = 0
            // caught on a beam or a sill: let it slide past rather than lose it
            const behind = spot.length()
            lag = behind > params.snag ? lag + dt : 0
            if (lag > 0.3) g.slideFree(true)
            else if (behind < 0.4) g.slideFree(false)
            {
              b.wakeUp()
              b.velocity.copy(spot).multiplyScalar(11 * (1 - g.weight() * 0.35))
              if (b.velocity.length() > 11) b.velocity.setLength(11)
              b.velocity.x += sub.body.velocity.x * 0.75
              b.velocity.y += sub.body.velocity.y * 0.75
              const lean = THREE.MathUtils.clamp(-sub.body.velocity.x * 0.05, -0.4, 0.4)
              b.angularVelocity.z = (lean - held.rotation.z) * 5
            }
          }
        }
        if (game.input.pressed('grip') && !game.paused) {
          if (held) release()
          else {
            const t =
              near && near.getWorldPosition(spot).distanceTo(claw) < params.grabRange + near.get('Grabbable').radius()
                ? near
                : closest(claw, params.grabRange)
            if (t) grip(t)
            else {
              closing = 1
              game.sound.play(params.openSound, { at: claw, volume: 0.5, pitch: 1.25 })
            }
          }
        }
      },
      update(dt) {
        if (!upper) return
        const s = sub.get('Submarine')
        const face = s.facing()
        // follow the drawn hull, not the physics step
        const sx = sub.position.x + 0.62 * face
        const sy = sub.position.y - 0.72
        let dx = rel.x
        let dy = rel.y
        const a = params.upper
        const b = params.fore
        let d = Math.hypot(dx, dy)
        if (d > a + b - 0.02) {
          dx *= (a + b - 0.02) / d
          dy *= (a + b - 0.02) / d
          d = a + b - 0.02
        }
        if (d < 0.35) d = 0.35
        const base = Math.atan2(dy, dx)
        const k = Math.acos(THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1))
        // the elbow keeps to the outside and does not flip back and forth
        const want = Math.cos(base + k) * face - Math.cos(base - k) * face
        if (Math.abs(want) > 0.35) bend = want > 0 ? 1 : -1
        const a1 = base + k * bend
        elbow.set(sx + Math.cos(a1) * a, sy + Math.sin(a1) * a, 0)
        const a2 = Math.atan2(sy + dy - elbow.y, sx + dx - elbow.x)
        const put = (e: any, x: number, y: number, r: number) => {
          e.position.x = x - sub.position.x
          e.position.y = y - sub.position.y
          e.rotation.z = r
        }
        put(upper, sx, sy, a1)
        put(fore, elbow.x, elbow.y, a2)
        if (fore.sprite) fore.sprite.flipY = Math.cos(a2) < 0
        if (upper.sprite) upper.sprite.flipY = Math.cos(a1) < 0
        const wx = sx + dx
        const wy = sy + dy
        const hand = held ? -Math.PI / 2 + Math.cos(a2) * 0.5 : a2
        put(wrist, wx, wy, hand)
        if (!held) closing = Math.max(0, closing - dt * 3.2)
        hover += ((near ? 1 : 0) - hover) * (1 - Math.exp(-10 * dt))
        const open = held ? 0.42 : 0.2 + (1 - closing) * (0.32 + hover * 0.42) + Math.sin(game.time.elapsed * 2) * 0.03
        const c = Math.cos(hand)
        const q = Math.sin(hand)
        put(f1, wx + c * 0.1 - q * 0.08, wy + q * 0.1 + c * 0.08, hand + open)
        put(f2, wx + c * 0.1 + q * 0.08, wy + q * 0.1 - c * 0.08, hand - open)
      },
      holding: () => held,
      reachingFor: () => near,
      claw: () => claw,
      release,
    }
  },
})

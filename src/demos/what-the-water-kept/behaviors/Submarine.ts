import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { paint } from '../lib/painted'

/** Collision groups: the hull and what the claw carries pass through each other. */
const HULL_GROUPS = (0x0002 << 16) | (0xffff & ~0x0004)

export default defineBehavior({
  name: 'Submarine',
  description: 'Steers the submarine: heavy, floaty movement, turning, the headlamp, bumps against walls.',
  params: {
    speed: { type: 'number', default: 4.3, min: 1, max: 12, unit: 'm/s', label: 'Speed', description: 'Cruising speed with an empty claw.' },
    boost: {
      type: 'number',
      default: 1.55,
      min: 1,
      max: 3,
      unit: '×',
      label: 'Full ahead',
      description: 'Speed multiplier while the boost is held. Uses more air.',
    },
    response: {
      type: 'number',
      default: 2.1,
      min: 0.3,
      max: 10,
      label: 'Response',
      description: 'How quickly she answers the helm. Lower feels heavier.',
    },
    loadSlowdown: {
      type: 'number',
      default: 0.42,
      min: 0,
      max: 0.9,
      label: 'Load slowdown',
      description: 'Share of the speed lost with the heaviest keepsake in the claw.',
    },
    bumpSpeed: {
      type: 'number',
      default: 5.2,
      min: 1,
      max: 12,
      unit: 'm/s',
      label: 'Bump speed',
      description: 'Hitting a wall harder than this costs air.',
    },
    bumpAir: {
      type: 'number',
      default: 3,
      min: 0,
      max: 20,
      unit: 's',
      label: 'Air lost by a bump',
      description: 'Seconds of air that leak out after a hard bump.',
    },
    lampBrightness: { type: 'number', default: 1.5, min: 0, max: 5, label: 'Headlamp', description: 'How bright the headlamp shines in deep water.' },
    bumpSound: { type: 'sound', default: 'sounds/hull-knock.sound.json', label: 'Bump sound', group: 'Sounds' },
    motorSound: { type: 'sound', default: 'sounds/motor.sound.json', label: 'Motor sound', group: 'Sounds' },
    bumpEffect: { type: 'effect', default: 'effects/air-leak.effect.json', label: 'Bump effect' },
  },
  setup({ entity, params, game }) {
    const wanted = new THREE.Vector3()
    const sent = new THREE.Vector3()
    const push = new THREE.Vector3()
    const tug = new THREE.Vector3()
    const knock = new THREE.Vector3()
    const point = new THREE.Vector3()
    let facing = 1
    let turn = 1
    let tilt = 0
    let load = 0
    let stun = 0
    let sinceBump = 9
    let lampAngle = 0
    let frozen = false
    let visual: any = null
    let screw: any = null
    let lamp: any = null
    let beam: any = null
    let wake: any = null
    let name: any = null
    let motor: any = null
    const child = (id: string) => game.getEntity(id)

    /** Height of the water's surface over a point: the open sea, or a pocket of trapped air. */
    function surfaceAt(x: number, y: number) {
      for (const pocket of game.findByBehavior('AirPocket')) {
        const s = pocket.get('AirPocket')?.surfaceFor(x, y)
        if (s != null) return s as number
      }
      return Math.sin(game.time.elapsed * 0.9) * 0.07
    }

    return {
      start() {
        visual = child('dunnock-body')
        screw = child('dunnock-screw')
        lamp = child('dunnock-lamp')
        beam = child('dunnock-beam')
        wake = child('dunnock-wake')
        name = child('dunnock-name')
        const raw = entity.collider?.raw
        if (raw) {
          raw.setRotationWrtParent({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }) // the capsule lies along the hull
          raw.setCollisionGroups(HULL_GROUPS)
        }
        motor = entity.sound.play(params.motorSound, { volume: 0.25, loop: true })
      },
      fixedUpdate(dt) {
        const body = entity.body!
        // a sudden change of speed since the last step is a wall
        const hit = sent.distanceTo(body.velocity)
        sinceBump += dt
        if (hit > params.bumpSpeed * 0.62 && sinceBump > 0.7) {
          sinceBump = 0
          const hard = hit > params.bumpSpeed
          game.sound.play(params.bumpSound, { volume: hard ? 1 : 0.45, at: entity.position })
          game.events.emit('camera-shake', { strength: hard ? 0.32 : 0.12, seconds: 0.25 })
          if (hard) {
            entity.get('AirSupply')?.spend(params.bumpAir)
            paint(game, params.bumpEffect, entity.position)
            game.input.vibrate(0.6, 0.2)
          }
        }
        stun = Math.max(0, stun - dt)
        const move = game.input.move
        const boosting = game.input.down('sprint') && move.lengthSq() > 0.04 && !frozen
        const speed = params.speed * (boosting ? params.boost : 1) * (1 - load * params.loadSlowdown)
        if (frozen) wanted.set(0, 0, 0)
        else wanted.set(move.x, move.y, 0).multiplyScalar(speed * (stun > 0 ? 0.25 : 1))
        if (load > 0 && move.y < 0.2) wanted.y -= load * 0.8 // the claw's burden drags her down
        const answer = 1 - Math.exp(-params.response * (wanted.lengthSq() > 0.05 ? 1 : 0.7) * dt)
        const v = body.velocity
        v.x += (wanted.x - v.x) * answer
        v.y += (wanted.y - v.y) * answer
        v.z = 0
        v.addScaledVector(push, dt * 2.1).addScaledVector(tug, dt)
        v.add(knock)
        knock.set(0, 0, 0)
        push.set(0, 0, 0)
        tug.set(0, 0, 0)
        // she floats: never higher than her hatch out of the water
        const top = surfaceAt(entity.position.x, entity.position.y) - 0.55
        if (entity.position.y > top - 0.25) v.y = Math.min(v.y, (top - entity.position.y) * 5)
        sent.copy(v)
        if (Math.abs(move.x) > 0.15 && !frozen) facing = move.x > 0 ? 1 : -1
        entity.get('AirSupply')?.setEffort(boosting ? 1.7 : 1)
      },
      update(dt) {
        const v = entity.body!.velocity
        turn += (facing - turn) * (1 - Math.exp(-9 * dt))
        const s = Math.abs(turn) < 0.12 ? 0.12 * Math.sign(turn || facing) : turn
        tilt += (THREE.MathUtils.clamp(v.y * 0.055, -0.32, 0.32) * facing - v.x * 0.012 - tilt) * (1 - Math.exp(-4 * dt))
        if (visual) {
          visual.scale.x = s
          if (name) name.scale.x = Math.sign(s)
          visual.rotation.z = tilt
          visual.position.y = Math.sin(game.time.elapsed * 1.3) * 0.045
        }
        const go = Math.min(1, v.length() / params.speed)
        if (screw?.sprite) screw.sprite.speed = 0.25 + go * 1.9
        if (wake?.effect) {
          wake.position.x = -1.95 * facing
          wake.effect.amount = 0.08 + go * 1.2
        }
        if (motor) {
          motor.volume = 0.12 + go * 0.3
          motor.pitch = 0.8 + go * 0.45 - load * 0.12
        }
        // the lamp looks where she looks, and leans a little toward the claw's aim
        game.pointerToWorld(point)
        const aim =
          game.input.device === 'gamepad' ? game.input.look.y * -0.02 : THREE.MathUtils.clamp((point.y - entity.position.y) * 0.05, -0.38, 0.38)
        lampAngle += (aim + tilt * facing * 0.7 - lampAngle) * (1 - Math.exp(-5 * dt))
        const dark = THREE.MathUtils.smoothstep(-entity.position.y, 2, 24)
        if (lamp) {
          const a = facing > 0 ? lampAngle : Math.PI - lampAngle
          lamp.position.set(1.72 * turn, 0.72, 0)
          lamp.rotation.z = a + Math.PI / 2
          if (lamp.light) lamp.light.intensity = params.lampBrightness * (0.3 + dark * 0.7)
        }
        if (beam?.sprite) beam.sprite.opacity = 0.16 + dark * 0.5
      },
      destroy() {
        motor?.stop(0.3)
      },
      /** -1 looking left, 1 looking right. */
      facing: () => facing,
      tilt: () => tilt,
      surfaceAt,
      setLoad(weight: number) {
        load = weight
      },
      /** Water that carries her along (m/s²), for one step. */
      carry(x: number, y: number) {
        push.x += x
        push.y += y
      },
      /** The arm holding on to something fixed, for one step. */
      pull(x: number, y: number) {
        tug.x += x
        tug.y += y
      },
      knock(x: number, y: number, seconds = 0.5) {
        knock.x += x
        knock.y += y
        stun = Math.max(stun, seconds)
        sinceBump = 0
      },
      freeze(on: boolean) {
        frozen = on
      },
      place(x: number, y: number) {
        sent.set(0, 0, 0)
        entity.body!.stop()
        entity.body!.teleport(point.set(x, y, entity.position.z))
      },
    }
  },
})

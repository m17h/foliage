import * as THREE from 'three'
import { defineBehavior } from 'engine'

/** Collision groups: what the claw carries passes through the hull; sliding free, through everything. */
const CARGO_GROUPS = (0x0004 << 16) | (0xffff & ~0x0002)
const SLIDING_GROUPS = 0x0004 << 16

export default defineBehavior({
  name: 'Grabbable',
  description: 'The claw can take hold of it. It may be fixed in place until it is pulled hard enough.',
  needs: { body: { kind: 'dynamic' }, collider: {} },
  params: {
    weight: {
      type: 'number',
      default: 0.3,
      min: 0,
      max: 1,
      label: 'Weight',
      description: '0 light as paper, 1 the heaviest thing she can lift. Slows the submarine.',
    },
    size: {
      type: 'number',
      default: 0.5,
      min: 0.1,
      max: 3,
      unit: 'm',
      label: 'Grip size',
      description: 'How far from its middle the claw can hold it.',
    },
    handle: {
      type: 'number',
      default: 0.5,
      min: 0,
      max: 3,
      unit: 'm',
      label: 'Handle height',
      description: 'Where the claw holds it, above its middle.',
    },
    fixed: { type: 'boolean', default: false, label: 'Fixed in place', description: 'It hangs or is nailed down until pulled loose.' },
    pullTime: { type: 'number', default: 1.2, min: 0.05, max: 6, unit: 's', label: 'Pull', description: 'How long to pull before it comes loose.' },
    vanish: {
      type: 'number',
      default: 0,
      min: 0,
      max: 30,
      unit: 's',
      label: 'Sinks away after',
      description: 'Seconds after being let go until it fades away. 0 keeps it.',
    },
  },
  setup({ entity, params, game }) {
    let stuck = false
    let taken = false
    let locked = false
    let sliding = false
    let shake = 0
    let gone = 0
    const slideFree = (on: boolean) => {
      if (on === sliding) return
      sliding = on
      entity.collider?.raw.setCollisionGroups(on ? SLIDING_GROUPS : CARGO_GROUPS)
    }
    const home = new THREE.Vector3()
    return {
      start() {
        home.copy(entity.position)
        stuck = params.fixed
        entity.collider?.raw.setCollisionGroups(CARGO_GROUPS)
        if (stuck) entity.body!.kind = 'static'
      },
      update(dt) {
        if (stuck) entity.rotation.z = Math.sin(game.time.elapsed * 38) * 0.035 * shake
        shake = Math.max(0, shake - dt * 3)
        if (gone > 0) {
          gone -= dt
          if (entity.sprite) entity.sprite.opacity = Math.min(1, gone)
          if (gone <= 0) entity.destroy()
        }
      },
      edited({ transform }) {
        if (transform) home.copy(entity.position)
      },
      free: () => !taken && !locked && gone <= 0,
      stuck: () => stuck,
      hold: () => params.pullTime,
      weight: () => params.weight,
      radius: () => params.size,
      handle: () => params.handle,
      home: () => home,
      sliding: () => sliding,
      slideFree,
      wiggle(x: number) {
        shake = x
      },
      loosen(toward: THREE.Vector3) {
        stuck = false
        entity.body!.kind = 'dynamic'
        entity.body!.velocity.copy(toward).normalize().multiplyScalar(-1.5)
        game.events.emit('loosened', { thing: entity })
      },
      taken() {
        taken = true
        if (!stuck) entity.body!.gravityScale = 0
      },
      dropped() {
        taken = false
        slideFree(false)
        if (!stuck) {
          entity.body!.gravityScale = 1
          if (params.vanish > 0) gone = params.vanish
        }
      },
      /** Put back where it was found (she blacked out). */
      goHome() {
        taken = false
        slideFree(false)
        entity.body!.stop()
        entity.body!.gravityScale = 1
        entity.body!.teleport(home, new THREE.Quaternion())
        if (params.fixed) {
          stuck = true
          entity.body!.kind = 'static'
        }
      },
      /** Delivered: nobody grabs it again. */
      retire() {
        locked = true
        taken = true
      },
    }
  },
})

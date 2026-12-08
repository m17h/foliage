import * as THREE from 'three'
import { defineBehavior, FallGuard, NavAgent, colliderExtent, type Entity } from 'engine'

/**
 * A character that walks around on its own and, if you like, chases a
 * target (the player by default) that comes near, attacking when close. It
 * animates through the same character animator as the player, so it walks,
 * runs, attacks and reacts with the same feel. Needs a solid collider.
 *
 * Others call `entity.get(Wanderer).hit()` / `.die()` for reactions.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Wanderer',
  description: 'Walks around on its own; can chase and attack the player when it comes near.',
  category: 'Enemies',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  params: {
    mode: { type: 'select', default: 'wander', options: [{ value: 'wander', label: 'Wander' }, { value: 'chase', label: 'Wander and chase' }, { value: 'guard', label: 'Stand and chase' }], label: 'Does', description: 'What it does on its own.' },
    walkSpeed: { type: 'number', default: 1.2, min: 0.1, max: 10, step: 0.1, unit: 'm/s', label: 'Walk speed' },
    chaseSpeed: { type: 'number', default: 4.5, min: 0.1, max: 20, step: 0.1, unit: 'm/s', label: 'Chase speed' },
    target: { type: 'entity', label: 'Chases', description: 'Who it chases (empty: the player character).', group: 'More', auto: { behaviors: ['ThirdPersonCharacter', 'FirstPersonCharacter'], tag: 'player' } },
    route: { type: 'entity', pick: 'path', label: 'Walks along', description: 'A Path object it walks along instead of wandering (back and forth along an open path, round and round a loop; it pauses at the ends).', group: 'More' },
    range: { type: 'number', default: 8, min: 1, max: 100, step: 0.5, unit: 'm', label: 'Wander range', description: 'How far from its starting point it wanders.', group: 'More' },
    sight: { type: 'number', default: 10, min: 1, max: 100, step: 0.5, unit: 'm', label: 'Notices within', description: 'How close the target must be before it gives chase.', group: 'More' },
    attackRange: { type: 'number', default: 1.4, min: 0, max: 10, step: 0.05, unit: 'm', label: 'Attacks within', description: 'How close it gets before attacking (0: never attacks).', group: 'More' },
    attackRest: { type: 'number', default: 1.2, min: 0, max: 10, step: 0.1, unit: 's', label: 'Rest between attacks', group: 'More' },
    pause: { type: 'number', default: 2, min: 0, max: 20, step: 0.1, unit: 's', label: 'Pause', description: 'How long it stands still between walks.', group: 'More' },
    turnSpeed: { type: 'number', default: 360, min: 30, max: 2000, step: 10, unit: '°/s', label: 'Turn speed', group: 'More' },
    gravity: { type: 'number', default: 22, min: 1, max: 80, step: 0.5, unit: 'm/s²', label: 'Gravity', group: 'More' },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`Wanderer: "${entity.name}" needs Collision to walk on things: in the inspector, Add, then Collision (a capsule fits a character).`)
      return {}
    }
    const character = game.physics.addCharacter(entity, { stepHeight: 0.35, maxSlope: THREE.MathUtils.degToRad(50) })
    const home = entity.getWorldPosition(new THREE.Vector3())
    // Off the edge of the world (nothing below): back home.
    const fall = new FallGuard(game, entity)
    const goal = new THREE.Vector3().copy(home)
    const here = new THREE.Vector3()
    const there = new THREE.Vector3()
    const to = new THREE.Vector3()
    const velocity = new THREE.Vector3()
    const flat = new THREE.Vector3()
    // 3D navmesh (runtime/nav): round walls and other walkers once it is baked; straight at the goal until then.
    const extent = colliderExtent(entity)
    const nav = new NavAgent(game, entity, { plane: '3d', radius: Math.max(0.15, extent.halfWidth), height: Math.max(0.5, extent.height) })
    const steer = new THREE.Vector3()
    const ahead = new THREE.Vector3()
    let wait = Math.random() * params.pause
    let walking = false
    let chasing = false
    let stuck = 0
    let rest = 0
    let target: Entity | null = null
    // The facing, kept here: Euler angles read back from physics may come out as (180°, y, 180°).
    let yaw = Math.atan2(-entity.getForward(ahead).x, -ahead.z)

    /** Along its route (a Path): the waypoints, and which it walks to. */
    let stops: THREE.Vector3[] = []
    let stop = -1
    const routeStops = () => {
      stops = params.route?.path && !params.route.destroyed ? params.route.path.waypoints(1.5, true) : []
      return stops.length > 1
    }
    /** At an end of an open route (it pauses there); loops never pause. */
    // An open route's waypoints go there and back ([start .. far end .. back]): its ends are the first and the middle one.
    const atRouteEnd = () => !params.route?.path?.closed && (stop === 0 || stop === stops.length / 2)
    const pickGoal = () => {
      if (routeStops()) {
        if (stop < 0) {
          // Start at the waypoint nearest to it.
          entity.getWorldPosition(here)
          let best = Infinity
          stops.forEach((s, i) => {
            const d = s.distanceToSquared(here)
            if (d < best) {
              best = d
              stop = i
            }
          })
        } else stop = (stop + 1) % stops.length
        goal.copy(stops[stop]!)
        walking = true
        stuck = 0
        return
      }
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * params.range
      goal.set(home.x + Math.cos(a) * r, home.y, home.z + Math.sin(a) * r)
      walking = true
      stuck = 0
    }
    const findTarget = () => (params.target ?? game.findByBehavior('ThirdPersonCharacter')[0] ?? game.findByBehavior('FirstPersonCharacter')[0] ?? game.findByTag('player')[0] ?? null)

    return {
      /** Moved by hand (the editor's paused game): it wanders around where it was put. */
      edited(change) {
        if (!change.transform) return
        entity.getWorldPosition(home)
        goal.copy(home)
      },
      /** Plays a hit reaction (heavy: stops what it does). */
      hit(heavy = false) {
        entity.model?.animator.hit({ heavy })
      },
      die() {
        entity.model?.animator.die()
      },
      /** True while it is chasing its target. */
      get chasing() {
        return chasing
      },

      start() {
        target = findTarget()
      },

      fixedUpdate(dt) {
        const anim = entity.model?.animator
        const dead = anim?.dead ?? false
        entity.getWorldPosition(here)
        if (rest > 0 && rest !== Infinity) rest -= dt
        if (rest === Infinity && !anim?.action) rest = params.attackRest
        let speed = 0
        chasing = false
        if (!dead && params.mode !== 'wander' && target && !target.destroyed) {
          target.getWorldPosition(there)
          const d = Math.hypot(there.x - here.x, there.z - here.z)
          if (d < params.sight) {
            chasing = true
            goal.copy(there)
            walking = true
            if (d <= params.attackRange && params.attackRange > 0) {
              walking = false
              if (anim && !anim.action && rest <= 0 && anim.do('attack', { onEnd: () => (rest = params.attackRest) })) rest = Infinity
            }
          }
        }
        if (!chasing && params.mode === 'guard') {
          goal.copy(home)
          walking = Math.hypot(home.x - here.x, home.z - here.z) > 0.5
        }
        if (!dead && walking && !(anim?.locked ?? false)) {
          to.set(goal.x - here.x, 0, goal.z - here.z)
          const left = to.length()
          // Along a route it walks on through the waypoints, pausing only at the ends of an open one.
          const passing = !chasing && stop >= 0 && stops.length > 1 && !!params.route?.path && !atRouteEnd()
          if (left < 0.3 && !chasing) {
            if (passing) pickGoal()
            else {
              walking = false
              wait = params.pause * (0.5 + Math.random())
            }
          } else {
            speed = chasing ? params.chaseSpeed : params.walkSpeed
            // Slow down into the goal; give up on goals behind walls.
            if (!chasing && !passing) speed = Math.min(speed, left * 2)
            to.normalize()
            if (nav.steer(goal, speed, dt, steer) && steer.lengthSq() > 1e-4) {
              speed = Math.min(speed, steer.length())
              to.copy(steer).normalize()
            }
            entity.getForward(ahead).setY(0)
            const blocked = game.physics.raycast(here.setY(here.y + 0.5), ahead, 0.8, { exclude: entity })
            if (blocked && !chasing) {
              stuck += dt
              if (stuck > 0.5) pickGoal()
            }
            const want = Math.atan2(-to.x, -to.z)
            const delta = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw))
            const max = THREE.MathUtils.degToRad(params.turnSpeed) * dt
            yaw += THREE.MathUtils.clamp(delta, -max, max)
            entity.rotation.set(0, yaw, 0)
            // Walk where it faces (turning first when the goal is behind).
            const facing = Math.max(0, Math.cos(delta))
            velocity.x = -Math.sin(yaw) * speed * facing
            velocity.z = -Math.cos(yaw) * speed * facing
          }
        } else if (!dead && params.mode !== 'guard') {
          wait -= dt
          if (wait <= 0) pickGoal()
        }
        if (!walking || dead) {
          velocity.x += (0 - velocity.x) * Math.min(1, 12 * dt)
          velocity.z += (0 - velocity.z) * Math.min(1, 12 * dt)
        }
        velocity.y = character.grounded ? 0 : velocity.y - params.gravity * dt
        character.move(velocity, dt)
        if (fall.check(character.grounded, 8, dt)) {
          entity.body?.teleport(home)
          velocity.set(0, 0, 0)
          fall.reset()
        }
        if (fall.takeRescued()) velocity.set(0, 0, 0)
        if (anim) {
          flat.set(character.velocity.x, 0, character.velocity.z)
          anim.move(flat)
          anim.grounded = character.grounded
          anim.verticalSpeed = velocity.y
        }
      },
    }
  },
})

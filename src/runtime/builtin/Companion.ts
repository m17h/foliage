import * as THREE from 'three'
import { defineBehavior, Mover, NavAgent, SpriteAnimator2D, colliderExtent, findPlayer, type Entity, type Situation2D } from 'engine'

/**
 * A friendly character the game runs: it follows the player (keeping a
 * little distance, catching up when left behind), stands where it is, or
 * walks a route of stops. It moves with the same physics character as the
 * player, finds its way around walls, and animates by itself (idle, walk,
 * run). Add Talk to give it something to say.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
const ANIMS = 'Which animation plays when'

export default defineBehavior({
  name: 'Companion',
  description: 'A friendly character: follows the player, stands, or walks a route. 2D and 3D.',
  category: 'Characters',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  actions: [
    { name: 'follow', label: 'Follow the player' },
    { name: 'stay', label: 'Stay here' },
  ],
  params: {
    does: { type: 'select', default: 'follow', options: [{ value: 'follow', label: 'Follows the player' }, { value: 'stand', label: 'Stands' }, { value: 'route', label: 'Walks a route' }], label: 'Does' },
    speed: { type: 'number', default: 0, min: 0, max: 50, step: 0.1, unit: 'm/s', zero: 'Automatic', label: 'Speed', description: 'Automatic: as fast as the player.' },
    distance: { type: 'number', default: 1.5, min: 0.3, max: 50, step: 0.1, unit: 'm', label: 'Keeps within', description: 'How close it stays to the player.', when: { does: ['follow'] } },
    route: { type: 'entity', label: 'Route', description: 'An object whose children are the stops it walks between.', when: { does: ['route'] } },
    wait: { type: 'number', default: 1.5, min: 0, max: 600, step: 0.5, unit: 's', label: 'Waits at each stop', group: 'More', when: { does: ['route'] } },
    catchUp: { type: 'number', default: 15, min: 2, max: 1000, step: 1, unit: 'm', label: 'Catches up past', description: 'Left this far behind, it appears beside the player.', group: 'More', when: { does: ['follow'] } },
    target: { type: 'entity', label: 'Follows', description: 'Who it follows (empty: the player).', group: 'More', auto: { behaviors: ['TopDownCharacter', 'PlatformerCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter'], tag: 'player' } },
    playIdle: { type: 'string', default: '', label: 'Standing', group: ANIMS },
    playWalk: { type: 'string', default: '', label: 'Walking', group: ANIMS },
    playRun: { type: 'string', default: '', label: 'Running', group: ANIMS },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`Companion: "${entity.name}" needs Collision to walk around things: in the inspector, Add, then Collision.`)
      return {}
    }
    const flat = game.sceneMode === '2d'
    const side = flat && game.physics.gravity.lengthSq() > 1e-6
    const plane = flat ? (side ? 'side' : '2d') : '3d'
    const e = colliderExtent(entity)
    const mover = new Mover(game, entity, { plane, acceleration: 30 })
    const nav = new NavAgent(game, entity, { plane, radius: Math.max(0.15, e.halfWidth), height: Math.max(0.5, e.height) })
    const anim = new SpriteAnimator2D(entity, (): Partial<Record<Situation2D, string>> => ({ idle: params.playIdle, walk: params.playWalk, run: params.playRun }), true)
    const here = new THREE.Vector3()
    const there = new THREE.Vector3()
    const wanted = new THREE.Vector3()
    let mode = params.does
    let stop = 0
    let waitLeft = 0
    let lastMode = params.does
    const speed = () => {
      if (params.speed > 0) return params.speed
      const p = findPlayer(game)
      const v = (p?.get('TopDownCharacter') as { walkSpeed?: number } | null)?.walkSpeed
      return v && v > 0 ? v : flat ? 4 : 5
    }
    const leader = (): Entity | null => params.target ?? findPlayer(game)
    const dist = () => (flat ? Math.hypot(there.x - here.x, side ? 0 : there.y - here.y) : Math.hypot(there.x - here.x, there.z - here.z))
    return {
      /** Moved by hand (the editor's paused game): it walks on from there and comes back there after a fall. */
      edited(change) {
        if (change.transform) mover.rehome()
      },
      follow() {
        mode = 'follow'
      },
      stay() {
        mode = 'stand'
      },
      fixedUpdate(dt: number) {
        if (params.does !== lastMode) mode = lastMode = params.does
        wanted.set(0, 0, 0)
        entity.getWorldPosition(here)
        const who = leader()
        if (mode === 'follow' && who) {
          who.getWorldPosition(there)
          const d = dist()
          nav.ignore = who
          if (d > params.catchUp) {
            // Left far behind: appear just behind the player.
            const back = there.clone().add(flat ? new THREE.Vector3(-0.8, side ? 0 : -0.3, 0) : new THREE.Vector3(0, 0, 1))
            if (flat) back.z = entity.position.z
            if (entity.body) entity.body.teleport(back)
            else entity.position.copy(back)
          } else if (d > params.distance) nav.toward(there, speed() * (d > params.distance * 2.5 ? 1.15 : 0.85), dt, wanted, params.distance * 0.8)
        } else if (mode === 'route' && params.route) {
          const stops = params.route.children.length ? params.route.children : [params.route]
          const target = stops[stop % stops.length]!
          target.getWorldPosition(there)
          if (dist() < 0.3) {
            waitLeft -= dt
            if (waitLeft <= 0) {
              stop++
              waitLeft = params.wait
            }
          } else nav.toward(there, speed() * 0.6, dt, wanted, 0.2)
        }
        mover.move(wanted, dt)
      },
      update() {
        if (!flat) {
          const a = entity.model?.animator
          if (a) {
            const v = mover.character.velocity
            a.move(here.set(v.x, 0, v.z))
            a.grounded = mover.grounded
          }
          return
        }
        if (!entity.sprite) return
        const s = mover.speed
        const facing = side ? undefined : { x: mover.facing.x, y: mover.facing.y }
        if (s > 0.25) anim.show(s > speed() * 0.9 ? 'run' : 'walk', { left: mover.facing.x < 0, facing, speed: s, drawnFor: speed() })
        else anim.show('idle', { left: mover.facing.x < 0, facing })
      },
    }
  },
})

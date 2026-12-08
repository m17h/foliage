import * as THREE from 'three'
import { defineBehavior, SpriteAnimator2D, colliderExtent, healthOf, passesThroughEnemies, type Entity, type Situation2D } from 'engine'

/**
 * A simple 2D enemy: walks back and forth, turning at walls and ledges (or
 * after a set distance), and if you like chases the player it sees. Touching
 * the player hurts them; in side view, landing on its head defeats it (the
 * player bounces). Seen from above it patrols left and right or up and down
 * and chases in any direction. The sprite animates by itself like the
 * player's: walk, run while chasing, hurt, defeated.
 *
 * Others call `entity.get(Patroller).defeat()`; the game hears
 * `enemy-defeated` ({ entity }).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
const ANIMS = 'Which animation plays when'

export default defineBehavior({
  name: 'Patroller',
  description: 'Walks back and forth, turning at walls and ledges; can chase the player and hurt them on touch.',
  category: 'Enemies',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  params: {
    mode: { type: 'select', default: 'patrol', options: [{ value: 'patrol', label: 'Patrol' }, { value: 'chase', label: 'Patrol and chase' }], label: 'Does', description: 'Walks back and forth, or also chases the player it sees.' },
    walkSpeed: { type: 'number', default: 1.6, min: 0.1, max: 20, step: 0.1, unit: 'm/s', label: 'Walk speed' },
    route: { type: 'entity', pick: 'path', label: 'Patrols along', description: 'A Path object it walks along: back and forth along an open path, round and round a loop (turning at walls and ledges). Empty: back and forth from where it starts.' },
    chaseSpeed: { type: 'number', default: 3.5, min: 0.1, max: 30, step: 0.1, unit: 'm/s', label: 'Chase speed', group: 'More' },
    distance: { type: 'number', default: 0, min: 0, max: 200, step: 0.5, unit: 'm', label: 'Patrol distance', description: 'Turns after walking this far from where it started (0: only at walls and ledges).', group: 'More' },
    axis: { type: 'select', default: 'x', options: [{ value: 'x', label: 'Left and right' }, { value: 'y', label: 'Up and down' }], label: 'Patrols', description: 'Seen from above: which way it walks.', group: 'More' },
    turnAtLedges: { type: 'boolean', default: true, label: 'Turns at ledges', description: 'Side view: turns around instead of walking off an edge.', group: 'More' },
    sight: { type: 'number', default: 6, min: 0.5, max: 100, step: 0.5, unit: 'm', label: 'Sees within', description: 'How close the player must be (with nothing solid between) before it chases.', group: 'More' },
    target: { type: 'entity', label: 'Chases', description: 'Who it chases and hurts (empty: the player character).', group: 'More', auto: { behaviors: ['PlatformerCharacter', 'TopDownCharacter'], tag: 'player' } },
    hurts: { type: 'boolean', default: true, label: 'Hurts on touch', description: 'Touching it hurts the player (knocks them back).', group: 'More' },
    stompable: { type: 'boolean', default: true, label: 'Can be stomped', description: 'Side view: the player landing on its head defeats it.', group: 'More' },
    gravity: { type: 'number', default: 40, min: 0, max: 150, step: 1, unit: 'm/s²', label: 'Gravity', description: 'How strongly it falls in side view.', group: 'More' },
    footsteps: { type: 'boolean', default: true, label: 'Step sounds', description: 'Steps make sounds that match the ground in scenes whose sound is automatic.', group: 'More' },
    stepVolume: { type: 'number', default: 0.6, min: 0, max: 2, step: 0.05, label: 'Step volume', description: 'How loud its steps are.', group: 'More' },
    playIdle: { type: 'string', default: '', label: 'Standing', group: ANIMS },
    playWalk: { type: 'string', default: '', label: 'Walking', group: ANIMS },
    playRun: { type: 'string', default: '', label: 'Chasing', group: ANIMS },
    playHurt: { type: 'string', default: '', label: 'Getting hurt', group: ANIMS },
    playDie: { type: 'string', default: '', label: 'Defeated', group: ANIMS },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`Patroller: "${entity.name}" needs Collision to walk on things: in the inspector, Add, then Collision.`)
      return {}
    }
    const character = game.physics.addCharacter(entity, { stepHeight: 0.15, maxSlope: THREE.MathUtils.degToRad(50), snapToGround: 0.2 })
    const choices = (): Partial<Record<Situation2D, string>> => ({ idle: params.playIdle, walk: params.playWalk, run: params.playRun, hurt: params.playHurt, die: params.playDie })
    const anim = new SpriteAnimator2D(entity, choices, false)
    const home = entity.getWorldPosition(new THREE.Vector3())
    const here = new THREE.Vector3()
    const there = new THREE.Vector3()
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    const velocity = new THREE.Vector3()
    let heading = entity.sprite?.flipX ? -1 : 1
    let headingY = 0
    let chasing = false
    let defeated = false
    let turnRest = 0
    /** Along its route (a Path): +1 forward, -1 back. */
    let routeWay = 1
    let routeOf: Entity | null = null
    const routeSpot = new THREE.Vector3()
    let stride = 0
    let touchRest = 0
    const fromAbove = () => game.physics.gravity.lengthSq() < 1e-6
    /** Its collider's size, measured once a step (asking physics is not free with many enemies). */
    let e = colliderExtent(entity)
    const findTarget = (): Entity | null => params.target ?? game.findByBehavior('PlatformerCharacter')[0] ?? game.findByBehavior('TopDownCharacter')[0] ?? game.findByTag('player')[0] ?? null

    /** Something solid within `reach` past its side (`sx`, `sy` direction), at body height. */
    const blocked = (sx: number, sy: number, reach: number) => {
      entity.getWorldPosition(here)
      from.set(here.x, here.y + e.bottom + e.height * 0.5, 0)
      dir.set(sx, sy, 0)
      const size = sy !== 0 ? e.height / 2 : e.halfWidth
      const hit = game.physics.raycast(from, dir, size + reach, { exclude: entity })
      return !!hit && hit.entity !== findTarget()
    }
    /** No ground just ahead of its feet (side view). */
    const ledgeAhead = () => {
      entity.getWorldPosition(here)
      from.set(here.x + heading * (e.halfWidth + 0.15), here.y + e.bottom + 0.2, 0)
      dir.set(0, -1, 0)
      return !game.physics.raycast(from, dir, 0.7, { exclude: entity })
    }
    /** Can it see the target: near enough, nothing solid between (side view: about the same height). */
    const sees = (target: Entity) => {
      entity.getWorldPosition(here)
      target.getWorldPosition(there)
      const dx = there.x - here.x
      const dy = there.y - here.y
      const d = Math.hypot(dx, dy)
      if (d > params.sight || (!fromAbove() && Math.abs(dy) > 2.5)) return false
      from.set(here.x, here.y + e.bottom + e.height * 0.6, 0)
      dir.set(dx, dy + 0.0001, 0)
      const hit = game.physics.raycast(from, dir, d, { exclude: entity })
      return !hit || hit.entity === target
    }

    /** Defeated: nothing bumps into it or stands on it any more (its defeat still plays). */
    const ghost = () => {
      if (entity.collider && !entity.collider.trigger) entity.collider.trigger = true
    }
    const defeat = () => {
      if (defeated) return
      defeated = true
      ghost()
      game.events.emit('enemy-defeated', { entity })
      if (params.footsteps && game.sound.automatic) game.sound.play('hit', { at: entity, volume: 0.8 })
      anim.show('die', { left: heading < 0, restart: true })
      game.after(0.6, () => entity.destroy())
    }

    return {
      /** Moved by hand (the editor's paused game): where it was put is its home. */
      edited(change) {
        if (change.transform) entity.getWorldPosition(home)
      },
      /** True while it chases its target. */
      get chasing() {
        return chasing
      },
      /** Plays its defeat and removes it. */
      defeat,
      fixedUpdate(dt) {
        if (defeated) return
        // Beaten some other way (its Health ran out): stops, and stops being solid, right away.
        if (healthOf(entity)?.defeated) {
          ghost()
          return
        }
        e = colliderExtent(entity)
        turnRest = Math.max(0, turnRest - dt)
        touchRest = Math.max(0, touchRest - dt)
        const above = fromAbove()
        const target = findTarget()
        chasing = params.mode === 'chase' && !!target && !target.destroyed && sees(target)
        let speed = params.walkSpeed
        if (chasing && target) {
          entity.getWorldPosition(here)
          target.getWorldPosition(there)
          speed = params.chaseSpeed
          if (above) {
            const dx = there.x - here.x
            const dy = there.y - here.y
            const d = Math.hypot(dx, dy) || 1
            velocity.set((dx / d) * speed, (dy / d) * speed, 0)
            if (Math.abs(dx) > 0.05) heading = dx < 0 ? -1 : 1
          } else {
            if (Math.abs(there.x - here.x) > 0.2) heading = there.x < here.x ? -1 : 1
            // Chasing stops at a ledge rather than falling off.
            velocity.x = params.turnAtLedges && character.grounded && ledgeAhead() ? 0 : heading * speed
          }
        } else if (params.route?.path && !params.route.destroyed && params.route.path.length > 0.05) {
          // Along its route: towards a point a little ahead on the path, turning at the ends of an open one.
          const path = params.route.path
          entity.getWorldPosition(here)
          if (routeOf !== params.route) {
            routeOf = params.route
            routeWay = 1
          }
          const at = path.closest(here).distance
          if (!path.closed && turnRest <= 0 && ((routeWay > 0 && at >= path.length - 0.2) || (routeWay < 0 && at <= 0.2))) {
            routeWay = -routeWay
            turnRest = 0.25
          }
          path.pointAt(at + routeWay * 0.6, routeSpot)
          const dx = routeSpot.x - here.x
          const dy = above ? routeSpot.y - here.y : 0
          const d = Math.hypot(dx, dy)
          const sx = d > 1e-3 ? dx / d : heading
          const sy = d > 1e-3 ? dy / d : 0
          const stuck = blocked(Math.abs(sx) >= Math.abs(sy) ? Math.sign(sx) || heading : 0, Math.abs(sy) > Math.abs(sx) ? Math.sign(sy) : 0, 0.1)
          if (turnRest <= 0 && (stuck || (!above && params.turnAtLedges && character.grounded && Math.sign(sx) === heading && ledgeAhead()))) {
            routeWay = -routeWay
            turnRest = 0.25
          }
          if (Math.abs(dx) > 0.05) heading = dx < 0 ? -1 : 1
          if (above) velocity.set(sx * speed, sy * speed, 0)
          else velocity.x = Math.abs(dx) > 0.05 ? Math.sign(dx) * speed : 0
        } else {
          const vertical = above && params.axis === 'y'
          if (vertical && headingY === 0) headingY = 1
          const sx = vertical ? 0 : heading
          const sy = vertical ? headingY : 0
          entity.getWorldPosition(here)
          const far = params.distance > 0 && (vertical ? (here.y - home.y) * sy : (here.x - home.x) * sx) > params.distance
          const turn = turnRest <= 0 && (blocked(sx, sy, 0.1) || far || (!above && params.turnAtLedges && character.grounded && ledgeAhead()))
          if (turn) {
            if (vertical) headingY = -headingY
            else heading = -heading
            turnRest = 0.25
          }
          if (above) velocity.set(vertical ? 0 : heading * speed, vertical ? headingY * speed : 0, 0)
          else velocity.x = heading * speed
        }
        if (!above) velocity.y = character.grounded ? 0 : Math.max(-20, velocity.y - params.gravity * dt)
        // A platformer hero that passes through enemies passes through it too (touching still hurts, see below).
        const through = !!target && passesThroughEnemies(target)
        character.move(velocity, dt, through ? { passThrough: (o) => o === target } : undefined)

        // Touching the player: stomped from above, or it hurts them.
        if (target && !target.destroyed && touchRest <= 0) {
          entity.getWorldPosition(here)
          target.getWorldPosition(there)
          const me = e
          const them = colliderExtent(target)
          const overlapX = Math.abs(there.x - here.x) < me.halfWidth + them.halfWidth + 0.04
          const myTop = here.y + me.bottom + me.height
          const myBottom = here.y + me.bottom
          const theirBottom = there.y + them.bottom
          const theirTop = there.y + them.bottom + them.height
          const overlapY = theirBottom < myTop + 0.04 && theirTop > myBottom - 0.04
          if (overlapX && overlapY) {
            const player = target.get('PlatformerCharacter') as { velocity?: { y: number }; bounce?: (h?: number) => void; hurt?: (o: unknown) => boolean } | null
            const falling = !!player?.velocity && player.velocity.y <= 0
            // Where its feet were a step ago counts too: a fast fall can sink deep into an enemy it passes through.
            const wasAbove = falling && theirBottom - player!.velocity!.y * dt > myTop - 0.05
            if (!above && params.stompable && falling && (theirBottom > myTop - me.height * 0.45 || wasAbove)) {
              player?.bounce?.()
              defeat()
              touchRest = 0.3
            } else if (params.hurts) {
              const api = (player ?? target.get('TopDownCharacter')) as { hurt?: (o: unknown) => boolean } | null
              // A hurt player gets a moment to get away (no stomp from the knockback either).
              if (api?.hurt?.({ from: entity })) touchRest = 1
            }
          }
        }

        // A step now and then while it walks.
        const moved = Math.hypot(character.velocity.x, above ? character.velocity.y : 0)
        stride += moved * dt
        if (moved > 0.4 && stride > 0.5 + moved * 0.08) {
          stride = 0
          if (params.footsteps && game.sound.automatic) game.sound.footstep(entity.getWorldPosition(here), { volume: params.stepVolume, by: entity })
        }
      },

      update() {
        if (defeated || !entity.sprite) return
        const speed = Math.hypot(character.velocity.x, fromAbove() ? character.velocity.y : 0)
        const facing = fromAbove() ? { x: velocity.x, y: velocity.y } : undefined
        if (speed < 0.2) anim.show('idle', { left: heading < 0, facing })
        else anim.show(chasing ? 'run' : 'walk', { left: heading < 0, facing, speed, drawnFor: chasing ? params.chaseSpeed : params.walkSpeed })
      },
    }
  },
})

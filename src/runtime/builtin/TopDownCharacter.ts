import * as THREE from 'three'
import { defineBehavior, GridMotor, SpriteAnimator2D, TopDownMotor, colliderExtent, type Entity, type Situation2D } from 'engine'

/**
 * A character seen from above that the player walks around, ready to play:
 * "move" walks in 8 or 4 directions (or one tile at a time, like a classic
 * RPG), "sprint" runs, "interact" uses what is in front of it. Walls and
 * anything solid stop it. The sprite faces where it goes and animates by
 * itself: art drawn facing down, up and to the side (mirrored for the other
 * side) is found by its names ("walk@down", "walk_up", "walk-side"...);
 * art without directions just flips.
 *
 * "interact" tells the object in front: its behaviors' `interact(by)` are
 * called and the game hears `interact` ({ entity, target }).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
const ANIMS = 'Which animation plays when'

export default defineBehavior({
  name: 'TopDownCharacter',
  description: 'Walks around seen from above, in 8 or 4 directions or tile by tile. Animates its sprite by itself.',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  params: {
    walkSpeed: { type: 'number', default: 3.5, min: 0.2, max: 20, step: 0.1, unit: 'm/s', label: 'Walk speed', description: 'How fast it walks with the stick or keys pushed all the way.' },
    directions: { type: 'select', default: '8', options: [{ value: '8', label: '8 directions' }, { value: '4', label: '4 directions' }, { value: 'grid', label: 'Tile by tile' }], label: 'Moves in', description: 'Any direction, only straight lines, or one tile at a time like a classic RPG.' },
    runSpeed: { type: 'number', default: 6, min: 0.2, max: 30, step: 0.1, unit: 'm/s', label: 'Run speed', description: 'How fast it runs while sprint is held.', group: 'More' },
    acceleration: { type: 'number', default: 40, min: 1, max: 300, step: 1, unit: 'm/s²', label: 'Acceleration', description: 'How quickly it gets up to speed. Lower feels like ice.', group: 'More' },
    deceleration: { type: 'number', default: 50, min: 1, max: 300, step: 1, unit: 'm/s²', label: 'Stopping', description: 'How quickly it stops when you let go.', group: 'More' },
    tileSize: { type: 'number', default: 1, min: 0.1, max: 10, step: 0.05, unit: 'm', label: 'Tile size', description: 'Tile by tile: how far one step goes.', group: 'More' },
    runAction: { type: 'action', kind: 'button', default: 'sprint', label: 'Run with', group: 'More' },
    interactAction: { type: 'action', kind: 'button', default: 'interact', label: 'Use with', group: 'More' },
    reach: { type: 'number', default: 0.8, min: 0.1, max: 5, step: 0.05, unit: 'm', label: 'Use reach', description: 'How far in front of it things can be used.', group: 'More' },
    footsteps: { type: 'boolean', default: true, label: 'Step sounds', description: 'Steps make sounds that match the ground in scenes whose sound is automatic.', group: 'More' },
    stepVolume: { type: 'number', default: 1, min: 0, max: 2, step: 0.05, label: 'Step volume', description: 'How loud the steps are.', group: 'More' },
    playIdle: { type: 'string', default: '', label: 'Standing', group: ANIMS },
    playWalk: { type: 'string', default: '', label: 'Walking', group: ANIMS },
    playRun: { type: 'string', default: '', label: 'Running', group: ANIMS },
    playInteract: { type: 'string', default: '', label: 'Using things', group: ANIMS },
    playHurt: { type: 'string', default: '', label: 'Getting hurt', group: ANIMS },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`TopDownCharacter: "${entity.name}" needs Collision to bump into things: in the inspector, Add, then Collision.`)
      return {}
    }
    // Seen from above nothing falls: no steps or slopes, no snapping down.
    const character = game.physics.addCharacter(entity, { stepHeight: 0, maxSlope: Math.PI / 2, snapToGround: 0 })
    const motor = new TopDownMotor({ walkSpeed: params.walkSpeed, runSpeed: params.runSpeed, acceleration: params.acceleration, deceleration: params.deceleration, directions: params.directions === '4' ? 4 : 8 })
    const grid = new GridMotor(params.tileSize, params.walkSpeed)
    const choices = (): Partial<Record<Situation2D, string>> => ({ idle: params.playIdle, walk: params.playWalk, run: params.playRun, interact: params.playInteract, hurt: params.playHurt })
    const anim = new SpriteAnimator2D(entity, choices, params.directions === '8')
    const move = new THREE.Vector3()
    const here = new THREE.Vector3()
    const probe = new THREE.Vector3()
    const feet = new THREE.Vector3()
    const facing = { x: 0, y: -1 }
    let inputEnabled = true
    let running = false
    let acting = 0
    let hurtFor = 0
    let stride = 0
    let lastStepEvent = -10
    const sounds = () => params.footsteps && game.sound.automatic
    const step = () => {
      entity.getWorldPosition(feet)
      if (sounds()) game.sound.footstep(feet, { volume: (running ? 0.85 : 0.65) * params.stepVolume, by: entity })
    }
    entity.sprite?.rig?.on('footstep', () => {
      if (Math.hypot(character.velocity.x, character.velocity.y) < 0.4) return
      lastStepEvent = game.time.elapsed
      step()
    })

    /** Can a tile be walked into (nothing solid at its center)? */
    const free = (x: number, y: number) => {
      probe.set(x, y + colliderExtent(entity).bottom + colliderExtent(entity).height / 2, 0)
      return game.physics.overlapPoint(probe, { exclude: entity }).length === 0
    }

    /** The object in front of it within reach, if any. */
    const inFront = (): Entity | null => {
      const e = colliderExtent(entity)
      entity.getWorldPosition(here)
      probe.set(here.x, here.y + e.bottom + e.height / 2, 0)
      const hit = game.physics.raycast(probe, new THREE.Vector3(facing.x, facing.y, 0), e.halfWidth + params.reach, { exclude: entity, includeTriggers: true })
      return hit?.entity ?? null
    }

    const interact = () => {
      const target = inFront()
      acting = 0.35
      if (target) {
        for (const name of target.behaviors) {
          const api = target.get(name) as { interact?: (by: Entity) => void } | null
          if (api && typeof api.interact === 'function') api.interact(entity)
        }
      }
      game.events.emit('interact', { entity, target })
    }

    return {
      /** The velocity it moves with (m/s; x right, y up). */
      get velocity() {
        return character.velocity
      },
      /** The way it faces (x right, y up, length 1). */
      facing,
      /** Stops reading the player's input (dialogue, menus). */
      setInputEnabled(enabled: boolean) {
        inputEnabled = enabled
      },
      /** Plays its hurt animation and pushes it away from `from`. */
      hurt(options: { from?: Entity | THREE.Vector3 } = {}) {
        if (hurtFor > 0) return false
        hurtFor = 0.4
        entity.getWorldPosition(here)
        const from = options.from instanceof THREE.Vector3 ? options.from : options.from?.getWorldPosition(new THREE.Vector3())
        if (from) {
          const d = Math.hypot(here.x - from.x, here.y - from.y) || 1
          motor.velocity.x = ((here.x - from.x) / d) * 6
          motor.velocity.y = ((here.y - from.y) / d) * 6
        }
        if (sounds()) game.sound.play('hurt', { at: entity, volume: 0.8 })
        game.events.emit('player-hurt', { entity })
        return true
      },
      /** The object in front of it that "interact" would use. */
      inFront,

      start() {
        if (params.directions === 'grid') {
          // Stand in the middle of the tile it starts on.
          entity.getWorldPosition(here)
          const c = grid.snap(here.x, here.y)
          entity.position.x += c.x - here.x
          entity.position.y += c.y - here.y
        }
      },

      fixedUpdate(dt) {
        const input = game.input
        acting = Math.max(0, acting - dt)
        hurtFor = Math.max(0, hurtFor - dt)
        motor.settings.walkSpeed = params.walkSpeed
        motor.settings.runSpeed = params.runSpeed
        motor.settings.acceleration = params.acceleration
        motor.settings.deceleration = params.deceleration
        motor.settings.directions = params.directions === '4' ? 4 : 8
        const on = inputEnabled && hurtFor <= 0
        const x = on ? input.move.x : 0
        const y = on ? input.move.y : 0
        running = on && !!params.runAction && input.down(params.runAction)
        if (on && params.interactAction && input.pressed(params.interactAction)) interact()

        if (params.directions === 'grid') {
          grid.cell = params.tileSize
          grid.speed = running ? params.runSpeed : params.walkSpeed
          entity.getWorldPosition(here)
          const v = grid.step(here, x, y, dt, free)
          move.set(v.x, v.y, 0)
          facing.x = grid.facing.x
          facing.y = grid.facing.y
          character.move(move, dt)
          if (grid.target && Math.hypot(character.velocity.x - v.x, character.velocity.y - v.y) > 0.5) grid.blocked()
        } else {
          motor.step(x, y, running, dt)
          // Bumping into walls stops the push into them.
          move.set(motor.velocity.x, motor.velocity.y, 0)
          character.move(move, dt)
          if (Math.abs(character.velocity.x) < Math.abs(motor.velocity.x) * 0.5) motor.velocity.x = character.velocity.x
          if (Math.abs(character.velocity.y) < Math.abs(motor.velocity.y) * 0.5) motor.velocity.y = character.velocity.y
          facing.x = motor.facing.x
          facing.y = motor.facing.y
        }

        // A step every stride (or on the art's footstep events).
        const speed = Math.hypot(character.velocity.x, character.velocity.y)
        stride += speed * dt
        if (speed > 0.5 && stride > 0.45 + speed * 0.08) {
          stride = 0
          if (game.time.elapsed - lastStepEvent > 1.5) step()
        }
      },

      update() {
        if (!entity.sprite) return
        const speed = Math.hypot(character.velocity.x, character.velocity.y)
        const at = { x: facing.x, y: facing.y }
        if (hurtFor > 0) anim.show('hurt', { facing: at })
        else if (acting > 0 && anim.current()?.interact.how !== 'missing' && anim.current()?.interact.how !== 'fallback') anim.show('interact', { facing: at })
        else if (speed > 0.3) anim.show(running && speed > params.walkSpeed * 1.1 ? 'run' : 'walk', { facing: at, speed, drawnFor: running ? params.runSpeed : params.walkSpeed })
        else anim.show('idle', { facing: at })
      },
    }
  },
})

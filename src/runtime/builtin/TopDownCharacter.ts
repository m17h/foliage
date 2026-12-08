import * as THREE from 'three'
import {
  defineBehavior,
  CharacterActions,
  FIGHT_PARAMS,
  GridMotor,
  SpriteAnimator2D,
  TopDownMotor,
  colliderExtent,
  comboClips,
  gameplayUI,
  healthOf,
  usableInFront,
  usableOf,
  type Entity,
  type FightValues,
  type HurtEvent,
  type Situation2D,
} from 'engine'

/**
 * A character seen from above that the player walks around and fights with,
 * ready to play: "move" walks in 8 or 4 directions (or one tile at a time,
 * like a classic RPG), "sprint" runs, "primary" attacks (a combo with a
 * hit area that follows the facing, or shots), "dodge" rolls (it can't be
 * hurt at the start of it), "secondary" blocks if you like, "interact" uses
 * what is in front of it (a prompt shows what it would do). Walls and
 * anything solid stop it. With Health it takes hits: it flashes, is pushed
 * back and, at zero, plays its defeat.
 *
 * The art faces where it goes and animates by itself: sheets baked in 8 or 4
 * directions (`directions`, "walk@down-left"), layered characters, and art
 * drawn facing down, up and to the side (mirrored for the other side) found
 * by its names; art without directions just flips. Walking or running is
 * picked by which of the art's own speeds fits, so feet don't slide.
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
  description: 'Walks around seen from above in 8 or 4 directions or tile by tile, attacks, dodges and uses things. Animates its sprite by itself.',
  category: 'Characters',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  events: [
    { name: 'attack', label: 'Attacks' },
    { name: 'dodge', label: 'Dodges' },
    { name: 'interact', label: 'Uses something' },
  ],
  actions: [
    { name: 'freeze', label: 'Stop the player’s control' },
    { name: 'unfreeze', label: 'Give control back' },
  ],
  params: {
    walkSpeed: { type: 'number', default: 0, min: 0, max: 50, step: 0.1, unit: 'm/s', zero: 'Automatic', label: 'Walk speed', description: 'How fast it walks with the stick or keys pushed all the way. Automatic: it crosses the screen’s height in about 2.5 seconds.' },
    directions: { type: 'select', default: '8', options: [{ value: '8', label: '8 directions' }, { value: '4', label: '4 directions' }, { value: 'grid', label: 'Tile by tile' }], label: 'Moves in', description: 'Any direction, only straight lines, or one tile at a time like a classic RPG.' },
    ...FIGHT_PARAMS,
    runSpeed: { type: 'number', default: 0, min: 0, max: 60, step: 0.1, unit: 'm/s', zero: 'Automatic', label: 'Run speed', description: 'How fast it runs while sprint is held (Automatic: 1.6 × walking).', group: 'More' },
    acceleration: { type: 'number', default: 40, min: 1, max: 300, step: 1, unit: 'm/s²', label: 'Acceleration', description: 'How quickly it gets up to speed. Lower feels like ice.', group: 'More' },
    deceleration: { type: 'number', default: 50, min: 1, max: 300, step: 1, unit: 'm/s²', label: 'Stopping', description: 'How quickly it stops when you let go.', group: 'More' },
    tileSize: { type: 'number', default: 1, min: 0.1, max: 10, step: 0.05, unit: 'm', label: 'Tile size', description: 'Tile by tile: how far one step goes.', group: 'More', when: { directions: ['grid'] } },
    runAction: { type: 'action', kind: 'button', default: 'sprint', label: 'Run with', group: 'More' },
    interactAction: { type: 'action', kind: 'button', default: 'interact', label: 'Use with', group: 'More' },
    reach: { type: 'number', default: 0.8, min: 0.1, max: 5, step: 0.05, unit: 'm', label: 'Use reach', description: 'How far in front of it things can be used.', group: 'More' },
    prompts: { type: 'boolean', default: true, label: 'Shows prompts', description: 'Shows what "interact" would do ("E  Open") near things that can be used.', group: 'More' },
    footsteps: { type: 'boolean', default: true, label: 'Step sounds', description: 'Steps make sounds that match the ground in scenes whose sound is automatic.', group: 'More' },
    stepVolume: { type: 'number', default: 1, min: 0, max: 2, step: 0.05, label: 'Step volume', description: 'How loud the steps are.', group: 'More' },
    playIdle: { type: 'string', default: '', label: 'Standing', group: ANIMS },
    playWalk: { type: 'string', default: '', label: 'Walking', group: ANIMS },
    playRun: { type: 'string', default: '', label: 'Running', group: ANIMS },
    playAttack: { type: 'string', default: '', label: 'Attacking', group: ANIMS },
    playShoot: { type: 'string', default: '', label: 'Shooting', group: ANIMS },
    playBlock: { type: 'string', default: '', label: 'Blocking', group: ANIMS },
    playDash: { type: 'string', default: '', label: 'Dodging', group: ANIMS },
    playInteract: { type: 'string', default: '', label: 'Using things', group: ANIMS },
    playHurt: { type: 'string', default: '', label: 'Getting hurt', group: ANIMS },
    playDie: { type: 'string', default: '', label: 'Defeated', group: ANIMS },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`TopDownCharacter: "${entity.name}" needs Collision to bump into things: in the inspector, Add, then Collision.`)
      return {}
    }
    // Seen from above nothing falls: no steps or slopes, no snapping down.
    const character = game.physics.addCharacter(entity, { stepHeight: 0, maxSlope: Math.PI / 2, snapToGround: 0 })

    /** Walking speed: the card's, else from the view (crosses the screen's height in about 2.5 s). */
    const half = new THREE.Vector2()
    const walkSpeed = () => {
      if (params.walkSpeed > 0) return params.walkSpeed
      const camera = game.camera
      let h = 0
      if (camera instanceof THREE.OrthographicCamera) h = (camera.top - camera.bottom) / camera.zoom
      else if (camera instanceof THREE.PerspectiveCamera) h = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.abs(camera.position.z - entity.position.z)
      half.set(0, h)
      return THREE.MathUtils.clamp(h > 0 ? h / 2.5 : 4.5, 1.5, 14)
    }
    const runSpeed = () => (params.runSpeed > 0 ? params.runSpeed : walkSpeed() * 1.6)

    const motor = new TopDownMotor({ walkSpeed: walkSpeed(), runSpeed: runSpeed(), acceleration: params.acceleration, deceleration: params.deceleration, directions: params.directions === '4' ? 4 : 8 })
    const grid = new GridMotor(params.tileSize, walkSpeed())
    const choices = (): Partial<Record<Situation2D, string>> => ({
      idle: params.playIdle,
      walk: params.playWalk,
      run: params.playRun,
      attack: params.playAttack,
      shoot: params.playShoot,
      block: params.playBlock,
      dash: params.playDash,
      interact: params.playInteract,
      hurt: params.playHurt,
      die: params.playDie,
    })
    const anim = new SpriteAnimator2D(entity, choices, params.directions === '8')
    const move = new THREE.Vector3()
    const here = new THREE.Vector3()
    const probe = new THREE.Vector3()
    const feet = new THREE.Vector3()
    const aim = new THREE.Vector3()
    const push = new THREE.Vector3()
    const lunge = new THREE.Vector3()
    const facing = { x: 0, y: -1 }
    let inputEnabled = true
    let running = false
    let acting = 0
    let hurtFor = 0
    let stride = 0
    let lastStepEvent = -10
    let swings = 0
    let shownSwing = -1
    let dodges = 0
    let shownDodge = -1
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

    const bodyCenter = (out: THREE.Vector3) => {
      const e = colliderExtent(entity)
      entity.getWorldPosition(out)
      out.y += e.bottom + e.height / 2
      out.z = 0
      return e
    }
    const actions = new CharacterActions(
      {
        game,
        entity,
        plane: '2d',
        facing: (out) => out.set(facing.x, facing.y, 0).normalize(),
        body: (center) => {
          const e = bodyCenter(center)
          return { height: e.height, halfWidth: e.halfWidth }
        },
        speed: walkSpeed,
      },
      () => params as unknown as FightValues,
    )

    /** Can a tile be walked into (nothing solid at its center)? */
    const free = (x: number, y: number) => {
      probe.set(x, y + colliderExtent(entity).bottom + colliderExtent(entity).height / 2, 0)
      return game.physics.overlapPoint(probe, { exclude: entity }).length === 0
    }

    /** The object in front of it within reach, if any. */
    const inFront = (): Entity | null => {
      const e = bodyCenter(probe)
      return usableInFront(game, entity, probe, new THREE.Vector3(facing.x, facing.y, 0), e.halfWidth + params.reach)
    }

    /** Behaviors of an object that can be used, with their prompt ("Open", "Talk"). */
    const usable = (target: Entity | null) => usableOf(target, entity)

    const interact = () => {
      const target = inFront()
      acting = 0.35
      for (const u of usable(target)) u.api.interact(entity)
      game.events.emit('interact', { entity, target })
    }

    // Hits from Health: pushed back, a moment of hurt; defeat stops everything.
    let listening = false
    const listen = () => {
      const health = healthOf(entity)
      if (!health || listening) return
      listening = true
      health.on('hurt', (info: HurtEvent) => {
        hurtFor = 0.3
        actions.cancel()
        if (info.knockback > 0) {
          push.copy(info.push).multiplyScalar(7 * info.knockback)
          motor.velocity.x = push.x
          motor.velocity.y = push.y
        }
        game.events.emit('player-hurt', { entity })
      })
    }

    return {
      /** Moved by hand: it walks on from there (it keeps no start; physics follows by itself). */
      edited() {},
      /** The velocity it moves with (m/s; x right, y up). */
      get velocity() {
        return character.velocity
      },
      /** Its walking speed now (the card's, or the automatic one). */
      get walkSpeed() {
        return walkSpeed()
      },
      /** The way it faces (x right, y up, length 1). */
      facing,
      /** Its fighting: `state`, `attack()`, `shoot()`, `startDodge(dir)` (see engine_reference "gameplay"). */
      actions,
      /** Stops reading the player's input (dialogue, menus). */
      setInputEnabled(enabled: boolean) {
        inputEnabled = enabled
        if (!enabled) actions.cancel()
      },
      freeze() {
        inputEnabled = false
        actions.cancel()
      },
      unfreeze() {
        inputEnabled = true
      },
      /** Plays its hurt animation and pushes it away from `from` (characters without Health; with Health, use `damage()`). */
      hurt(options: { from?: Entity | THREE.Vector3 } = {}) {
        const health = healthOf(entity)
        if (health) return health.damage({ amount: 1, from: options.from ?? null, kind: 'touch' }) !== 'safe'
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
        listen()
        if (params.directions === 'grid') {
          // Stand in the middle of the tile it starts on.
          entity.getWorldPosition(here)
          const c = grid.snap(here.x, here.y)
          entity.position.x += c.x - here.x
          entity.position.y += c.y - here.y
        }
      },

      fixedUpdate(dt) {
        listen()
        const input = game.input
        const health = healthOf(entity)
        const defeated = !!health?.defeated
        acting = Math.max(0, acting - dt)
        hurtFor = Math.max(0, hurtFor - dt)
        const walk = walkSpeed()
        motor.settings.walkSpeed = walk
        motor.settings.runSpeed = runSpeed()
        motor.settings.acceleration = params.acceleration
        motor.settings.deceleration = params.deceleration
        motor.settings.directions = params.directions === '4' ? 4 : 8
        const on = inputEnabled && hurtFor <= 0 && !defeated && !gameplayUI(game).dialogOpen
        const x = on ? input.move.x : 0
        const y = on ? input.move.y : 0
        running = on && !!params.runAction && input.down(params.runAction)
        if (on && params.interactAction && input.pressed(params.interactAction)) interact()

        // Fighting: the stick aims the dodge.
        aim.set(x, y, 0)
        actions.step(dt, aim, on)
        for (const e of actions.events) {
          if (e.kind === 'swing') swings++
          if (e.kind === 'dodge') dodges++
        }

        if (params.directions === 'grid' && !actions.steering) {
          grid.cell = params.tileSize
          grid.speed = running ? runSpeed() : walk
          entity.getWorldPosition(here)
          const v = grid.step(here, actions.state ? 0 : x, actions.state ? 0 : y, dt, free)
          move.set(v.x, v.y, 0)
          facing.x = grid.facing.x
          facing.y = grid.facing.y
          character.move(move, dt)
          if (grid.target && Math.hypot(character.velocity.x - v.x, character.velocity.y - v.y) > 0.5) grid.blocked()
        } else {
          const scale = actions.moveScale
          motor.step(x * scale, y * scale, running, dt)
          actions.velocity(lunge)
          if (actions.steering) {
            // A dodge carries it along its direction; it faces that way.
            motor.velocity.x = lunge.x
            motor.velocity.y = lunge.y
            facing.x = actions.dodgeDirection.x
            facing.y = actions.dodgeDirection.y
          } else if (actions.state === 'attack' || actions.state === 'block') {
            // Swinging or blocking keeps the facing it started with (a little step into the swing).
            motor.velocity.x = motor.velocity.x * 0.5 + lunge.x
            motor.velocity.y = motor.velocity.y * 0.5 + lunge.y
          }
          // Bumping into walls stops the push into them.
          move.set(motor.velocity.x, motor.velocity.y, 0)
          character.move(move, dt)
          if (Math.abs(character.velocity.x) < Math.abs(motor.velocity.x) * 0.5) motor.velocity.x = character.velocity.x
          if (Math.abs(character.velocity.y) < Math.abs(motor.velocity.y) * 0.5) motor.velocity.y = character.velocity.y
          if (!actions.state) {
            facing.x = motor.facing.x
            facing.y = motor.facing.y
          }
        }

        // A step every stride (or on the art's footstep events).
        const speed = Math.hypot(character.velocity.x, character.velocity.y)
        stride += speed * dt
        if (speed > 0.5 && stride > 0.45 + speed * 0.08 && !actions.steering) {
          stride = 0
          if (game.time.elapsed - lastStepEvent > 1.5) step()
        }
      },

      update() {
        // What "interact" would do, as a prompt.
        if (params.prompts && inputEnabled && !healthOf(entity)?.defeated && params.interactAction && !gameplayUI(game).dialogOpen) {
          const text = usable(inFront()).find((u) => u.text)?.text
          if (text) {
            gameplayUI(game).prompt(text, params.interactAction)
            gameplayUI(game).tick()
          }
        }
        const sprite = entity.sprite
        if (!sprite || healthOf(entity)?.defeated) return
        const speed = Math.hypot(character.velocity.x, character.velocity.y)
        const at = { x: facing.x, y: facing.y }
        const plan = anim.current()
        const has = (s: Situation2D) => !!plan && plan[s].how !== 'missing' && plan[s].how !== 'fallback'
        const state = actions.state
        if (hurtFor > 0) anim.show('hurt', { facing: at })
        else if (state === 'dodge') {
          anim.show('dash', { facing: at, fit: actions.dodge.settings.time, restart: shownDodge !== dodges })
          shownDodge = dodges
        } else if (state === 'attack' && has('attack')) {
          // A combo plays "attack", "attack2", "attack3"... when the art has them.
          const clips = comboClips(sprite.animations, plan!.attack.animation, sprite.directions)
          const clip = clips[actions.combo.step % clips.length]
          anim.show('attack', { facing: at, fit: actions.combo.swingTime(), restart: shownSwing !== swings, clip: clips.length > 1 ? clip : undefined })
          shownSwing = swings
        } else if (state === 'shoot' && (has('shoot') || has('attack'))) anim.show('shoot', { facing: at })
        else if (state === 'block' && has('block')) anim.show('block', { facing: at })
        else if (acting > 0 && has('interact')) anim.show('interact', { facing: at })
        else if (speed > 0.3) {
          // Walk or run: whichever the art is drawn for nearest this speed (feet don't slide).
          const walkDrawn = sprite.speed > 0 ? sprite.speedOf(plan?.walk.animation || 'walk') / sprite.speed : 0
          const runDrawn = sprite.speed > 0 && has('run') ? sprite.speedOf(plan!.run.animation) / sprite.speed : 0
          let gait: 'walk' | 'run' = running && speed > walkSpeed() * 1.1 ? 'run' : 'walk'
          if (walkDrawn > 0 && runDrawn > 0) gait = Math.abs(Math.log(speed / walkDrawn)) <= Math.abs(Math.log(speed / runDrawn)) ? 'walk' : 'run'
          anim.show(gait, { facing: at, speed, drawnFor: gait === 'run' ? runSpeed() : walkSpeed() })
        } else anim.show('idle', { facing: at })
      },
    }
  },
})

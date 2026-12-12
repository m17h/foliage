import * as THREE from 'three'
import { defineBehavior, CharacterActions, FIGHT_PARAMS, PlatformerMotor, SpriteAnimator2D, checkpointOf, colliderExtent, comboClips, findPlayer, gameplayUI, healthOf, isEnemy, playerFell, sideProbe, usableInFront, usableOf, type Entity, type FightValues, type HurtEvent, type Situation2D } from 'engine'

/**
 * A side-view character the player runs and jumps with, ready to play:
 * "move" runs left and right, "jump" jumps (higher while held), with a
 * little grace after running off a ledge and before landing so jumps feel
 * fair. Optional: jumps in the air, wall slides and wall jumps, a dash.
 * It climbs objects with the Ladder behavior, drops through and lands on
 * One-way platforms (down + jump drops), rides Moving platforms, walks up
 * slopes, and comes back at the last checkpoint or the start after a fall.
 *
 * The sprite animates by itself from the names its animations already have
 * (idle, walk, run, jump, fall, land, climb, hurt...; "Which animation plays
 * when" overrides them); walks keep pace with the ground. Steps, jumps and
 * landings make sounds in scenes whose sound is automatic.
 *
 * Others call `entity.get(PlatformerCharacter)`: `hurt({ from })`,
 * `bounce(height)`, `respawn()`, `velocity`, `on('jump' | 'land' |
 * 'footstep' | 'hurt' | 'respawn', fn)`, `setInputEnabled(false)`.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
const ANIMS = 'Which animation plays when'
/** Highest step it walks up without jumping, m. */
const STEP_UP = 0.2

// Fighting on its card: the same as every engine character, off by default (its dash is its dodge).
const { dodge: _dodge, dodgeDistance: _dd, dodgeTime: _dt, dodgeSafe: _ds, dodgeAction: _da, ...FIGHT } = FIGHT_PARAMS

export default defineBehavior({
  name: 'PlatformerCharacter',
  description: 'Runs and jumps like a classic platformer; can attack and dash. Animates its sprite by itself.',
  category: 'Characters',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  events: [
    { name: 'jump', label: 'Jumps' },
    { name: 'land', label: 'Lands' },
    { name: 'attack', label: 'Attacks' },
    { name: 'respawn', label: 'Starts over' },
  ],
  actions: [
    { name: 'freeze', label: 'Stop the player’s control' },
    { name: 'unfreeze', label: 'Give control back' },
    { name: 'respawn', label: 'Start over' },
  ],
  params: {
    runSpeed: { type: 'number', default: 6.5, min: 0.5, max: 25, step: 0.1, unit: 'm/s', label: 'Run speed', description: 'Top running speed.' },
    jumpHeight: { type: 'number', default: 3, min: 0.2, max: 15, step: 0.1, unit: 'm', label: 'Jump height', description: 'How high a full jump goes (holding jump). A tap makes a short hop.' },
    airJumps: { type: 'number', default: 0, min: 0, max: 5, step: 1, label: 'Jumps in the air', description: '1 gives a double jump.' },
    ...FIGHT,
    attack: { ...FIGHT_PARAMS.attack, default: 'none' },
    dashSafe: { type: 'number', default: 0.2, min: 0, max: 2, step: 0.01, unit: 's', label: 'Safe while dashing', description: 'How long at the start of a dash it can’t be hurt.', group: 'More' },
    acceleration: { type: 'number', default: 70, min: 5, max: 300, step: 1, unit: 'm/s²', label: 'Acceleration', description: 'How quickly it reaches top speed. Lower feels slippery.', group: 'More' },
    deceleration: { type: 'number', default: 90, min: 5, max: 300, step: 1, unit: 'm/s²', label: 'Stopping', description: 'How quickly it stops when you let go.', group: 'More' },
    airControl: { type: 'number', default: 0.75, min: 0, max: 1, step: 0.05, unit: '×', label: 'Air control', description: 'How much you can steer in the air (1 = as on the ground).', group: 'More' },
    gravity: { type: 'number', default: 40, min: 5, max: 150, step: 1, unit: 'm/s²', label: 'Gravity', description: 'How strongly it is pulled down while rising.', group: 'More' },
    fallMultiplier: { type: 'number', default: 1.6, min: 1, max: 4, step: 0.05, unit: '×', label: 'Fall gravity', description: 'Extra gravity while falling, so jumps feel snappy instead of floaty.', group: 'More' },
    jumpCut: { type: 'number', default: 0.45, min: 0, max: 1, step: 0.05, unit: '×', label: 'Short hop', description: 'Upward speed kept when jump is let go early. Lower gives more control over jump height.', group: 'More' },
    coyoteTime: { type: 'number', default: 0.12, min: 0, max: 0.4, step: 0.01, unit: 's', label: 'Ledge grace', description: 'A jump still works this long after running off a ledge.', group: 'More' },
    jumpBuffer: { type: 'number', default: 0.12, min: 0, max: 0.4, step: 0.01, unit: 's', label: 'Early jump', description: 'A jump pressed this long before landing happens on landing.', group: 'More' },
    upJumps: { type: 'boolean', default: false, label: '↑ jumps too', description: 'The up keys of Move (W, ↑) jump as well as Jump (higher while held). On a ladder they still climb; in front of a closed door or a way in that is used, they go in.', group: 'More' },
    maxFallSpeed: { type: 'number', default: 20, min: 2, max: 80, step: 0.5, unit: 'm/s', label: 'Max fall speed', description: 'Falling never gets faster than this.', group: 'More' },
    wallJump: { type: 'boolean', default: false, label: 'Wall jumps', description: 'Slides down walls it pushes against and jumps off them.', group: 'More' },
    wallSlideSpeed: { type: 'number', default: 2.5, min: 0, max: 20, step: 0.1, unit: 'm/s', label: 'Wall slide speed', description: 'How fast it slides down a wall.', group: 'More' },
    dashSpeed: { type: 'number', default: 0, min: 0, max: 60, step: 0.5, unit: 'm/s', label: 'Dash speed', description: 'A quick burst forward with the dash button (0: no dash). Once per jump.', group: 'More' },
    dashAction: { type: 'action', kind: 'button', default: 'dodge', label: 'Dash with', group: 'More' },
    interactAction: { type: 'action', kind: 'button', default: 'interact', label: 'Use with', description: 'Opens doors and chests, talks, reads signs, pulls levers in front of it.', group: 'More' },
    climbSpeed: { type: 'number', default: 3.5, min: 0.2, max: 20, step: 0.1, unit: 'm/s', label: 'Climb speed', description: 'How fast it climbs objects with the Ladder behavior.', group: 'More' },
    respawnBelow: { type: 'number', default: -15, min: -1000, max: 100, step: 0.5, unit: 'm', label: 'Respawn below', description: 'Falling below this height returns the player to the last checkpoint or the start. The fall line stays below the start and any side-view tilemap.', group: 'More' },
    safeAfterHit: { type: 'number', default: 1, min: 0, max: 5, step: 0.1, unit: 's', label: 'Safe after a hit', description: 'How long it blinks and can’t be hurt again after getting hurt.', group: 'More' },
    hurtPush: { type: 'number', default: 1, min: 0, max: 6, step: 0.1, unit: 'm', label: 'Pushed back when hurt', description: 'How far a hit throws it back, away from what hit it (a stronger hit throws it further; 0: it only hops).', group: 'More' },
    solidEnemies: { type: 'boolean', default: false, label: 'Enemies are solid', description: 'On: it bumps into enemies and can stand on them. Off: it and enemies pass through each other (touching still hurts, landing on one still stomps it).', group: 'More' },
    ledgeAssist: { type: 'number', default: 0.3, min: 0, max: 1, step: 0.05, unit: 'm', label: 'Ledge help', description: 'A jump whose feet miss a ledge’s top by up to this much still lands on it, keeping its speed (0: off).', group: 'More' },
    cornerHelp: { type: 'number', default: 0.2, min: 0, max: 0.6, step: 0.05, unit: 'm', label: 'Head corner help', description: 'Jumping up into the corner of a ceiling by up to this much slides around it instead of bumping (0: off).', group: 'More' },
    bodyShape: { type: 'select', default: 'box', options: [{ value: 'box', label: 'Rounded box' }, { value: 'collider', label: 'Its collider' }], label: 'Body shape', description: 'Rounded box: stands square on ledges, so tile corners never hold it up mid-air or catch it mid-jump (the box fits its collider’s size). Its collider: the shape set in Collision as it is.', group: 'More' },
    footsteps: { type: 'boolean', default: true, label: 'Step sounds', description: 'Steps, jumps and landings make sounds that match the ground in scenes whose sound is automatic.', group: 'More' },
    stepVolume: { type: 'number', default: 1, min: 0, max: 2, step: 0.05, label: 'Step volume', description: 'How loud the steps, jumps and landings are.', group: 'More' },
    dust: { type: 'boolean', default: false, label: 'Dust puffs', description: 'A small puff when it jumps and lands hard.', group: 'More' },
    jumpDust: { type: 'effect', default: 'jump-dust', label: 'Jump dust', description: 'The puff when it jumps.', group: 'More', when: { dust: [true] } },
    landDust: { type: 'effect', default: 'land-dust', label: 'Landing dust', description: 'The puff when it lands hard.', group: 'More', when: { dust: [true] } },
    playIdle: { type: 'string', default: '', label: 'Standing', group: ANIMS },
    playWalk: { type: 'string', default: '', label: 'Walking', group: ANIMS },
    playRun: { type: 'string', default: '', label: 'Running', group: ANIMS },
    playJump: { type: 'string', default: '', label: 'Jumping up', group: ANIMS },
    playFall: { type: 'string', default: '', label: 'Falling', group: ANIMS },
    playLand: { type: 'string', default: '', label: 'Landing', group: ANIMS },
    playClimb: { type: 'string', default: '', label: 'Climbing', group: ANIMS },
    playWallSlide: { type: 'string', default: '', label: 'Sliding down a wall', group: ANIMS },
    playDash: { type: 'string', default: '', label: 'Dashing', group: ANIMS },
    playHurt: { type: 'string', default: '', label: 'Getting hurt', group: ANIMS },
    playAttack: { type: 'string', default: '', label: 'Attacking', group: ANIMS },
    playShoot: { type: 'string', default: '', label: 'Shooting', group: ANIMS },
    playBlock: { type: 'string', default: '', label: 'Blocking', group: ANIMS },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`PlatformerCharacter: "${entity.name}" needs Collision to stand on things: in the inspector, Add, then Collision.`)
      return {}
    }
    const characterOptions = () => ({ stepHeight: STEP_UP, maxSlope: THREE.MathUtils.degToRad(50), snapToGround: 0.2, shape: params.bodyShape === 'collider' ? ('collider' as const) : ('rounded-box' as const) })
    const character = game.physics.addCharacter(entity, characterOptions())
    let shapeSetting = params.bodyShape
    const settings = () => ({
      runSpeed: params.runSpeed,
      acceleration: params.acceleration,
      deceleration: params.deceleration,
      airControl: params.airControl,
      jumpHeight: params.jumpHeight,
      gravity: params.gravity,
      fallMultiplier: params.fallMultiplier,
      jumpCut: params.jumpCut,
      coyoteTime: params.coyoteTime,
      jumpBuffer: params.jumpBuffer,
      maxFallSpeed: params.maxFallSpeed,
      airJumps: Math.round(params.airJumps),
      wallJump: params.wallJump,
      wallSlideSpeed: params.wallSlideSpeed,
      wallJumpPush: Math.max(4, params.runSpeed * 1.1),
      dashSpeed: params.dashSpeed,
      dashTime: 0.18,
      climbSpeed: params.climbSpeed,
    })
    const motor = new PlatformerMotor(settings())
    const choices = (): Partial<Record<Situation2D, string>> => ({
      idle: params.playIdle,
      walk: params.playWalk,
      run: params.playRun,
      jump: params.playJump,
      fall: params.playFall,
      land: params.playLand,
      climb: params.playClimb,
      wallSlide: params.playWallSlide,
      dash: params.playDash,
      hurt: params.playHurt,
      attack: params.playAttack,
      shoot: params.playShoot,
      block: params.playBlock,
    })
    const anim = new SpriteAnimator2D(entity, choices)
    const start = entity.position.clone()
    const below = new THREE.Vector3()
    /**
     * The respawn height: the setting, but never above where it starts or the bottom of a
     * side-view tilemap (a level reaching lower than the setting would otherwise send it
     * back every step while it stands on the ground).
     */
    const respawnLine = (): number => {
      let line = Math.min(params.respawnBelow, start.y - 2)
      const map = game.tilemap
      if (map?.ready && map.kind === 'side' && map.height > 0) line = Math.min(line, map.cellToWorld(0, map.height - 1, below).y - 2.5)
      return line
    }
    const move = new THREE.Vector3()
    const achieved = { x: 0, y: 0 }
    const here = new THREE.Vector3()
    const probe = new THREE.Vector3()
    const feet = new THREE.Vector3()
    const listeners = new Map<string, Set<(info: unknown) => void>>()
    const emit = (name: string, info: unknown = {}) => {
      for (const fn of [...(listeners.get(name) ?? [])]) fn(info)
    }
    let inputEnabled = true
    const useFrom = new THREE.Vector3()
    const useDir = new THREE.Vector3()
    let hurtFor = 0
    let safeFor = 0
    let landFor = 0
    let dropFor = 0
    let ground: Entity | null = null
    const oneWay = new Set<Entity>()
    const groundAt = new THREE.Vector3()
    let wasOnGround = false
    let wall: -1 | 0 | 1 = 0
    let ladder = false
    // Sounds: a step every stride (or on the art's footstep events), a whoosh on jumping, a thud on landing.
    let stride = 0
    let airborne = 0
    let fall = 0
    let lastStepEvent = -10
    const sounds = () => params.footsteps && game.sound.automatic
    const step = (volume: number) => {
      entity.getWorldPosition(feet)
      if (sounds()) game.sound.footstep(feet, { volume: volume * params.stepVolume, by: entity })
      emit('footstep', { at: feet.clone() })
    }
    entity.sprite?.rig?.on('footstep', () => {
      if (!onGround || Math.abs(character.velocity.x) < 0.6) return
      lastStepEvent = game.time.elapsed
      step(0.75)
    })

    const isOneWay = (e: Entity) => e.behaviors.includes('OneWayPlatform')
    /** Standing: the physics contact, confirmed by something solid under the feet (a wall's corner beside it doesn't count). */
    let onGround = false
    /** Ignored by its rays: itself, and enemies while it passes through them. */
    let skip: Entity[] = [entity]
    const down = new THREE.Vector3(0, -1, 0)
    const side = new THREE.Vector3()
    const boxCenter = new THREE.Vector3()
    const boxSize = new THREE.Vector3()
    const passEnemies = () => !params.solidEnemies
    /** Something solid within ground-snapping reach under its feet: a ray at its middle and near each side. */
    const feetOnSolid = (): boolean => {
      const e = extent()
      entity.getWorldPosition(here)
      const inset = Math.max(0.005, e.halfWidth - 0.005)
      for (const dx of [0, -inset, inset]) {
        probe.set(here.x + dx, here.y + e.bottom + 0.06, 0)
        const hit = game.physics.raycast(probe, down, 0.36, { exclude: skip })
        if (hit && hit.normal.y > 0.3) return true
      }
      return false
    }
    /** Its body moved by (dx, dy) would touch nothing solid (a little smaller than it is, so resting contacts don't count). */
    const freeAt = (dx: number, dy: number): boolean => {
      const e = extent()
      entity.getWorldPosition(here)
      boxCenter.set(here.x + dx, here.y + e.bottom + e.height / 2 + dy, 0)
      boxSize.set(Math.max(0.02, e.halfWidth * 2 - 0.04), Math.max(0.02, e.height - 0.04), 0.5)
      return game.physics.overlapBox(boxCenter, boxSize, undefined, { exclude: skip }).every((o) => oneWay.has(o))
    }
    /** Which side (-1 left, 1 right) has something to stand on just past its edge, level with its feet; 0 for neither or both. */
    const cornerSide = (e: { halfWidth: number; bottom: number }): -1 | 0 | 1 => {
      entity.getWorldPosition(here)
      const feetY = here.y + e.bottom
      let side: -1 | 0 | 1 = 0
      for (const dir of [-1, 1] as const) {
        probe.set(here.x + dir * (e.halfWidth + 0.02), feetY + 0.06, 0)
        const hit = game.physics.raycast(probe, down, 0.14, { exclude: skip })
        if (!hit || hit.distance < 1e-3 || hit.normal.y < 0.3 || oneWay.has(hit.entity)) continue
        if (side !== 0) return 0
        side = dir
      }
      return side
    }
    /** A wall within `reach` past its side `dir` (knee and chest height). */
    const wallAt = (dir: number, reach: number): boolean => {
      const e = extent()
      entity.getWorldPosition(here)
      for (const h of [0.3, 0.7]) {
        probe.set(here.x, here.y + e.bottom + e.height * h, 0)
        const hit = game.physics.raycast(probe, side.set(dir, 0, 0), e.halfWidth + reach, { exclude: skip })
        if (hit && Math.abs(hit.normal.x) > 0.7 && !oneWay.has(hit.entity)) return true
      }
      return false
    }
    /** Thrown back by a hit: `hurtPush` meters (times the hit's strength) away from it, or the other way when a wall is right behind. */
    const knockBack = (away: number, strength: number) => {
      let dir = away
      if (dir !== 0 && wallAt(dir, 0.35)) dir = wallAt(-dir, 0.35) ? 0 : -dir
      const time = 0.2
      motor.knock(dir * motor.knockSpeed(params.hurtPush * strength, time), 7 * Math.min(1.2, strength), time)
    }
    /**
     * After the move, the forgiveness of classic platformers: a jump that
     * bumps a ledge's side with its feet just under the top is lifted onto
     * it with its speed kept; a head that clips a ceiling's corner slides
     * around it. Walking, a step up to STEP_UP high is climbed the same way
     * (a box's flat front can stall where a capsule's round bottom rolled up).
     * All small and checked: they never move it into anything.
     */
    const assist = (dt: number) => {
      if (motor.state === 'climb') return
      const e = extent()
      // Perched: physics holds it up on a corner its feet are not on (its box's rounded edge on a
      // tile's or platform's corner), so it neither falls nor moves on, however long a direction is
      // held. Pushing toward the corner, the ledge help below lifts it on; otherwise it slides off.
      const perched = !onGround && character.grounded && move.y < -0.5 && achieved.y > move.y * 0.5
      if (perched) {
        const side = cornerSide(e)
        if (side !== 0 && !(Math.abs(move.x) > 0.5 && Math.sign(move.x) === side)) {
          for (let shift = 0.02; shift <= 0.1 + 1e-6; shift += 0.02) {
            if (!freeAt(-side * shift, 0)) continue
            entity.position.x -= side * shift
            emit('corner-slide', { shift: -side * shift })
            return
          }
        }
      }
      // Ledge help (and steps on the ground).
      const reach = onGround ? STEP_UP : params.ledgeAssist
      if (reach > 0 && Math.abs(move.x) > 0.5 && Math.abs(achieved.x) < Math.abs(move.x) * 0.5) {
        const dir = Math.sign(move.x)
        entity.getWorldPosition(here)
        const feetY = here.y + e.bottom
        probe.set(here.x + dir * (e.halfWidth + 0.08), feetY + reach + 0.02, 0)
        const hit = game.physics.raycast(probe, down, reach + 0.08, { exclude: skip })
        const rise = hit ? hit.point.y - feetY : 0
        // A top level with its feet or a hair under them counts too: that is a corner (or a seam between
        // two colliders) holding it back, not a wall; it is lifted a little and moved on.
        if (hit && hit.distance > 1e-3 && hit.normal.y > 0.7 && rise > -0.05 && rise <= reach + 1e-3) {
          const lift = Math.max(0, rise) + 0.03
          const nudge = dir * (onGround ? Math.max(0.03, Math.abs(move.x) * dt) : 0.1)
          if (freeAt(nudge, lift)) {
            entity.position.x += nudge
            entity.position.y += lift
            // It kept going: animations, step sounds and the camera's look-ahead see the speed it moved on with.
            character.velocity.x = move.x
            achieved.x = move.x
            achieved.y = Math.max(0, achieved.y)
            if (motor.velocity.y < 0) motor.velocity.y = 0
            if (!onGround) emit('ledge-assist', { rise })
            return
          }
        }
      }
      if (onGround) return
      // Head corner help.
      if (params.cornerHelp > 0 && move.y > 0.5 && achieved.y < move.y * 0.5) {
        const up = (move.y - achieved.y) * dt
        const prefer = Math.abs(move.x) > 0.3 ? Math.sign(move.x) : motor.facing
        for (let shift = 0.04; shift <= params.cornerHelp + 1e-6; shift += 0.04) {
          for (const dir of [prefer, -prefer]) {
            if (!freeAt(dir * shift, up)) continue
            entity.position.x += dir * shift
            entity.position.y += up
            achieved.y = move.y
            emit('corner-assist', { shift: dir * shift })
            return
          }
        }
      }
    }
    /** Top of an object's collider (world y). */
    const topOf = (e: Entity) => {
      const x = colliderExtent(e)
      return e.getWorldPosition(probe).y + x.bottom + x.height
    }
    const extent = () => colliderExtent(entity)

    /** What it stands on (for riding platforms and dropping through one-way ones). */
    const findGround = (): Entity | null => {
      if (motor.velocity.y > 0.01) return null
      const e = extent()
      entity.getWorldPosition(here)
      for (const dx of [0, -e.halfWidth * 0.8, e.halfWidth * 0.8]) {
        probe.set(here.x + dx, here.y + e.bottom + 0.1, 0)
        const hit = game.physics.raycast(probe, down, 0.35, { exclude: skip })
        if (hit) return hit.entity
      }
      return null
    }
    const inLadder = (): boolean => {
      const e = extent()
      entity.getWorldPosition(here)
      probe.set(here.x, here.y + e.bottom + e.height * 0.45, 0)
      return game.physics.overlapPoint(probe, { exclude: entity, includeTriggers: true }).some((o) => o.behaviors.includes('Ladder'))
    }

    const bringBack = (at: THREE.Vector3) => {
      entity.position.copy(at)
      motor.reset()
      safeFor = Math.max(safeFor, 0.6)
      emit('respawn')
      game.events.emit('player-respawned', { entity })
    }

    // Fighting (attacks, shots, the block): the same parts as every engine character.
    const fightValues = (): FightValues => ({ ...(params as unknown as FightValues), dodge: false, dodgeDistance: 0, dodgeTime: 0.3, dodgeSafe: 0, dodgeAction: '' })
    const actions = new CharacterActions(
      {
        game,
        entity,
        plane: '2d',
        sideView: true,
        facing: (out) => out.set(motor.facing < 0 ? -1 : 1, 0, 0),
        body: (center) => {
          const e = extent()
          entity.getWorldPosition(center)
          center.y += e.bottom + e.height / 2
          center.z = 0
          return { height: e.height, halfWidth: e.halfWidth }
        },
        speed: () => params.runSpeed,
      },
      fightValues,
    )
    const lunge = new THREE.Vector3()
    let swings = 0
    let shownSwing = -1
    let listening = false
    const listen = () => {
      const health = healthOf(entity)
      if (!health || listening) return
      listening = true
      health.on('hurt', (info: HurtEvent) => {
        const away = info.push.x !== 0 ? Math.sign(info.push.x) : -motor.facing
        const k = info.knockback
        if (k > 0) knockBack(away, k)
        hurtFor = 0.35
        actions.cancel()
        emit('hurt', { from: info.from })
        game.events.emit('player-hurt', { entity })
      })
    }

    /** The way in in front (last frame) that ↑ uses instead of jumping ("↑ jumps too"). */
    let enterAhead: Entity | null = null
    /** Something ↑ goes into: a Teleport used by hand (an exit, a house door) or a closed Door that opens by hand. */
    const goesIn = (thing: Entity | null): boolean => {
      for (let t = thing; t; t = t.parent) {
        if (t.behaviors.includes('Teleport')) return !!(t.get('Teleport') as { prompt?: () => string | null } | null)?.prompt?.()
        if (t.behaviors.includes('Door')) {
          const door = t.get('Door') as { opened?: boolean; prompt?: () => string | null } | null
          return !!door && !door.opened && !!door.prompt?.()
        }
      }
      return false
    }

    /** A dust puff at the feet; `fall`: how fast it landed (m/s). */
    const puff = (when: 'jump' | 'land', fall = 0) => {
      const effect = when === 'jump' ? params.jumpDust : params.landDust
      if (!params.dust || !effect) return
      // Games made before the jump and land puffs keep the footstep puff at the sizes it had then.
      const old = effect === 'footstep-dust' || effect === 'builtin:footstep-dust'
      const size = when === 'jump' ? (old ? 0.6 : 1) : old ? Math.min(1.4, fall / 14) : Math.min(1.3, Math.max(0.7, fall / 14))
      entity.getWorldPosition(feet)
      game.effects.spawn(effect, feet, { size, light: false })
    }

    return {
      /** Moved by hand (the editor's paused game): it starts over from there, standing still. */
      edited(change) {
        if (!change.transform) return
        start.copy(entity.position)
        motor.reset()
      },
      /** The velocity it moves with (m/s; x right, y up). */
      get velocity() {
        return motor.velocity
      },
      /** Horizontal speed it is moving at (m/s, + is right); cameras look ahead with it. */
      speed: () => character.velocity.x,
      /** True while it and enemies pass through each other ("Enemies are solid" off). */
      get passesThroughEnemies() {
        return passEnemies()
      },
      /** 'ground', 'air', 'wall', 'climb' or 'dash'. */
      get state() {
        return motor.state
      },
      /** Stops reading the player's input (cutscenes, menus); it still falls and animates. */
      setInputEnabled(enabled: boolean) {
        inputEnabled = enabled
      },
      /** Knocks it back and makes it blink for a moment. Returns false while it is still safe from the last hit. */
      hurt(options: { from?: Entity | THREE.Vector3; push?: number } = {}): boolean {
        const health = healthOf(entity)
        if (health) return health.damage({ amount: 1, from: options.from ?? null, knockback: options.push ?? 1, kind: 'touch' }) !== 'safe'
        if (safeFor > 0) return false
        entity.getWorldPosition(here)
        const from = options.from instanceof THREE.Vector3 ? options.from : options.from?.getWorldPosition(new THREE.Vector3())
        const away = from ? (here.x >= from.x ? 1 : -1) : -motor.facing
        const push = options.push ?? 1
        if (push > 0) knockBack(away, push)
        hurtFor = 0.35
        safeFor = params.safeAfterHit
        if (sounds()) game.sound.play('hurt', { at: entity, volume: 0.8 * params.stepVolume })
        emit('hurt', { from: options.from ?? null })
        game.events.emit('player-hurt', { entity })
        return true
      },
      /** Throws it up (stomping an enemy, a spring): `height` in meters. */
      bounce(height = params.jumpHeight * 0.6) {
        motor.launch(motor.velocity.x, Math.sqrt(2 * params.gravity * Math.max(0, height)))
      },
      /** Puts it back where it started. */
      respawn() { bringBack(start) },
      /** Hears 'jump', 'land', 'footstep', 'hurt', 'respawn' (also 'air-jump', 'wall-jump', 'dash', 'climb', 'ledge-assist', 'corner-assist', 'corner-slide'). Returns a function that stops it. */
      on(event: string, fn: (info: unknown) => void) {
        let set = listeners.get(event)
        if (!set) listeners.set(event, (set = new Set()))
        set.add(fn)
        return () => set!.delete(fn)
      },

      /** Its fighting: `state`, `attack()`, `shoot()` (see engine_reference "gameplay"). */
      actions,
      freeze() {
        inputEnabled = false
        actions.cancel()
      },
      unfreeze() {
        inputEnabled = true
      },

      start() {
        listen()
        // Side view: the sprite flips instead of facing directions (top-down art keeps its side frames).
        if (entity.sprite && entity.sprite.direction) entity.sprite.direction = ''
      },

      fixedUpdate(dt) {
        const input = game.input
        motor.settings = settings()
        if (params.bodyShape !== shapeSetting) {
          shapeSetting = params.bodyShape
          game.physics.addCharacter(entity, characterOptions())
        }
        skip = passEnemies() ? [entity, ...game.findByBehavior('Patroller'), ...game.findByBehavior('Enemy')] : [entity]
        hurtFor = Math.max(0, hurtFor - dt)
        safeFor = Math.max(0, safeFor - dt)
        landFor = Math.max(0, landFor - dt)
        dropFor = Math.max(0, dropFor - dt)
        listen()
        const defeated = !!healthOf(entity)?.defeated
        const on = inputEnabled && hurtFor <= 0 && !defeated && !gameplayUI(game).dialogOpen
        actions.step(dt, lunge.set(0, 0, 0), on)
        for (const e of actions.events) if (e.kind === 'swing') swings++
        const x = on ? input.move.x * actions.moveScale : 0
        const y = on ? input.move.y : 0
        ladder = inLadder()
        let jumpPressed = on && input.pressed('jump')
        let jumpHeld = on && input.down('jump')
        // ↑ / W jump too ("↑ jumps too"): not on a ladder (they climb it), and in front of a door
        // or a way in they go in. Keys only: a stick pushed up and forward never jumps by itself.
        if (on && params.upJumps && !ladder && motor.state !== 'climb') {
          const ups = input.keysOf('move').up
          const upPressed = ups.some((k) => input.pressed(k))
          if (upPressed && enterAhead && !enterAhead.destroyed) {
            for (const u of usableOf(enterAhead, entity)) u.api.interact(entity)
            game.events.emit('interact', { entity, target: enterAhead })
            enterAhead = null
          } else if (upPressed) jumpPressed = true
          if (ups.some((k) => input.down(k))) jumpHeld = true
        }
        // Down + jump on a one-way platform drops through it.
        if (jumpPressed && y < -0.5 && ground && isOneWay(ground)) {
          dropFor = 0.25
          jumpPressed = false
        }
        if (params.wallJump && !onGround) wall = sideProbe(game, entity)
        else wall = 0
        motor.step(
          { x, y, jumpPressed, jumpHeld, dashPressed: on && params.dashSpeed > 0 && !!params.dashAction && input.pressed(params.dashAction) },
          { grounded: onGround, wall, ladder, achieved },
          dt,
        )
        for (const event of motor.events) {
          if (event === 'jump' || event === 'air-jump' || event === 'wall-jump') {
            if (sounds()) game.sound.play('jump', { at: entity, volume: 0.7 * params.stepVolume })
            puff('jump')
          }
          if (event === 'land') landFor = 0.12
          if (event === 'dash' && params.dashSafe > 0) healthOf(entity)?.makeSafe(params.dashSafe)
          emit(event)
        }

        // Riding: what it stands on moved since the last step (moving platforms).
        move.set(motor.velocity.x, motor.velocity.y, 0)
        const standing = findGround()
        if (standing && standing === ground && wasOnGround) {
          // Carried along directly: the character controller would treat the platform's own motion as an obstacle.
          standing.getWorldPosition(here)
          entity.position.x += here.x - groundAt.x
          entity.position.y += here.y - groundAt.y
        }
        ground = standing
        wasOnGround = !!standing
        if (standing) standing.getWorldPosition(groundAt)

        // One-way platforms: solid only from above, and not while dropping or climbing.
        // (Measured before the move: physics can't be asked anything while it moves the character.)
        const ext = extent()
        const feetY = entity.getWorldPosition(here).y + ext.bottom
        const ghost = dropFor > 0 || motor.state === 'climb' || motor.velocity.y > 0
        oneWay.clear()
        for (const e of game.findByBehavior('OneWayPlatform')) if (ghost || feetY < topOf(e) - 0.05) oneWay.add(e)
        const through = passEnemies()
        const passThrough = (e: Entity) => oneWay.has(e) || (through && isEnemy(e))
        const fallSpeed = -motor.velocity.y
        actions.velocity(lunge)
        move.x += lunge.x
        character.move(move, dt, { passThrough })
        achieved.x = character.velocity.x
        achieved.y = character.velocity.y
        onGround = character.grounded && feetOnSolid()
        assist(dt)
        motor.afterMove(achieved)

        // Sounds and puffs on landing; steps while running.
        entity.getWorldPosition(feet)
        if (!onGround) {
          airborne += dt
          fall = Math.max(fall, fallSpeed)
        } else {
          if (airborne > 0.25) {
            if (sounds()) {
              game.sound.play('land', { at: feet, volume: Math.min(1.2, 0.4 + fall / 16) * params.stepVolume })
              game.sound.footstep(feet, { volume: 0.8 * params.stepVolume, by: entity })
            }
            if (fall > 9) puff('land', fall)
          }
          airborne = 0
          fall = 0
          const speed = Math.abs(character.velocity.x)
          stride += speed * dt
          if (speed > 0.6 && stride > 0.5 + speed * 0.08) {
            stride = 0
            if (game.time.elapsed - lastStepEvent > 1.5) step(0.75)
          }
        }

        if (entity.position.y < respawnLine()) {
          // A fall costs a life with Game rules (its last: game over, shown once it is back).
          playerFell(game, entity)
          // Checkpoints may be drawn in front of the player. Keep its own collision plane.
          const checkpoint = findPlayer(game) === entity ? checkpointOf(game) : null
          bringBack(checkpoint && checkpoint.y > respawnLine() ? checkpoint.clone().setZ(start.z) : start)
        }
      },

      update() {
        enterAhead = null
        // Using things in front (doors, chests, signs, levers, people): a prompt, and the button.
        if (params.interactAction && inputEnabled && !healthOf(entity)?.defeated && !gameplayUI(game).dialogOpen) {
          const e = colliderExtent(entity)
          entity.getWorldPosition(useFrom)
          useFrom.y += e.bottom + e.height * 0.5
          const thing = usableInFront(game, entity, useFrom, useDir.set(motor.facing < 0 ? -1 : 1, 0, 0), e.halfWidth + 0.7)
          if (params.upJumps && goesIn(thing)) enterAhead = thing
          const uses = usableOf(thing, entity)
          const text = uses.find((u) => u.text)?.text
          if (text) {
            gameplayUI(game).prompt(text, params.interactAction)
            gameplayUI(game).tick()
          }
          if (game.input.pressed(params.interactAction)) {
            for (const u of uses) u.api.interact(entity)
            game.events.emit('interact', { entity, target: thing })
          }
        }
        const sprite = entity.sprite
        if (!sprite) return
        // Blink while safe from hits (Health blinks by itself).
        if (!healthOf(entity)) {
          const blink = safeFor > 0 && Math.floor(safeFor * 12) % 2 === 0
          if (sprite.opacity !== (blink ? 0.35 : 1)) sprite.opacity = blink ? 0.35 : 1
        } else if (healthOf(entity)!.defeated) return
        const plan = anim.current()
        const has = (s: Situation2D) => !!plan && plan[s].how !== 'missing' && plan[s].how !== 'fallback'
        const acting = actions.state
        const left = motor.facing < 0
        const speed = Math.abs(character.velocity.x)
        if (hurtFor > 0) anim.show('hurt', { left })
        else if (acting === 'attack' && has('attack')) {
          const clips = comboClips(sprite.animations, plan!.attack.animation, sprite.directions)
          anim.show('attack', { left, fit: actions.combo.swingTime(), restart: shownSwing !== swings, clip: clips.length > 1 ? clips[actions.combo.step % clips.length] : undefined })
          shownSwing = swings
        } else if (acting === 'shoot' && (has('shoot') || has('attack'))) anim.show('shoot', { left })
        else if (acting === 'block' && has('block')) anim.show('block', { left })
        else if (motor.state === 'climb') {
          anim.show('climb', { left: false, speed: Math.abs(motor.velocity.y) + Math.abs(motor.velocity.x) })
          if (Math.abs(motor.velocity.y) + Math.abs(motor.velocity.x) < 0.1) sprite.speed = 0
        } else if (motor.state === 'dash') anim.show('dash', { left })
        else if (motor.state === 'wall') anim.show('wallSlide', { left: wall < 0 })
        else if (motor.state !== 'ground') anim.show(motor.velocity.y > 0 ? 'jump' : 'fall', { left })
        else if (speed > 0.4) {
          const walking = Math.abs(game.input.move.x) < 0.6 && speed < params.runSpeed * 0.7
          anim.show(walking ? 'walk' : 'run', { left, speed, drawnFor: walking ? params.runSpeed * 0.55 : params.runSpeed })
        } else if (landFor > 0 && anim.current()?.land.how !== 'missing') anim.show('land', { left })
        else anim.show('idle', { left })
      },
    }
  },
})

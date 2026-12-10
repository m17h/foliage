import * as THREE from 'three'
import {
  defineBehavior,
  Brain,
  CharacterActions,
  Mover,
  NavAgent,
  SpriteAnimator2D,
  colliderExtent,
  damage,
  findPlayer,
  fire,
  gameplayUI,
  healthOf,
  passesThroughEnemies,
  type BrainSenses,
  type Entity,
  type FightValues,
  type HurtEvent,
  type Situation2D,
} from 'engine'

/**
 * An enemy (or any character the game runs) for 2D and 3D, ready to play:
 * it stands guard, patrols or wanders; notices the player it sees or hears;
 * chases, finding its way around walls; attacks close up (a swing that can
 * be dodged: it winds up first) or from range (keeping its distance); runs
 * away when weak if you like; and goes home when it loses the player or
 * strays too far. It moves with the same physics character as the player,
 * so walls, ledges and the map's solid tiles stop it, and touching it can
 * hurt. Hits flash it, push it back and make it turn on the attacker; it
 * comes with Health (enemies don't hurt each other).
 *
 * The art animates by itself: idle, walk, run (chasing), attack, shoot,
 * hurt, defeated, found by name. Models use the character animator.
 *
 * Others: `entity.get(Enemy).state` ('idle', 'alert', 'chase', 'attack',
 * 'flee', 'return'), `target`, `provoke()`. The game hears `noticed`,
 * `gave-up` and the Health events.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
const ANIMS = 'Which animation plays when'
const BRAIN = 'More: How it thinks'
const FIGHTING = 'More: Fighting'

export default defineBehavior({
  name: 'Enemy',
  description: 'Guards, patrols or wanders; chases the player it sees or hears and attacks close up or from range. 2D and 3D.',
  category: 'Enemies',
  needs: { body: { kind: 'kinematic' }, collider: {}, behaviors: ['Health'] },
  events: [
    { name: 'noticed', label: 'Notices the player' },
    { name: 'gave-up', label: 'Gives up the chase' },
    { name: 'attack', label: 'Attacks' },
  ],
  actions: [
    { name: 'provoke', label: 'Go after the player' },
    { name: 'calm', label: 'Calm down' },
  ],
  params: {
    does: { type: 'select', default: 'patrol', options: [{ value: 'guard', label: 'Stands guard' }, { value: 'patrol', label: 'Patrols' }, { value: 'wander', label: 'Wanders' }], label: 'Does', description: 'What it does until it notices the player.' },
    attack: { type: 'select', default: 'melee', options: [{ value: 'melee', label: 'Close up' }, { value: 'ranged', label: 'Shoots' }, { value: 'none', label: 'Doesn’t attack' }], label: 'Attacks' },
    speed: { type: 'number', default: 0, min: 0, max: 50, step: 0.1, unit: 'm/s', zero: 'Automatic', label: 'Chase speed', description: 'How fast it chases (it walks at half that). Automatic: a little slower than the player.' },
    touchDamage: { type: 'number', default: 1, min: 0, max: 10000, step: 0.5, label: 'Hurts on touch', description: 'Health it takes from the player on touch (0: touching is safe).' },
    sight: { type: 'number', default: 6, min: 0, max: 200, step: 0.5, unit: 'm', label: 'Sees within', description: 'It notices the player this close with nothing solid between (0: never by sight).', group: BRAIN },
    hearing: { type: 'number', default: 2.5, min: 0, max: 200, step: 0.5, unit: 'm', label: 'Hears within', description: 'It notices the player moving this close, even behind a wall.', group: BRAIN },
    giveUp: { type: 'number', default: 3, min: 0, max: 60, step: 0.5, unit: 's', label: 'Gives up after', description: 'Seconds it keeps chasing after losing the player.', group: BRAIN },
    leash: { type: 'number', default: 0, min: 0, max: 1000, step: 0.5, unit: 'm', zero: 'Never', label: 'Goes home past', description: 'It stops chasing this far from where it started.', group: BRAIN },
    fleeBelow: { type: 'number', default: 0, min: 0, max: 1, step: 0.05, zero: 'Never', label: 'Runs away below', description: 'Runs from the player when its health is below this part (0.3 = under a third).', group: BRAIN },
    reaction: { type: 'number', default: 0.35, min: 0, max: 3, step: 0.05, unit: 's', label: 'Reacts after', description: 'A moment between noticing and acting.', group: BRAIN },
    waitsAtStart: { type: 'number', default: 0, min: 0, max: 120, step: 0.5, unit: 's', zero: 'No', label: 'Waits for the player', description: 'When the game starts it notices nobody until the player moves or comes close, or this many seconds pass (a hit wakes it at once). 0: it may notice at once. New enemies (the kit, Add, set_up_character) get 4.', group: BRAIN },
    spacing: { type: 'number', default: 0, min: 0, max: 20, step: 0.1, unit: 'm', zero: 'Automatic', label: 'Keeps apart', description: 'How far it keeps from other enemies, so a group never bunches into one body. Automatic: about two body widths. A small value (0.1) lets them touch.', group: BRAIN },
    distance: { type: 'number', default: 3, min: 0, max: 1000, step: 0.5, unit: 'm', label: 'Patrol distance', description: 'How far it walks before turning (it turns at walls and ledges anyway).', group: BRAIN, when: { does: ['patrol'] } },
    axis: { type: 'select', default: 'x', options: [{ value: 'x', label: 'Left and right' }, { value: 'y', label: 'Up and down' }, { value: 'forward', label: 'The way it faces' }], label: 'Patrols', group: BRAIN, when: { does: ['patrol'] } },
    route: { type: 'entity', label: 'Walks between', description: 'A Path object it walks along, or an object whose children are the stops it patrols (empty: back and forth).', group: BRAIN, when: { does: ['patrol'] } },
    range: { type: 'number', default: 4, min: 0.5, max: 1000, step: 0.5, unit: 'm', label: 'Wander range', group: BRAIN, when: { does: ['wander'] } },
    target: { type: 'entity', label: 'Goes after', description: 'Who it chases (empty: the player character).', group: BRAIN, auto: { behaviors: ['TopDownCharacter', 'PlatformerCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter'], tag: 'player' } },
    damage: { type: 'number', default: 1, min: 0, max: 10000, step: 0.5, label: 'Attack damage', group: FIGHTING, when: { attack: ['melee', 'ranged'] } },
    attackRange: { type: 'number', default: 0, min: 0, max: 200, step: 0.1, unit: 'm', zero: 'Automatic', label: 'Attacks within', description: 'Automatic: close enough to swing, or its sight for shots.', group: FIGHTING, when: { attack: ['melee', 'ranged'] } },
    attackRest: { type: 'number', default: 1, min: 0, max: 30, step: 0.05, unit: 's', label: 'Rest between attacks', group: FIGHTING, when: { attack: ['melee', 'ranged'] } },
    windup: { type: 'number', default: 0.3, min: 0, max: 3, step: 0.05, unit: 's', label: 'Wind-up', description: 'How long it rears back before a swing lands: the player’s chance to dodge.', group: FIGHTING, when: { attack: ['melee'] } },
    shot: { type: 'object', default: '', label: 'Shoots', description: 'A reusable object it shoots (empty: a built-in bolt).', group: FIGHTING, when: { attack: ['ranged'] } },
    shotSpeed: { type: 'number', default: 8, min: 0.5, max: 200, step: 0.5, unit: 'm/s', label: 'Shot speed', group: FIGHTING, when: { attack: ['ranged'] } },
    flies: { type: 'boolean', default: false, label: 'Flies', description: 'Side view: moves through the air instead of walking (bats, ghosts, birds, drones, fish): no gravity, it chases straight at the player and bobs while it hovers. Top-down and 3D ignore it.', group: BRAIN },
    stomp: { type: 'boolean', default: true, label: 'Can be stomped', description: 'Side view: the player landing on its head hurts it (and bounces).', group: FIGHTING },
    boss: { type: 'boolean', default: false, label: 'Boss', description: 'Shows a health bar with its name while it fights (the HUD shows it).', group: FIGHTING },
    footsteps: { type: 'boolean', default: true, label: 'Step sounds', group: 'More' },
    playIdle: { type: 'string', default: '', label: 'Standing', group: ANIMS },
    playWalk: { type: 'string', default: '', label: 'Walking', group: ANIMS },
    playRun: { type: 'string', default: '', label: 'Chasing', group: ANIMS },
    playAttack: { type: 'string', default: '', label: 'Attacking', group: ANIMS },
    playShoot: { type: 'string', default: '', label: 'Shooting', group: ANIMS },
    playHurt: { type: 'string', default: '', label: 'Getting hurt', group: ANIMS },
    playDie: { type: 'string', default: '', label: 'Defeated', group: ANIMS },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`Enemy: "${entity.name}" needs Collision to bump into things: in the inspector, Add, then Collision.`)
      return {}
    }
    const flat = game.sceneMode === '2d'
    const side = flat && game.physics.gravity.lengthSq() > 1e-6
    /** Side view, through the air: moves like a top-down character (no gravity, up and down too); looks and fights as side view. */
    const air = side && params.flies
    /** Side view on its feet: gravity, ledges, walking. */
    const ground = side && !air
    const plane = flat ? (ground ? 'side' : '2d') : '3d'
    const extent = colliderExtent(entity)
    const height = flat ? extent.height : Math.max(0.5, extent.height)
    const mover = new Mover(game, entity, { plane, acceleration: flat ? 40 : 30, gravity: side ? 40 : 22 })
    // Side view: a platformer hero that passes through enemies passes through it too (touching still hurts).
    if (side) mover.passThrough = (o) => passesThroughEnemies(o)
    /** Side view: defeated, nothing bumps into it or stands on it while its defeat plays (solid again if it comes back). */
    let ghosted = false
    const ghost = (on: boolean) => {
      if (!side || !entity.collider || ghosted === on) return
      ghosted = on
      entity.collider.trigger = on
    }
    const nav = new NavAgent(game, entity, { plane, radius: Math.max(0.15, extent.halfWidth), height })
    const brain = new Brain()
    const home = entity.getWorldPosition(new THREE.Vector3())
    const here = new THREE.Vector3()
    const there = new THREE.Vector3()
    const goal = new THREE.Vector3()
    const wanted = new THREE.Vector3()
    const aim = new THREE.Vector3()
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let target: Entity | null = null
    let senses: BrainSenses = { hasTarget: false, distance: Infinity, sees: false, hears: false, health: 1, fromHome: 0, attackReady: true }
    let thinkIn = Math.random() * 0.12
    let intent = brain.think(0, senses)
    let attackRest = 0
    let stagger = 0
    let touchRest = 0
    let wanderWait = Math.random() * 2
    let patrolSign = 1
    let routeIndex = 0
    let stride = 0
    let noticedOnce = false
    /** The start's grace (`waitsAtStart`): over once the player moves or comes close, the time is up, or it is provoked. */
    let awake = params.waitsAtStart <= 0
    let waited = 0
    let targetStart: THREE.Vector3 | null = null
    const apart = new THREE.Vector3()
    const other = new THREE.Vector3()
    let health = healthOf(entity)
    const startFacing = new THREE.Vector3()
    const choices = (): Partial<Record<Situation2D, string>> => ({ idle: params.playIdle, walk: params.playWalk, run: params.playRun, attack: params.playAttack, shoot: params.playShoot, hurt: params.playHurt, die: params.playDie })
    const anim = new SpriteAnimator2D(entity, choices, true)
    let hurtFor = 0
    const bobPhase = Math.random() * Math.PI * 2
    let swings = 0
    let shownSwing = 0

    /** Its walking/chasing speeds: chasing a little slower than the player by default. */
    const chaseSpeed = () => {
      if (params.speed > 0) return params.speed
      const player = findPlayer(game)
      const theirs = (player?.get('TopDownCharacter') as { walkSpeed?: number } | null)?.walkSpeed
      if (theirs && theirs > 0) return theirs * 0.75
      return flat ? (side ? 3.2 : 2.8) : 3.6
    }

    const fight = (): FightValues => ({
      attack: params.attack,
      dodge: false,
      block: false,
      damage: params.damage,
      combo: 1,
      swingTime: Math.max(0.25, params.windup / 0.45 + 0.05),
      windup: 0.45,
      attackReach: 0,
      lunge: 2,
      knockback: 1,
      shot: params.shot,
      shotSpeed: params.shotSpeed,
      shotDamage: params.damage,
      shotRest: params.attackRest,
      dodgeDistance: 0,
      dodgeTime: 0.3,
      dodgeSafe: 0,
      attackAction: '',
      shootAction: '',
      blockAction: '',
      dodgeAction: '',
      attackSound: 'builtin:swing',
      hitSound: 'builtin:hit',
      hitEffect: 'hit-spark',
    })
    const actions = new CharacterActions(
      {
        game,
        entity,
        plane: flat ? '2d' : '3d',
        sideView: side,
        facing: (out) => out.copy(mover.facing),
        body: (center) => {
          const e = colliderExtent(entity)
          entity.getWorldPosition(center)
          center.y += flat ? e.bottom + e.height / 2 : height * 0.5
          return { height: e.height, halfWidth: e.halfWidth }
        },
        speed: chaseSpeed,
      },
      fight,
    )

    const reach = () => {
      if (params.attackRange > 0) return params.attackRange
      if (params.attack === 'ranged') return Math.max(3, params.sight * 0.9)
      return Math.max(0.7, extent.halfWidth * 2 + (flat ? extent.height * 0.7 : 0.9))
    }

    const findTarget = (): Entity | null => {
      const t = params.target ?? findPlayer(game)
      return t && !t.destroyed && !healthOf(t)?.defeated ? t : null
    }

    /** Line of sight from its eyes to the target. */
    const sees = (t: Entity, distance: number): boolean => {
      if (params.sight <= 0 || distance > params.sight) return false
      entity.getWorldPosition(from)
      t.getWorldPosition(there)
      if (flat) {
        from.y += extent.bottom + extent.height * 0.6
        from.z = 0
        there.y += colliderExtent(t).bottom + colliderExtent(t).height * 0.5
        there.z = 0
        // On its feet it looks along its floor; a flyer sees what is below and above it too.
        if (ground && Math.abs(there.y - from.y) > 3) return false
      } else {
        from.y += height * 0.85
        there.y += 1
        // Facing: it doesn't see straight behind itself until alerted.
        if (brain.state === 'idle') {
          dir.subVectors(there, from).setY(0).normalize()
          if (dir.dot(mover.facing) < -0.35) return false
        }
      }
      dir.subVectors(there, from)
      const d = dir.length()
      if (d < 1e-3) return true
      dir.divideScalar(d)
      const hit = game.physics.raycast(from, dir, d, { exclude: entity })
      if (!hit) return true
      for (let e: Entity | null = hit.entity; e; e = e.parent) if (e === t) return true
      return !!hit.entity.collider?.trigger
    }

    const route = (): THREE.Vector3[] => {
      const r = params.route
      if (!r) return []
      // A Path object: its points (about every 1.5 m along a smooth one), there and back along an open path.
      if (r.path) return r.path.waypoints(1.5, true)
      const stops = r.children.length ? r.children : [r]
      return stops.map((s) => s.getWorldPosition(new THREE.Vector3()))
    }

    /** Where its idle way of moving goes now (into `goal`); false: stand. */
    const idleGoal = (dt: number): boolean => {
      entity.getWorldPosition(here)
      if (params.does === 'guard') {
        if (here.distanceTo(home) > 0.4) {
          goal.copy(home)
          return true
        }
        if (startFacing.lengthSq() > 0) mover.face(startFacing)
        return false
      }
      if (params.does === 'patrol') {
        const stops = route()
        if (stops.length) {
          const stop = stops[routeIndex % stops.length]!
          const d = flat ? Math.hypot(stop.x - here.x, stop.y - here.y) : Math.hypot(stop.x - here.x, stop.z - here.z)
          if (d < 0.35) routeIndex++
          goal.copy(stops[routeIndex % stops.length]!)
          return true
        }
        // Back and forth along an axis from home; turning at walls and ledges.
        const axis = new THREE.Vector3()
        if (side || params.axis === 'x') axis.set(1, 0, 0)
        else if (params.axis === 'y') axis.set(0, flat ? 1 : 0, flat ? 0 : -1)
        else axis.copy(startFacing.lengthSq() ? startFacing : new THREE.Vector3(1, 0, 0))
        const along = here.clone().sub(home).dot(axis)
        const blocked = mover.wallAhead(0.12) || (ground && mover.grounded && mover.ledgeAhead())
        const movingWay = mover.facing.dot(axis) * patrolSign >= 0
        if ((params.distance > 0 && along * patrolSign > params.distance) || (blocked && movingWay)) patrolSign = -patrolSign
        goal.copy(here).addScaledVector(axis, patrolSign * 2)
        return true
      }
      // Wander: walk to random points near home, with pauses.
      if (nav.path === null && goal.distanceTo(here) < 0.3) wanderWait -= dt
      if (wanderWait > 0 && goal.distanceTo(here) < 0.3) return false
      if (wanderWait <= 0 || goal.lengthSq() === 0) {
        const a = Math.random() * Math.PI * 2
        const r = Math.sqrt(Math.random()) * params.range
        goal.copy(home)
        if (flat) goal.add(new THREE.Vector3(Math.cos(a) * r, ground ? 0 : Math.sin(a) * r * (air ? 0.4 : 1), 0))
        else goal.add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r))
        wanderWait = 1 + Math.random() * 2.5
      }
      return goal.distanceTo(here) > 0.3
    }

    const touchPlayer = () => {
      if (params.touchDamage <= 0 && !(side && params.stomp)) return
      const t = target
      if (!t || touchRest > 0 || health?.defeated) return
      entity.getWorldPosition(here)
      t.getWorldPosition(there)
      let touching = false
      let stomped = false
      if (flat) {
        const me = colliderExtent(entity)
        const them = colliderExtent(t)
        const overlapX = Math.abs(there.x - here.x) < me.halfWidth + them.halfWidth + 0.04
        const myTop = here.y + me.bottom + me.height
        const theirBottom = there.y + them.bottom
        const overlapY = theirBottom < myTop + 0.04 && there.y + them.bottom + them.height > here.y + me.bottom - 0.04
        touching = overlapX && overlapY
        const player = t.get('PlatformerCharacter') as { velocity?: { y: number }; bounce?: (h?: number) => void } | null
        // Where its feet were a step ago counts too: a fast fall can sink deep into an enemy it passes through.
        const falling = !!player?.velocity && player.velocity.y <= 0
        const wasAbove = falling && theirBottom - player!.velocity!.y * (1 / 60) > myTop - 0.05
        stomped = touching && side && params.stomp && falling && (theirBottom > myTop - me.height * 0.45 || wasAbove)
        if (stomped) {
          player?.bounce?.()
          if (health) damage(game, entity, { amount: 1, from: t, team: 'player', knockback: 0.3, kind: 'stomp', ignoreSafe: true })
          else entity.destroy()
          touchRest = 0.3
          return
        }
      } else touching = Math.hypot(there.x - here.x, there.z - here.z) < extent.halfWidth + 0.55 && Math.abs(there.y - here.y) < height
      if (touching && params.touchDamage > 0) {
        const outcome = damage(game, t, { amount: params.touchDamage, from: entity, kind: 'touch' })
        if (outcome !== 'ignored') touchRest = 0.8
      }
    }

    /**
     * Steers away from other enemies closer than `spacing` (into `wanted`), so two chasing the
     * same player stay two bodies. Side view: only along the ground, and only with ones at its height.
     */
    const keepApart = (run: number) => {
      if (health?.defeated) return
      const space = params.spacing > 0 ? params.spacing : Math.max(flat ? 0.6 : 1.1, extent.halfWidth * 4.4)
      entity.getWorldPosition(here)
      apart.set(0, 0, 0)
      for (const e of game.findByBehavior('Enemy')) {
        if (e === entity || e.destroyed || !e.enabled || healthOf(e)?.defeated) continue
        e.getWorldPosition(other)
        const dx = here.x - other.x
        const dy = flat && !ground ? here.y - other.y : 0
        const dz = flat ? 0 : here.z - other.z
        if (ground && Math.abs(here.y - other.y) > height) continue
        const d = Math.hypot(dx, dy, dz)
        if (d >= space) continue
        // Exactly on top of each other: part along a direction that differs per pair.
        if (d < 1e-4) apart.add(other.set(entity.id < e.id ? 1 : -1, 0, 0))
        else apart.add(other.set(dx, dy, dz).multiplyScalar((1 - d / space) / d))
      }
      if (apart.lengthSq() < 1e-8) return
      if (apart.length() > 1) apart.normalize()
      // Firm enough to hold against its own chase near the player.
      wanted.addScaledVector(apart, run * 1.6)
    }

    const listen = () => {
      health = healthOf(entity)
      health?.on('hurt', (info: HurtEvent) => {
        awake = true
        brain.provoke()
        actions.cancel()
        stagger = 0.28
        hurtFor = 0.3
        if (info.knockback > 0) mover.push(info.push, (flat ? 6 : 5) * info.knockback)
        if (!flat) entity.model?.animator.hit({ heavy: false })
      })
      health?.on('defeated', () => actions.cancel())
    }

    return {
      /** What it is doing: 'idle', 'alert', 'chase', 'attack', 'flee' or 'return'. */
      get state() {
        return brain.state
      },
      /** Who it goes after (null when nobody). */
      get target() {
        return target
      },
      /** The velocity it moves with (m/s). */
      get velocity() {
        return mover.velocity
      },
      /** Goes after the player at once. */
      provoke() {
        awake = true
        brain.provoke()
      },
      /** Forgets the player and goes home. */
      calm() {
        brain.reset()
      },
      /** Moved or turned by hand (the editor's paused game): where it was put is its home, facing as it faces now. */
      edited(change) {
        if (!change.transform) return
        entity.getWorldPosition(home)
        mover.rehome()
        startFacing.copy(mover.facing)
      },

      start() {
        entity.getWorldPosition(home)
        startFacing.copy(mover.facing)
        listen()
        if (params.does === 'patrol' && !side && params.axis === 'y') mover.face(new THREE.Vector3(0, flat ? 1 : 0, flat ? 0 : -1))
      },

      fixedUpdate(dt: number) {
        if (!health) listen()
        ghost(!!health?.defeated)
        if (health?.defeated) {
          wanted.set(0, 0, 0)
          mover.move(wanted, dt, true)
          return
        }
        attackRest = Math.max(0, attackRest - dt)
        stagger = Math.max(0, stagger - dt)
        touchRest = Math.max(0, touchRest - dt)
        hurtFor = Math.max(0, hurtFor - dt)
        if (!awake) waited += dt
        target = findTarget()

        // Think ten times a second (spread over the enemies), act every step.
        thinkIn -= dt
        // Not in the first frame: physics only sees the level's walls once it has stepped.
        if (thinkIn <= 0 && game.time.frame > 1) {
          const step = 0.1 - thinkIn
          thinkIn = 0.1
          entity.getWorldPosition(here)
          let distance = Infinity
          let seen = false
          let heard = false
          if (target) {
            target.getWorldPosition(there)
            distance = flat ? Math.hypot(there.x - here.x, there.y - here.y) : Math.hypot(there.x - here.x, there.z - here.z)
            seen = sees(target, distance)
            const moving = (target.get('TopDownCharacter') ?? target.get('PlatformerCharacter') ?? target.get('ThirdPersonCharacter')) as { velocity?: THREE.Vector3 } | null
            const speed = moving?.velocity ? Math.hypot(moving.velocity.x, flat ? moving.velocity.y : moving.velocity.z) : 1
            heard = params.hearing > 0 && distance <= params.hearing && speed > 0.8
            if (!awake) {
              // At the start: nobody is noticed until the player has moved or come close (or the wait is over).
              if (!targetStart) targetStart = there.clone()
              const moved = flat ? Math.hypot(there.x - targetStart.x, there.y - targetStart.y) : Math.hypot(there.x - targetStart.x, there.z - targetStart.z)
              if (moved > 0.5 || distance <= Math.max(params.hearing, reach()) || waited >= params.waitsAtStart) awake = true
              else seen = heard = false
            }
          }
          brain.settings = {
            idle: params.does,
            sight: params.sight,
            hearing: params.hearing,
            giveUp: params.giveUp,
            attack: params.attack,
            attackRange: reach(),
            keepAway: Math.max(2, reach() * 0.7),
            fleeBelow: params.fleeBelow,
            leash: params.leash,
            reaction: params.reaction,
            chases: true,
          }
          senses = { hasTarget: !!target, distance, sees: seen, hears: heard, health: health?.fraction ?? 1, fromHome: flat ? Math.hypot(here.x - home.x, here.y - home.y) : Math.hypot(here.x - home.x, here.z - home.z), attackReady: attackRest <= 0 && !actions.state }
          const before = brain.state
          intent = brain.think(step, senses)
          if ((before === 'idle' || before === 'return') && (intent.state === 'alert' || intent.state === 'chase')) {
            if (!noticedOnce || before === 'idle') fire(game, entity, 'noticed', { target })
            noticedOnce = true
          }
          if ((before === 'chase' || before === 'attack') && intent.state === 'return') fire(game, entity, 'gave-up', { target })
        }

        // Movement from the intent.
        const run = chaseSpeed()
        const walk = run * 0.5
        wanted.set(0, 0, 0)
        nav.ignore = target
        // 3D navmesh: the crowd keeps them apart as they walk too ("Keeps apart").
        nav.options.spacing = params.spacing > 0 ? params.spacing : Math.max(flat ? 0.6 : 1.1, extent.halfWidth * 4.4)
        if (stagger <= 0 && !actions.steering) {
          if (intent.move === 'idle') {
            if (idleGoal(dt)) nav.toward(goal, walk, dt, wanted, 0.2)
          } else if (intent.move === 'home') nav.toward(home, walk, dt, wanted, 0.3)
          else if (intent.move === 'toTarget' && target) {
            target.getWorldPosition(goal)
            nav.toward(goal, run, dt, wanted, Math.max(0.1, reach() * 0.7))
          } else if (intent.move === 'awayFromTarget' && target) nav.away(target.getWorldPosition(goal), run * 1.1, wanted)
          else if (intent.move === 'keepDistance' && target) nav.away(target.getWorldPosition(goal), walk, wanted)
          // Apart from other enemies (side view: only while going after someone; patrols just pass).
          if (!side || brain.state === 'chase' || brain.state === 'attack') keepApart(run)
          if (ground && params.does !== 'guard' && mover.grounded && Math.abs(wanted.x) > 0.01) {
            // Side view: never walk off a ledge.
            mover.face(wanted)
            if (mover.ledgeAhead()) wanted.x = 0
          }
        }
        if (intent.faceTarget && target) {
          target.getWorldPosition(there)
          entity.getWorldPosition(here)
          mover.face(dir.subVectors(there, here))
        }
        // Flying: a slow bob while it hovers or patrols (not while it dives at someone).
        if (air && brain.state !== 'chase' && brain.state !== 'attack') wanted.y += Math.sin(game.time.elapsed * 2.6 + bobPhase) * 0.6
        const scale = actions.moveScale
        wanted.multiplyScalar(scale)
        actions.velocity(aim)
        if (aim.lengthSq() > 0) wanted.add(aim)

        // Attacks.
        if (intent.attack && attackRest <= 0 && !actions.state && target) {
          attackRest = params.attackRest + (params.attack === 'melee' ? fight().swingTime : 0)
          if (params.attack === 'melee') actions.attack()
          else if (params.attack === 'ranged') {
            target.getWorldPosition(there)
            entity.getWorldPosition(here)
            if (flat) {
              there.y += colliderExtent(target).height * 0.5
              here.y += extent.bottom + extent.height * 0.5
            }
            const way = there.sub(here)
            if (flat) way.z = 0
            else way.y = 0
            actions.shoot(way)
          }
          if (!flat) entity.model?.animator.do('attack')
        }
        actions.step(dt, aim.set(0, 0, 0), false)
        if (actions.events.some((e) => e.kind === 'swing')) swings++
        mover.move(wanted, dt, intent.faceTarget || !!actions.state)
        touchPlayer()

        // Steps now and then.
        const moved = mover.speed
        stride += moved * dt
        if (params.footsteps && moved > 0.4 && stride > 0.5 + moved * 0.08) {
          stride = 0
          if (game.sound.automatic) game.sound.footstep(entity.getWorldPosition(here), { volume: 0.5, by: entity })
        }
        if (params.boss && (brain.state === 'chase' || brain.state === 'attack') && health) gameplayUI(game).bossBar(entity.name, health.fraction)
      },

      update() {
        if (!flat) {
          const a = entity.model?.animator
          if (a) {
            const v = mover.character.velocity
            a.move(here.set(v.x, 0, v.z))
            a.grounded = mover.grounded
            a.verticalSpeed = mover.velocity.y
          }
          return
        }
        if (!entity.sprite || health?.defeated) return
        const speed = mover.speed
        const facing = side ? undefined : { x: mover.facing.x, y: mover.facing.y }
        const left = mover.facing.x < 0
        const state = actions.state
        if (hurtFor > 0) anim.show('hurt', { left, facing })
        else if (state === 'attack') {
          anim.show('attack', { left, facing, fit: actions.combo.swingTime(), restart: shownSwing !== swings })
          shownSwing = swings
        }
        else if (state === 'shoot') anim.show('shoot', { left, facing })
        else if (speed > 0.25) {
          const chasing = brain.state === 'chase' || brain.state === 'flee'
          anim.show(chasing ? 'run' : 'walk', { left, facing, speed, drawnFor: chasing ? chaseSpeed() : chaseSpeed() * 0.5 })
        } else anim.show('idle', { left, facing })
      },
    }
  },
})

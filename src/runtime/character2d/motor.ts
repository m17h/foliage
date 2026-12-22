/**
 * Movement of the engine's 2D characters as plain math, separate from
 * physics so it can be tested and tuned: what the player presses and what
 * the character touches go in, a velocity (m/s) and events come out. The
 * behaviors (builtin/PlatformerCharacter, builtin/TopDownCharacter) move the
 * physics character by that velocity and tell the motor what happened.
 *
 * The platformer's core (run, jump, coyote time, jump buffering, short hops,
 * fall gravity) is the same math as Lantern platformer's original controller, so
 * a game tuned on it moves exactly the same; double jumps, wall slides and
 * jumps, dashes and ladders are added on top and are off until switched on.
 */

export interface PlatformerSettings {
  /** Top running speed, m/s. */
  runSpeed: number
  /** Speeding up and slowing down, m/s². */
  acceleration: number
  deceleration: number
  /** 0..1: control in the air. */
  airControl: number
  /** Height of a full jump, m. */
  jumpHeight: number
  /** Gravity while rising, m/s². */
  gravity: number
  /** Gravity multiplier while falling. */
  fallMultiplier: number
  /** Upward speed kept when jump is let go early (short hop). */
  jumpCut: number
  /** Seconds after leaving a ledge that a jump still works. */
  coyoteTime: number
  /** Seconds before landing that a jump press still counts. */
  jumpBuffer: number
  maxFallSpeed: number
  /** Extra jumps in the air (1 = double jump). */
  airJumps: number
  /** Slides down walls and jumps off them. */
  wallJump: boolean
  /** Slowest fall while sliding down a wall, m/s. */
  wallSlideSpeed: number
  /** Sideways speed of a wall jump, m/s. */
  wallJumpPush: number
  /** Dash speed (m/s, 0 = no dash) and length (s). */
  dashSpeed: number
  dashTime: number
  /** Climbing speed on ladders, m/s. */
  climbSpeed: number
}

export const PLATFORMER_DEFAULTS: PlatformerSettings = {
  runSpeed: 6.5,
  acceleration: 70,
  deceleration: 90,
  airControl: 0.75,
  jumpHeight: 3,
  gravity: 40,
  fallMultiplier: 1.6,
  jumpCut: 0.45,
  coyoteTime: 0.12,
  jumpBuffer: 0.12,
  maxFallSpeed: 20,
  airJumps: 0,
  wallJump: false,
  wallSlideSpeed: 2.5,
  wallJumpPush: 7,
  dashSpeed: 0,
  dashTime: 0.18,
  climbSpeed: 3.5,
}

export interface PlatformerInput {
  /** -1..1, right positive. */
  x: number
  /** -1..1, up positive (ladders). */
  y: number
  jumpPressed: boolean
  jumpHeld: boolean
  dashPressed: boolean
}

export interface PlatformerContact {
  /**
   * Standing on ground after the last move: the physics contact, confirmed
   * by something solid straight under the feet. The motor only believes it
   * while not moving up (a corner beside it while rising is not ground).
   */
  grounded: boolean
  /** A wall touching the left (-1) or right (1) side, 0 for none. */
  wall: -1 | 0 | 1
  /** Inside a ladder. */
  ladder: boolean
  /** The velocity the last move achieved (after collisions). */
  achieved: { x: number; y: number }
}

export type PlatformerState = 'ground' | 'air' | 'wall' | 'climb' | 'dash'
export type PlatformerEvent = 'jump' | 'air-jump' | 'wall-jump' | 'dash' | 'land' | 'climb'

/** How long after a wall jump the stick can't pull back toward the wall (keeps wall jumps clean). */
const WALL_JUMP_LOCK = 0.16

export class PlatformerMotor {
  readonly velocity = { x: 0, y: 0 }
  state: PlatformerState = 'air'
  /** 1 faces right, -1 left. */
  facing: 1 | -1 = 1
  /** What happened during the last step. */
  readonly events: PlatformerEvent[] = []
  private sinceGrounded = Infinity
  private sinceJumpPressed = Infinity
  private sinceWall = Infinity
  private lastWall: -1 | 0 | 1 = 0
  private jumping = false
  private airJumpsLeft = 0
  private dashLeft = 0
  private dashReady = true
  private wallLock = 0
  private climbing = false
  private wasGrounded = false
  /** Seconds left of a knockback: the horizontal push is not braked by the run. */
  private knockLeft = 0

  constructor(public settings: PlatformerSettings) {
    this.airJumpsLeft = settings.airJumps
  }

  /** Starts over (respawns): standing still, nothing pending. */
  reset(): void {
    this.velocity.x = 0
    this.velocity.y = 0
    this.sinceGrounded = Infinity
    this.sinceJumpPressed = Infinity
    this.jumping = false
    this.dashLeft = 0
    this.climbing = false
    this.knockLeft = 0
    this.airJumpsLeft = this.settings.airJumps
    this.state = 'air'
  }

  /** True while rising from a jump that holding jump still makes higher. */
  get rising(): boolean {
    return this.jumping
  }

  /** Throws the character (knockback, springs): the velocity is set, a jump in progress ends. */
  launch(x: number, y: number): void {
    this.velocity.x = x
    this.velocity.y = y
    this.jumping = false
    this.climbing = false
    this.dashLeft = 0
    this.knockLeft = 0
    this.sinceGrounded = Infinity
  }

  /**
   * A knockback: thrown like `launch`, and for `time` seconds the run
   * neither brakes nor steers the sideways push (walls still stop it), so
   * the hit reads as a shove instead of a twitch.
   */
  knock(x: number, y: number, time: number): void {
    this.launch(x, y)
    this.knockLeft = Math.max(0, time)
  }

  /** True during a knockback's unbraked push. */
  get knocked(): boolean {
    return this.knockLeft > 0
  }

  /**
   * Horizontal speed for a knockback that travels about `distance` meters:
   * `time` seconds unbraked, then the usual braking (in the air).
   */
  knockSpeed(distance: number, time: number): number {
    const brake = Math.max(1, this.settings.deceleration * Math.max(0.05, this.settings.airControl))
    if (!(distance > 0)) return 0
    // distance = v * time + v² / (2 * brake)
    return brake * (-time + Math.sqrt(time * time + (2 * distance) / brake))
  }

  /** One fixed step: reads input and contacts (from the previous move), sets `velocity` for the next move. */
  step(input: PlatformerInput, contact: PlatformerContact, dt: number): void {
    const s = this.settings
    const v = this.velocity
    this.events.length = 0
    // Rising past a corner is not standing on it (no false landings, no refunded air jumps, no climbing walls).
    const grounded = contact.grounded && v.y <= 0.01
    this.sinceGrounded = grounded ? 0 : this.sinceGrounded + dt
    this.sinceJumpPressed = input.jumpPressed ? 0 : this.sinceJumpPressed + dt
    if (grounded) {
      if (!this.wasGrounded && !this.climbing) this.events.push('land')
      this.airJumpsLeft = s.airJumps
      this.dashReady = true
    }
    this.wasGrounded = grounded
    if (Math.abs(input.x) > 0.1) this.facing = input.x < 0 ? -1 : 1
    this.wallLock = Math.max(0, this.wallLock - dt)

    // Ladders: up or down on one starts climbing; jumping or walking off one ends it.
    if (contact.ladder && !this.climbing && Math.abs(input.y) > 0.5 && !(grounded && input.y < 0)) {
      this.climbing = true
      this.jumping = false
      this.dashLeft = 0
      this.events.push('climb')
    }
    if (this.climbing && (!contact.ladder || (grounded && input.y < -0.5))) this.climbing = false
    if (this.climbing) {
      v.x = input.x * s.climbSpeed * 0.6
      v.y = input.y * s.climbSpeed
      this.state = 'climb'
      if (input.jumpPressed) {
        this.climbing = false
        this.jump(1)
        this.events.push('jump')
      }
      this.airJumpsLeft = s.airJumps
      this.dashReady = true
      return
    }

    // Dash: a short burst the way it faces, gravity paused.
    if (this.dashLeft > 0) {
      this.dashLeft -= dt
      v.x = this.facing * s.dashSpeed
      v.y = 0
      this.state = 'dash'
      if (this.dashLeft <= 0) v.x = this.facing * Math.min(s.dashSpeed, s.runSpeed)
      return
    }
    if (input.dashPressed && s.dashSpeed > 0 && this.dashReady) {
      this.dashReady = grounded // one dash per jump; on the ground they come back right away
      this.dashLeft = s.dashTime
      this.jumping = false
      v.x = this.facing * s.dashSpeed
      v.y = 0
      this.state = 'dash'
      this.events.push('dash')
      return
    }

    // A knockback's push runs its course before the run takes over again.
    if (this.knockLeft > 0) this.knockLeft = Math.max(0, this.knockLeft - dt)
    const knocked = this.knockLeft > 0

    // Run: accelerate toward the wanted speed (less control in the air).
    let wantedX = input.x * s.runSpeed
    if (this.wallLock > 0 && Math.sign(wantedX) === this.lastWall) wantedX = 0
    const control = grounded ? 1 : s.airControl
    const rate = (Math.abs(wantedX) > 0.01 ? s.acceleration : s.deceleration) * control
    // Walls stop horizontal speed in the air: the speed the last move was made with, when the wall held it back.
    // (Judged before this step's acceleration, so speed builds again the moment the way is clear, e.g. rising past a wall's top.)
    if (Math.abs(contact.achieved.x) < Math.abs(v.x) * 0.5 && Math.abs(v.x) > 0.5 && this.sinceGrounded > 0) v.x = contact.achieved.x
    const change = wantedX - v.x
    if (!knocked) v.x += clamp(change, -rate * dt, rate * dt)

    // Walls: touching one in the air while pushing into it (or just after) allows a wall jump.
    const onWall = s.wallJump && !grounded && contact.wall !== 0 && input.x * contact.wall > 0.1
    if (onWall) {
      this.sinceWall = 0
      this.lastWall = contact.wall
    } else this.sinceWall += dt

    // Jump: a buffered press on the ground or just after leaving it; else off a wall; else in the air.
    const buffered = this.sinceJumpPressed <= s.jumpBuffer
    if (buffered && this.sinceGrounded <= s.coyoteTime && !this.jumping) {
      this.jump(1)
      this.events.push('jump')
    } else if (buffered && s.wallJump && this.sinceWall <= s.coyoteTime && !grounded) {
      this.jump(1)
      v.x = -this.lastWall * s.wallJumpPush
      this.facing = this.lastWall === 1 ? -1 : 1
      this.wallLock = WALL_JUMP_LOCK
      this.sinceWall = Infinity
      this.events.push('wall-jump')
    } else if (input.jumpPressed && !grounded && this.airJumpsLeft > 0 && this.sinceGrounded > s.coyoteTime) {
      this.airJumpsLeft--
      this.jump(0.85)
      this.events.push('air-jump')
    } else if (grounded && v.y <= 0) {
      // Ground snapping keeps the character on slopes; pushing it into the ground would make it stutter.
      v.y = 0
      this.jumping = false
    } else {
      // Letting go early cuts the jump short.
      if (this.jumping && v.y > 0 && !input.jumpHeld) {
        v.y *= s.jumpCut
        this.jumping = false
      }
      const falling = v.y < 0
      v.y -= s.gravity * (falling ? s.fallMultiplier : 1) * dt
      v.y = Math.max(v.y, -s.maxFallSpeed)
      if (onWall && v.y < -s.wallSlideSpeed) v.y = -s.wallSlideSpeed
    }
    if (v.y < 0) this.jumping = false
    this.state = grounded && v.y <= 0 ? 'ground' : onWall && v.y < 0 ? 'wall' : 'air'
  }

  /** After the move: a ceiling bumped while rising starts the fall right away. */
  afterMove(achieved: { x: number; y: number }): void {
    if (this.velocity.y > 0 && achieved.y < this.velocity.y * 0.5 && this.state !== 'climb') this.velocity.y = 0
  }

  private jump(scale: number): void {
    const s = this.settings
    this.velocity.y = Math.sqrt(2 * s.gravity * s.jumpHeight * scale)
    this.jumping = true
    this.sinceJumpPressed = Infinity
    this.sinceGrounded = Infinity
  }
}

// --- top-down --------------------------------------------------------------------------------

export interface TopDownSettings {
  walkSpeed: number
  runSpeed: number
  acceleration: number
  deceleration: number
  /** 4 or 8. */
  directions: 4 | 8
}

export const TOP_DOWN_DEFAULTS: TopDownSettings = { walkSpeed: 3.5, runSpeed: 6, acceleration: 40, deceleration: 50, directions: 8 }

export class TopDownMotor {
  readonly velocity = { x: 0, y: 0 }
  /** Last direction moved (x right, y up), length 1; starts facing down. */
  readonly facing = { x: 0, y: -1 }
  /** Which axis a 4-direction character keeps while both are held: the one pressed first. */
  private axis: 'x' | 'y' | null = null

  constructor(public settings: TopDownSettings) {}

  /** The direction input as the character may move it: 8 ways keep the stick's angle, 4 ways keep one axis. */
  shape(x: number, y: number): { x: number; y: number } {
    const length = Math.hypot(x, y)
    if (length < 0.15) {
      this.axis = null
      return { x: 0, y: 0 }
    }
    const amount = Math.min(1, length)
    if (this.settings.directions === 8) return { x: (x / length) * amount, y: (y / length) * amount }
    const ax = Math.abs(x)
    const ay = Math.abs(y)
    // Keep the held axis until the other one clearly wins (no flicker on diagonals).
    if (this.axis === 'x' && ay > ax * 1.6) this.axis = 'y'
    else if (this.axis === 'y' && ax > ay * 1.6) this.axis = 'x'
    else if (!this.axis) this.axis = ax >= ay ? 'x' : 'y'
    return this.axis === 'x' ? { x: Math.sign(x) * amount, y: 0 } : { x: 0, y: Math.sign(y) * amount }
  }

  step(x: number, y: number, running: boolean, dt: number): void {
    const s = this.settings
    const dir = this.shape(x, y)
    const top = running ? s.runSpeed : s.walkSpeed
    const wx = dir.x * top
    const wy = dir.y * top
    const moving = Math.hypot(wx, wy) > 0.01
    const rate = (moving ? s.acceleration : s.deceleration) * dt
    const dx = wx - this.velocity.x
    const dy = wy - this.velocity.y
    const d = Math.hypot(dx, dy)
    if (d <= rate) {
      this.velocity.x = wx
      this.velocity.y = wy
    } else {
      this.velocity.x += (dx / d) * rate
      this.velocity.y += (dy / d) * rate
    }
    if (moving) {
      const l = Math.hypot(dir.x, dir.y)
      this.facing.x = dir.x / l
      this.facing.y = dir.y / l
    }
  }
}

/** Grid steps (classic RPG movement): one cell at a time, turning on the spot when tapped. */
export class GridMotor {
  /** The cell's center being walked to, or null when standing. */
  target: { x: number; y: number } | null = null
  readonly facing = { x: 0, y: -1 }
  private from = { x: 0, y: 0 }
  private held = 0

  constructor(
    public cell: number,
    public speed: number,
  ) {}

  /** The center of the cell a point is in. */
  snap(x: number, y: number): { x: number; y: number } {
    const c = this.cell
    return { x: (Math.floor(x / c) + 0.5) * c, y: (Math.floor(y / c) + 0.5) * c }
  }

  /**
   * One step: `at` is the character's position, the input a direction (4-way).
   * `free(x, y)` says whether a cell center can be walked into. Returns the
   * velocity to move by this step (m/s).
   */
  step(at: { x: number; y: number }, x: number, y: number, dt: number, free: (x: number, y: number) => boolean): { x: number; y: number } {
    const ax = Math.abs(x)
    const ay = Math.abs(y)
    const pushing = Math.max(ax, ay) > 0.4
    const dir = !pushing ? null : ax >= ay ? { x: Math.sign(x), y: 0 } : { x: 0, y: Math.sign(y) }
    this.held = pushing ? this.held + dt : 0
    if (!this.target) {
      if (!dir) return { x: 0, y: 0 }
      const turning = dir.x !== this.facing.x || dir.y !== this.facing.y
      this.facing.x = dir.x
      this.facing.y = dir.y
      // A tap turns on the spot; holding walks.
      if (turning && this.held < 0.09) return { x: 0, y: 0 }
      const here = this.snap(at.x, at.y)
      const next = { x: here.x + dir.x * this.cell, y: here.y + dir.y * this.cell }
      if (!free(next.x, next.y)) return { x: 0, y: 0 }
      this.from = here
      this.target = next
    }
    const t = this.target
    const dx = t.x - at.x
    const dy = t.y - at.y
    const left = Math.hypot(dx, dy)
    const reach = this.speed * dt
    if (left <= reach + 1e-6) {
      this.target = null
      // Keep going without a stop when the direction is still held.
      return { x: dx / dt, y: dy / dt }
    }
    return { x: (dx / left) * this.speed, y: (dy / left) * this.speed }
  }

  /** The move was blocked: go back to the cell it came from. */
  blocked(): void {
    if (this.target) this.target = { ...this.from }
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

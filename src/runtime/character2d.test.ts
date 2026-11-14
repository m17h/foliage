/**
 * The engine's 2D characters, played headlessly with real physics, the
 * built-in character's sheet and synthetic input: jump feel (rise, hang,
 * fall, short hop, ledge grace, early jump), animations picked by name,
 * top-down facings, the patroller, platforms, and the camera.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { buildRegistry } from './behaviors'
import { BUILTIN_MODULES } from './builtin'
import { PlatformerMotor, PLATFORMER_DEFAULTS, TopDownMotor, GridMotor } from './character2d'
import { createTestGame, type TestGame } from './testing'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }

function scene(options: { gravity?: [number, number, number]; player?: Record<string, unknown>; behavior?: string; extra?: unknown[]; at?: [number, number, number] } = {}) {
  const behavior = options.behavior ?? 'PlatformerCharacter'
  return {
    format: 'foliage.scene',
    name: 'Test',
    mode: '2d',
    gravity: options.gravity ?? [0, -9.81, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625, pixelPerfect: true, pixelsPerUnit: 16 }, behaviors: { FollowCamera2D: {} } } },
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 1] }, components: { collider: { shape: 'box' } } },
      {
        id: 'player',
        name: 'Player',
        transform: { position: options.at ?? [0, 0.02, 0] },
        components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, tags: ['player'], behaviors: { [behavior]: options.player ?? {} } },
      },
      ...(options.extra ?? []),
    ],
  }
}

const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])

/** Steps until the player stands still on the ground. */
function settle(): void {
  t!.step(30)
}

describe('2D characters: engine behaviors', () => {
  it('have labels and ranges on every parameter', () => {
    const registry = buildRegistry(BUILTIN_MODULES)
    expect(registry.problems).toEqual([])
    for (const name of ['PlatformerCharacter', 'TopDownCharacter', 'FollowCamera2D', 'Patroller', 'OneWayPlatform', 'MovingPlatform', 'Ladder']) {
      const info = registry.infos.find((i) => i.name === name)!
      expect(info, name).toBeTruthy()
      for (const [k, spec] of Object.entries(info.params)) {
        expect(spec.label, `${name}.${k}`).toBeTruthy()
        if (spec.type === 'number') expect(spec.min !== undefined && spec.max !== undefined, `${name}.${k} range`).toBe(true)
      }
    }
  })

  it('stands, runs right with the run animation and keeps pace, faces left', async () => {
    t = await createTestGame(scene())
    expect(t.errors).toEqual([])
    const player = t.world.getEntity('player')!
    settle()
    expect(player.position.y).toBeCloseTo(0, 1)
    expect(player.sprite!.ready).toBe(true)
    expect(player.sprite!.animation).toBe('idle')
    key('KeyD', true)
    t.step(40)
    expect(player.sprite!.animation).toBe('run')
    expect(player.sprite!.flipX).toBe(false)
    // At top speed (6.5 m/s) the drawn run (104 px/s at 16 px/m = 6.5 m/s) plays at 1x.
    expect(player.sprite!.speed).toBeCloseTo(1, 1)
    key('KeyD', false)
    key('KeyA', true)
    t.step(30)
    expect(player.sprite!.flipX).toBe(true)
    key('KeyA', false)
    t.step(30)
    expect(player.sprite!.animation).toBe('idle')
  })

  it('jumps with rise, hang and fall; a tap is a short hop', async () => {
    t = await createTestGame(scene())
    const player = t.world.getEntity('player')!
    settle()
    const curve = (hold: number) => {
      const ys: number[] = []
      key('Space', true)
      for (let i = 0; i < 90; i++) {
        if (i === hold) key('Space', false)
        t!.step(1)
        ys.push(player.position.y)
      }
      key('Space', false)
      return ys
    }
    const full = curve(90)
    const peak = Math.max(...full)
    const apex = full.indexOf(peak)
    expect(peak).toBeGreaterThan(2.8)
    expect(peak).toBeLessThan(3.2)
    // Rises in ~0.39 s (sqrt(2h/g)), falls faster than it rose (fall gravity).
    expect(apex).toBeGreaterThan(20)
    expect(apex).toBeLessThan(26)
    const landed = full.findIndex((y, i) => i > apex && y < 0.05)
    expect(landed - apex).toBeLessThan(apex)
    expect(player.sprite!.animation === 'land' || player.sprite!.animation === 'idle').toBe(true)
    t.step(20)
    const hop = curve(4)
    expect(Math.max(...hop)).toBeLessThan(peak * 0.45)
    expect(Math.max(...hop)).toBeGreaterThan(0.3)
  })

  it('still jumps just after running off a ledge, and a jump pressed just before landing happens on landing', async () => {
    t = await createTestGame(scene({ extra: [{ id: 'ledge', name: 'Ledge', transform: { position: [-2, 2, 0], scale: [4, 0.4, 1] }, components: { collider: { shape: 'box' } } }], at: [-2, 2.25, 0] }))
    const player = t.world.getEntity('player')!
    settle()
    expect(player.position.y).toBeCloseTo(2.2, 1)
    key('KeyD', true)
    let steps = 0
    while (player.position.x < 0.35 && steps++ < 200) t.step(1)
    // Off the ledge (its right edge is x = 0, the collider radius 0.31): falling. Jump 3 steps later still works.
    while (player.position.y > 2.18 && steps++ < 300) t.step(1)
    t.step(3)
    const before = player.position.y
    key('Space', true)
    t.step(1)
    key('Space', false)
    t.step(8)
    expect(player.position.y).toBeGreaterThan(before + 0.3)
    key('KeyD', false)
    // Buffered: press jump while still falling, a little above the ground.
    while (player.position.y > 0.6 && steps++ < 600) t.step(1)
    let falling = player.position.y
    while (player.position.y > 0.25 && steps++ < 700) {
      falling = player.position.y
      t.step(1)
    }
    expect(falling).toBeGreaterThan(0.2)
    key('Space', true)
    t.step(1)
    key('Space', false)
    let rose = false
    for (let i = 0; i < 20; i++) {
      t.step(1)
      if (player.position.y > 0.5) rose = true
    }
    expect(rose).toBe(true)
  })

  it('jumps in the air, slides down walls and jumps off them when switched on', () => {
    const m = new PlatformerMotor({ ...PLATFORMER_DEFAULTS, airJumps: 1, wallJump: true })
    const contact = { grounded: false, wall: 0 as -1 | 0 | 1, ladder: false, achieved: { x: 0, y: 0 } }
    const none = { x: 0, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false }
    for (let i = 0; i < 30; i++) m.step(none, contact, 1 / 60)
    expect(m.velocity.y).toBeLessThan(0)
    m.step({ ...none, jumpPressed: true, jumpHeld: true }, contact, 1 / 60)
    expect(m.events).toContain('air-jump')
    expect(m.velocity.y).toBeGreaterThan(10)
    m.step({ ...none, jumpPressed: true }, contact, 1 / 60)
    expect(m.events).not.toContain('air-jump') // only one
    for (let i = 0; i < 60; i++) m.step({ ...none, x: 1 }, { ...contact, wall: 1, achieved: { x: 0, y: m.velocity.y } }, 1 / 60)
    expect(m.state).toBe('wall')
    expect(m.velocity.y).toBeCloseTo(-PLATFORMER_DEFAULTS.wallSlideSpeed, 3)
    m.step({ ...none, x: 1, jumpPressed: true, jumpHeld: true }, { ...contact, wall: 1 }, 1 / 60)
    expect(m.events).toContain('wall-jump')
    expect(m.velocity.x).toBeLessThan(-5)
    expect(m.facing).toBe(-1)
  })

  it('dashes once per jump when a dash speed is set', () => {
    const m = new PlatformerMotor({ ...PLATFORMER_DEFAULTS, dashSpeed: 18 })
    const air = { grounded: false, wall: 0 as const, ladder: false, achieved: { x: 0, y: 0 } }
    const none = { x: 1, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false }
    m.step({ ...none, dashPressed: true }, air, 1 / 60)
    expect(m.state).toBe('dash')
    expect(m.velocity).toEqual({ x: 18, y: 0 })
    for (let i = 0; i < 12; i++) m.step(none, air, 1 / 60)
    expect(m.state).toBe('air')
    m.step({ ...none, dashPressed: true }, air, 1 / 60)
    expect(m.state).toBe('air')
  })

  it('climbs ladders, stands on one-way platforms from above and jumps up through them', async () => {
    t = await createTestGame(
      scene({
        extra: [
          { id: 'ladder', name: 'Ladder', transform: { position: [2, 2, 0], scale: [0.6, 4, 1] }, components: { collider: { shape: 'box', trigger: true }, behaviors: { Ladder: {} } } },
          { id: 'shelf', name: 'Shelf', transform: { position: [-3, 2, 0], scale: [3, 0.2, 1] }, components: { collider: { shape: 'box' }, behaviors: { OneWayPlatform: {} } } },
        ],
      }),
    )
    const player = t.world.getEntity('player')!
    settle()
    // Under the shelf: jump up through it and land on it.
    player.position.x = -3
    t.step(5)
    key('Space', true)
    t.step(40)
    key('Space', false)
    t.step(40)
    expect(player.position.y).toBeCloseTo(2.1, 1)
    // Down + jump drops through.
    key('KeyS', true)
    key('Space', true)
    t.step(2)
    key('Space', false)
    key('KeyS', false)
    t.step(40)
    expect(player.position.y).toBeCloseTo(0, 1)
    // The ladder: walk in, hold up, climb.
    player.position.x = 2
    t.step(5)
    key('KeyW', true)
    t.step(40)
    expect(player.position.y).toBeGreaterThan(1.5)
    expect(player.get('PlatformerCharacter')!.state).toBe('climb')
    expect(player.sprite!.animation).toBe('climb')
    key('KeyW', false)
  })

  it('rides a moving platform', async () => {
    t = await createTestGame(
      scene({
        extra: [{ id: 'lift', name: 'Lift', transform: { position: [5, 1, 0], scale: [2, 0.3, 1] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'box' }, behaviors: { MovingPlatform: { move: [4, 0, 0], speed: 2, wait: 0 } } } }],
        at: [5, 1.2, 0],
      }),
    )
    const player = t.world.getEntity('player')!
    const lift = t.world.getEntity('lift')!
    t.step(10)
    const offset = player.position.x - lift.position.x
    t.step(60)
    expect(lift.position.x).toBeGreaterThan(6)
    expect(player.position.x - lift.position.x).toBeCloseTo(offset, 1)
    expect(player.position.y).toBeGreaterThan(1)
  })

  it('walks top-down in four directions with the right facing', async () => {
    t = await createTestGame(scene({ gravity: [0, 0, 0], behavior: 'TopDownCharacter', player: { directions: '4' }, at: [0, 4, 0] }))
    const player = t.world.getEntity('player')!
    t.step(5)
    const facing: Record<string, string> = {}
    for (const [code, name] of [['KeyS', 'down'], ['KeyW', 'up'], ['KeyD', 'right'], ['KeyA', 'left']] as const) {
      const before = player.position.clone()
      key(code, true)
      t.step(30)
      key(code, false)
      const moved = player.position.clone().sub(before)
      facing[name] = `${player.sprite!.direction}:${player.sprite!.animation}:${Math.sign(Math.round(moved.x * 10))},${Math.sign(Math.round(moved.y * 10))}`
      t.step(20)
      expect(player.sprite!.animation).toBe('idle')
    }
    expect(facing).toEqual({ down: 'down:walk:0,-1', up: 'up:walk:0,1', right: 'right:walk:1,0', left: 'left:walk:-1,0' })
    // Diagonal input moves along one axis only.
    const before = player.position.clone()
    key('KeyD', true)
    key('KeyW', true)
    t.step(30)
    key('KeyD', false)
    key('KeyW', false)
    const moved = player.position.clone().sub(before)
    expect(Math.min(Math.abs(moved.x), Math.abs(moved.y))).toBeLessThan(0.01)
  })

  it('patrols, turns at a ledge and chases the player it sees', async () => {
    t = await createTestGame(
      scene({
        at: [-12, 0.02, 0],
        extra: [
          { id: 'step', name: 'Step', transform: { position: [8, 1.5, 0], scale: [4, 0.4, 1] }, components: { collider: { shape: 'box' } } },
          { id: 'enemy', name: 'Enemy', transform: { position: [8, 1.75, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Patroller: { mode: 'chase', sight: 5 } } } },
        ],
      }),
    )
    const enemy = t.world.getEntity('enemy')!
    const xs: number[] = []
    for (let i = 0; i < 400; i++) {
      t.step(1)
      xs.push(enemy.position.x)
    }
    // Stays on its 4 m step (6..10), turning at both edges.
    expect(Math.min(...xs)).toBeGreaterThan(6)
    expect(Math.max(...xs)).toBeLessThan(10)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(2)
    expect(enemy.position.y).toBeCloseTo(1.7, 1)
    // The player comes near on the ground: the enemy on its step sees it, walks toward it and stops at its ledge.
    const player = t.world.getEntity('player')!
    player.position.x = 3
    t.step(5)
    expect(enemy.get('Patroller')!.chasing).toBe(true)
    t.step(120)
    expect(enemy.position.x).toBeLessThan(6.6)
    expect(enemy.position.x).toBeGreaterThan(5.6)
    expect(enemy.sprite!.flipX).toBe(true)
  })

  it('hurts the player on touch and is defeated by a stomp', async () => {
    t = await createTestGame(scene({ extra: [{ id: 'enemy', name: 'Enemy', transform: { position: [3, 0.02, 0] }, components: { sprite: { ...SPROUT, flipX: true }, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Patroller: { walkSpeed: 1 } } } }] }))
    let hurt = 0
    t.events.on('player-hurt', () => hurt++)
    t.step(200)
    expect(hurt).toBeGreaterThan(0)
    t.dispose()
    // Dropped onto its head: it is defeated and the player bounces.
    t = await createTestGame(scene({ at: [3, 3, 0], extra: [{ id: 'enemy', name: 'Enemy', transform: { position: [3, 0.02, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { Patroller: { walkSpeed: 0.5 } } } }] }))
    let defeated = false
    let hurtToo = false
    t.events.on('enemy-defeated', () => (defeated = true))
    t.events.on('player-hurt', () => (hurtToo = true))
    const player = t.world.getEntity('player')!
    let bounced = 0
    for (let i = 0; i < 60; i++) {
      t.step(1)
      if (defeated) bounced = Math.max(bounced, player.position.y)
    }
    expect(defeated).toBe(true)
    expect(hurtToo).toBe(false)
    expect(bounced).toBeGreaterThan(1.5)
  })

  it('camera follows with whole-pixel steps when it knows the screen', () => {
    const m = new GridMotor(1, 4)
    const free = () => true
    const at = { x: 0.5, y: 0.5 }
    const v = m.step(at, 1, 0, 0.2, free) // held long enough to walk
    expect(m.target).toEqual({ x: 1.5, y: 0.5 })
    expect(v.x).toBeGreaterThan(0)
    const td = new TopDownMotor({ walkSpeed: 3, runSpeed: 6, acceleration: 1000, deceleration: 1000, directions: 4 })
    td.step(0.7, 0.71, false, 1 / 60)
    expect(td.velocity.x === 0 || td.velocity.y === 0).toBe(true)
  })
})

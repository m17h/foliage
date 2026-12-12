import { describe, expect, it, vi } from 'vitest'
import { Vector2, Vector3, type BufferGeometry } from 'three'
import { ColliderComponentSchema, MeshComponentSchema, type MeshShape } from '@shared/scene'
import { buildRegistry, defineBehavior, suspiciousHookNames } from './behaviors'
import { FIXED_DELTA, GameClock, MAX_STEPS_PER_FRAME } from './clock'
import { formatArgs } from './host'
import { applyDeadzone, InputState } from './input'
import { createLiveParams } from './params'
import { planCollider, PLANE_HALF_THICKNESS, shapeVolume } from './physics/colliders'
import { PrimitiveLibrary } from './render/primitives'
import { EventBus, runAs, Scope, setFallbackOwner, Timers, withOwner, type Owner } from './scope'

describe('behavior registry', () => {
  const A = defineBehavior({ name: 'A', params: { n: { type: 'number', default: 1 } }, setup: () => ({}) })

  it('collects default and named exports once and sets the source path', () => {
    const r = buildRegistry([{ path: 'behaviors/A.ts', exports: { default: A, A, other: 42 } }])
    expect(r.infos).toEqual([{ name: 'A', description: '', params: { n: { type: 'number', default: 1 } }, source: 'behaviors/A.ts', needs: {} }])
    expect(r.problems).toEqual([])
  })

  it('rejects duplicates, invalid metadata and unwrapped behaviors with instructions', () => {
    const dup = defineBehavior({ name: 'A', setup: () => ({}) })
    const bad = defineBehavior({ name: 'Bad', params: { x: { type: 'number', default: 'fast' as never } }, setup: () => ({}) })
    const r = buildRegistry([
      { path: 'behaviors/A.ts', exports: { default: A } },
      { path: 'behaviors/B.ts', exports: { default: dup } },
      { path: 'behaviors/Bad.ts', exports: { default: bad } },
      { path: 'behaviors/Plain.ts', exports: { default: { name: 'Plain', setup() {} } } },
      { path: 'behaviors/util.ts', exports: { helper: () => 1 } },
    ])
    expect(r.infos.map((i) => i.name)).toEqual(['A'])
    expect(r.problems.map((p) => p.message)).toEqual([
      expect.stringMatching(/Two behaviors are named "A".*behaviors\/A\.ts.*behaviors\/B\.ts/),
      expect.stringMatching(/"Bad".*invalid metadata: params\.x\.default/),
      expect.stringMatching(/not created with defineBehavior\(\)/),
    ])
    expect(r.notes.map((n) => n.file)).toEqual(['behaviors/util.ts'])
  })

  it('fills entity defaults and validates setup', () => {
    const E = defineBehavior({ name: 'E', params: { target: { type: 'entity' } }, setup: () => ({}) })
    expect(E.params.target).toEqual({ type: 'entity', default: null })
    expect(() => defineBehavior({ name: 'X' } as never)).toThrow(/needs a setup function/)
  })

  it('flags likely misspelled hooks', () => {
    expect(suspiciousHookNames({ Update() {}, onDestroy() {}, onCollisionStart() {}, damage() {}, update() {} })).toEqual([
      { key: 'Update', hook: 'update' },
      { key: 'onDestroy', hook: 'destroy' },
      { key: 'onCollisionStart', hook: 'onCollisionEnter' },
    ])
  })
})

describe('live params', () => {
  const info = buildRegistry([
    {
      path: 'b.ts',
      exports: {
        default: defineBehavior({
          name: 'P',
          params: {
            speed: { type: 'number', default: 5, min: 0, max: 10 },
            mode: { type: 'select', default: 'walk', options: ['walk', 'run'] },
            offset: { type: 'vec3', default: [0, 1, 0] },
            target: { type: 'entity' },
            tint: { type: 'color', default: '#ffffff' },
          },
          setup: () => ({}),
        }),
      },
    },
  ]).infos[0]!

  it('resolves stored overrides, clamps and falls back to defaults', () => {
    const live = createLiveParams(info, { speed: 50, mode: 'fly', tint: 'red' }, () => null)
    expect(live.values).toMatchObject({ speed: 10, mode: 'walk', tint: '#ffffff' })
    expect((live.values.offset as Vector3).toArray()).toEqual([0, 1, 0])
  })

  it('updates in place and resolves entities on read', () => {
    const entities = new Map<string, unknown>([['boss', { id: 'boss' }]])
    const live = createLiveParams(info, {}, (id) => (entities.get(id) as never) ?? null)
    const offset = live.values.offset
    expect(live.values.target).toBeNull()
    live.update({ speed: 3, offset: [1, 2, 3], target: 'boss' })
    expect(live.values.speed).toBe(3)
    expect(live.values.offset).toBe(offset)
    expect((offset as Vector3).toArray()).toEqual([1, 2, 3])
    expect(live.values.target).toEqual({ id: 'boss' })
    entities.delete('boss')
    expect(live.values.target).toBeNull()
    live.update(undefined)
    expect(live.values.speed).toBe(5)
  })
})

describe('game clock', () => {
  it('accelerates check time including menus while preserving game slow motion and fixed step size', () => {
    const clock = new GameClock()
    clock.scale = 0.5
    clock.advance(0)
    const plan = clock.advance(20, 2)
    expect(plan.delta).toBeCloseTo(0.02)
    expect(plan.steps).toBe(1)
    expect(clock.fixedDelta).toBe(FIXED_DELTA)
    clock.held = true
    expect(clock.advance(40, 1.5).delta).toBe(0)
    expect(clock.unscaledDelta).toBeCloseTo(0.03)
    expect(clock.scale).toBe(0.5)
  })

  it('accumulates fixed steps and carries the remainder', () => {
    const clock = new GameClock()
    expect(clock.advance(0).steps).toBe(0)
    expect(clock.advance(10).steps).toBe(0)
    expect(clock.advance(20).steps).toBe(1) // 20 ms >= 16.7 ms
    expect(clock.advance(30).steps).toBe(0)
    expect(clock.advance(40).steps).toBe(1)
    let steps = 0
    for (let t = 50; t <= 1040; t += 10) steps += clock.advance(t).steps
    expect(steps).toBeGreaterThanOrEqual(58)
    expect(steps).toBeLessThanOrEqual(60)
  })

  it('clamps long gaps and never runs more than the step cap', () => {
    const clock = new GameClock()
    clock.advance(0)
    const plan = clock.advance(5000)
    expect(plan.steps).toBe(MAX_STEPS_PER_FRAME)
    expect(plan.delta).toBeCloseTo(0.1)
    expect(clock.advance(5016).steps).toBeLessThanOrEqual(1)
  })

  it('scales time, pauses and single-steps', () => {
    const clock = new GameClock()
    clock.advance(0)
    clock.scale = 0.5
    let steps = 0
    for (let t = 10; t <= 1000; t += 10) steps += clock.advance(t).steps
    expect(steps).toBeGreaterThanOrEqual(29)
    expect(steps).toBeLessThanOrEqual(30)
    clock.scale = -3
    expect(clock.scale).toBe(0)
    clock.scale = 1
    clock.paused = true
    const elapsed = clock.elapsed
    expect(clock.advance(2000)).toMatchObject({ steps: 0, delta: 0 })
    expect(clock.elapsed).toBe(elapsed)
    expect(clock.singleStep()).toMatchObject({ steps: 1, delta: FIXED_DELTA })
    expect(clock.elapsed).toBeCloseTo(elapsed + FIXED_DELTA)
  })
})

describe('events, timers and ownership', () => {
  const owner = (log: string[]): Owner & { dispose(): void; failed: boolean } => {
    const disposers: (() => void)[] = []
    const o = {
      failed: false,
      get live() {
        return !o.failed
      },
      own: (d: () => void) => void disposers.push(d),
      fail: (e: unknown, hook: string) => {
        o.failed = true
        log.push(`fail ${hook}: ${(e as Error).message}`)
      },
      dispose: () => disposers.splice(0).forEach((d) => d()),
    }
    return o
  }

  it('removes an owner subscriptions on dispose and contains handler errors', () => {
    const log: string[] = []
    const bus = new EventBus()
    const a = owner(log)
    const b = owner(log)
    withOwner(a, () => bus.on('hit', (n) => log.push(`a ${n}`)))
    withOwner(b, () =>
      bus.on('hit', () => {
        throw new Error('nope')
      }),
    )
    bus.on('hit', (n) => log.push(`global ${n}`))
    bus.emit('hit', 1)
    bus.emit('hit', 2)
    expect(log).toEqual(['a 1', 'fail event "hit": nope', 'global 1', 'a 2', 'global 2'])
    a.dispose()
    bus.emit('hit', 3)
    expect(log.at(-1)).toBe('global 3')
    expect(bus.listenerCount('hit')).toBe(2) // b is muted but owned until disposed
    b.dispose()
    expect(bus.listenerCount('hit')).toBe(1)
  })

  it('handles once and unsubscribing during emit', () => {
    const bus = new EventBus()
    const calls: string[] = []
    const off = bus.on('e', () => {
      calls.push('x')
      off()
    })
    bus.once('e', () => calls.push('once'))
    bus.emit('e')
    bus.emit('e')
    expect(calls).toEqual(['x', 'once'])
    expect(bus.listenerCount()).toBe(0)
  })

  it('fires timers on game time, skips missed intervals and cancels with the owner', () => {
    const log: string[] = []
    const timers = new Timers()
    const o = owner(log)
    withOwner(o, () => timers.every(1, () => log.push('tick')))
    const cancel = timers.after(0.5, () => log.push('after'))
    timers.after(0.25, () => log.push('soon'))
    cancel()
    timers.advance(0.3)
    timers.advance(1.0)
    timers.advance(5.0) // one tick, not four
    expect(log).toEqual(['soon', 'tick', 'tick'])
    o.dispose()
    timers.advance(10)
    expect(timers.count).toBe(0)
    expect(() => timers.every(0, () => {})).toThrow(/positive number of seconds/)
  })

  it('runAs reports through the owner; a Scope keeps running', () => {
    const report = vi.fn()
    const scope = new Scope(report)
    expect(
      runAs(scope, 'update', () => {
        throw new Error('x')
      }),
    ).toBe(false)
    expect(report).toHaveBeenCalledWith(expect.any(Error), { hook: 'update' })
    expect(scope.live).toBe(true)
    setFallbackOwner(null)
  })
})

describe('input', () => {
  it('tracks held keys and per-frame / per-fixed-step edges separately', () => {
    const input = new InputState()
    input.setReal('Space', true)
    input.beginFrame(1 / 60)
    expect(input.down('Space')).toBe(true)
    expect(input.pressed('Space')).toBe(true)
    // Two fixed steps in one frame: only the first sees the press.
    input.beginFixedStep()
    expect(input.pressed('Space')).toBe(true)
    input.endFixedStep()
    input.beginFixedStep()
    expect(input.pressed('Space')).toBe(false)
    input.endFixedStep()
    expect(input.pressed('Space')).toBe(true) // frame code still sees it
    input.endFrame()
    expect(input.pressed('Space')).toBe(false)
    // A tap during a frame without fixed steps is kept for the next fixed step.
    input.setReal('KeyE', true)
    input.setReal('KeyE', false)
    input.endFrame()
    input.beginFixedStep()
    expect(input.pressed('KeyE')).toBe(true)
    expect(input.released('KeyE')).toBe(true)
    expect(input.down('KeyE')).toBe(false)
    input.endFixedStep()
  })

  it('merges synthetic input with real input and releases on blur / release-all', () => {
    const input = new InputState()
    input.applySynthetic([
      { kind: 'key', code: 'KeyW', down: true },
      { kind: 'look', dx: 12, dy: -4 },
    ])
    input.setReal('KeyD', true)
    input.beginFrame(1 / 60)
    expect(input.move.x).toBeCloseTo(Math.SQRT1_2)
    expect(input.move.y).toBeCloseTo(Math.SQRT1_2)
    expect(input.look.toArray()).toEqual([12, -4])
    input.endFrame()
    input.releaseReal()
    input.applySynthetic([{ kind: 'release-all' }])
    expect(input.released('KeyW')).toBe(true)
    expect(input.released('KeyD')).toBe(true)
    input.beginFrame(1 / 60)
    expect(input.move.length()).toBe(0)
    expect(input.look.length()).toBe(0)
  })

  it('a key still held after a focus loss comes back with its auto-repeat, without a new press (Q3)', () => {
    // Another window took focus while right and jump were held: both were let go, so the hero stopped.
    const input = new InputState()
    input.setReal('KeyD', true)
    input.setReal('Space', true)
    input.beginFrame(1 / 60)
    input.beginFixedStep()
    input.endFixedStep()
    input.endFrame()
    input.releaseReal()
    input.beginFixedStep()
    input.endFixedStep()
    input.beginFrame(1 / 60)
    expect(input.move.x).toBe(0)
    input.endFrame()
    // The keys' auto-repeats arrive (focus back, keys still down): held again, no pressed edge (no jump).
    input.resumeReal('KeyD')
    input.resumeReal('Space')
    input.beginFrame(1 / 60)
    expect(input.move.x).toBeCloseTo(1)
    expect(input.down('jump')).toBe(true)
    expect(input.down('Space')).toBe(true)
    expect(input.pressed('jump')).toBe(false)
    expect(input.pressed('Space')).toBe(false)
    input.beginFixedStep()
    expect(input.pressed('jump')).toBe(false)
    input.endFixedStep()
    input.endFrame()
    // A repeat of a key that is held changes nothing; letting go still releases it.
    input.resumeReal('KeyD')
    input.setReal('KeyD', false)
    input.beginFrame(1 / 60)
    expect(input.released('KeyD')).toBe(true)
    expect(input.move.x).toBe(0)
  })

  it('counts mouse movement as look only while the pointer is locked', () => {
    const input = new InputState()
    input.mouseMove(10, 0)
    input.beginFrame(0.016)
    expect(input.look.x).toBe(0)
    input.pointerLocked = true
    input.mouseMove(10, 5)
    input.addWheel(100)
    input.beginFrame(0.016)
    expect(input.look.toArray()).toEqual([10, 5])
    expect(input.wheel).toBe(100)
  })

  it('maps gamepads with a dead zone', () => {
    const input = new InputState()
    const pad = { buttons: [{ pressed: true, value: 1 }], axes: [0.05, -1, 0, 0] } as unknown as Gamepad
    input.updateGamepad(pad)
    input.beginFrame(0.016)
    expect(input.pressed('GamepadA')).toBe(true)
    expect(Math.abs(input.move.x)).toBeLessThan(0.06) // radial dead zone keeps direction
    expect(input.move.y).toBeCloseTo(1, 2)
    expect(applyDeadzone(0.1, 0, new Vector2()).length()).toBe(0)
  })
})

describe('collider derivation', () => {
  const lib = new PrimitiveLibrary()
  const geometry = (s: MeshShape): BufferGeometry => lib.get(s)
  const col = (c: object = {}) => ColliderComponentSchema.parse(c)
  const mesh = (shape: string) => MeshComponentSchema.parse({ shape })
  const one = { x: 1, y: 1, z: 1 }

  it('fits auto colliders to every mesh shape', () => {
    expect(planCollider(col(), mesh('box'), { x: 2, y: 1, z: 3 }, 'dynamic', geometry).shape).toEqual({ kind: 'cuboid', hx: 1, hy: 0.5, hz: 1.5 })
    expect(planCollider(col(), mesh('sphere'), { x: 2, y: 2, z: 2 }, 'dynamic', geometry).shape).toEqual({ kind: 'ball', radius: 1 })
    expect(planCollider(col(), mesh('capsule'), { x: 1.2, y: 1.6, z: 1.2 }, 'kinematic', geometry).shape).toMatchObject({ kind: 'capsule' })
    const capsule = planCollider(col(), mesh('capsule'), { x: 1.2, y: 1.6, z: 1.2 }, 'kinematic', geometry).shape as { halfHeight: number; radius: number }
    expect(capsule.radius).toBeCloseTo(0.3)
    expect(capsule.halfHeight).toBeCloseTo(0.5)
    expect(planCollider(col(), mesh('cylinder'), one, 'static', geometry).shape).toEqual({ kind: 'cylinder', halfHeight: 0.5, radius: 0.5 })
    expect(planCollider(col(), mesh('cone'), one, 'static', geometry).label).toBe('cone')
    const plane = planCollider(col(), mesh('plane'), { x: 20, y: 1, z: 20 }, 'static', geometry)
    expect(plane.shape).toEqual({ kind: 'cuboid', hx: 10, hy: PLANE_HALF_THICKNESS, hz: 10 })
    expect(plane.offset[1]).toBeCloseTo(-PLANE_HALF_THICKNESS)
    expect(planCollider(col(), mesh('torus'), one, 'static', geometry).shape.kind).toBe('trimesh')
    expect(planCollider(col(), mesh('torus'), one, 'dynamic', geometry).shape.kind).toBe('hull')
    expect(planCollider(col({ size: [2, 3, 4] }), undefined, one, 'static', geometry).shape).toEqual({ kind: 'cuboid', hx: 1, hy: 1.5, hz: 2 })
  })

  it('uses hulls for uneven scaling of round shapes and scales offsets', () => {
    expect(planCollider(col(), mesh('sphere'), { x: 1, y: 2, z: 1 }, 'dynamic', geometry).label).toBe('hull')
    expect(planCollider(col(), mesh('cylinder'), { x: 1, y: 3, z: 1 }, 'dynamic', geometry).shape).toEqual({ kind: 'cylinder', halfHeight: 1.5, radius: 0.5 })
    expect(planCollider(col({ shape: 'box', offset: [0, 1, 0] }), undefined, { x: 1, y: 2, z: 1 }, 'static', geometry).offset).toEqual([0, 2, 0])
  })

  it('handles explicit shapes, negative scale and mesh colliders on dynamic bodies', () => {
    expect(planCollider(col({ shape: 'sphere', size: [2, 9, 9] }), undefined, one, 'dynamic', geometry).shape).toEqual({ kind: 'ball', radius: 1 })
    const capsule = planCollider(col({ shape: 'capsule', size: [0.5, 1.8, 0.5] }), undefined, one, 'kinematic', geometry).shape as { halfHeight: number; radius: number }
    expect(capsule.radius).toBeCloseTo(0.25)
    expect(capsule.halfHeight).toBeCloseTo(0.65)
    expect(shapeVolume(planCollider(col({ shape: 'box' }), undefined, { x: -2, y: 1, z: 1 }, 'static', geometry).shape)).toBeCloseTo(2)
    const dyn = planCollider(col({ shape: 'mesh' }), mesh('box'), one, 'dynamic', geometry)
    expect(dyn.label).toBe('hull')
    expect(dyn.warning).toMatch(/static and kinematic/)
    expect(planCollider(col({ shape: 'mesh' }), undefined, one, 'static', geometry).warning).toMatch(/needs a mesh/)
  })
})

describe('console formatting', () => {
  it('prints vectors compactly and survives cycles', () => {
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.self = cyclic
    expect(formatArgs(['pos', new Vector3(1, 2.123456, 3)])).toBe('pos Vector3(1, 2.1235, 3)')
    expect(formatArgs([cyclic])).toBe('{ a: 1, self: { a: 1, self: { a: 1, self: {…} } } }')
    expect(formatArgs([new Error('bad')])).toBe('Error: bad')
  })
})

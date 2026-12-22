/**
 * High refresh rates: 240 frames per second against a 60 Hz fixed step, so
 * most frames run no fixed step. Input edges and deltas must reach both
 * fixedUpdate and update exactly once, and moving bodies must be drawn
 * smoothly (interpolated) while game code in fixedUpdate sees the simulation.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { DEFAULT_CONTROLS, type Action } from '@shared/controls'
import type { Entity } from './api'
import { defineBehavior } from './behaviors'
import { createTestGame, type TestGame } from './testing'
import PlayerController from '../test-projects/capsule-rings/behaviors/PlayerController'
import FollowCamera from '../test-projects/capsule-rings/behaviors/FollowCamera'
import demoScene from '../test-projects/capsule-rings/scenes/main.scene.json'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const ground = { id: 'ground', transform: { scale: [40, 1, 40] }, components: { mesh: { shape: 'plane' }, collider: {} } }

interface Counts {
  fixedPressed: number
  fixedReleased: number
  framePressed: number
  frameReleased: number
  fixedLook: number
  frameLook: number
  fixedWheel: number
  frameWheel: number
  fixedSteps: number
}

function inputProbe(counts: Counts) {
  return defineBehavior({
    name: 'Probe',
    setup({ game }) {
      return {
        fixedUpdate() {
          counts.fixedSteps++
          if (game.input.pressed('Space')) counts.fixedPressed++
          if (game.input.released('Space')) counts.fixedReleased++
          counts.fixedLook += game.input.look.x
          counts.fixedWheel += game.input.wheel
        },
        update() {
          if (game.input.pressed('Space')) counts.framePressed++
          if (game.input.released('Space')) counts.frameReleased++
          counts.frameLook += game.input.look.x
          counts.frameWheel += game.input.wheel
        },
      }
    },
  })
}

const newCounts = (): Counts => ({
  fixedPressed: 0,
  fixedReleased: 0,
  framePressed: 0,
  frameReleased: 0,
  fixedLook: 0,
  frameLook: 0,
  fixedWheel: 0,
  frameWheel: 0,
  fixedSteps: 0,
})

describe('input at 240 Hz', () => {
  it('reports a press and a release exactly once to fixedUpdate and to update, at every frame phase', async () => {
    for (let phase = 0; phase < 8; phase++) {
      const counts = newCounts()
      t = await createTestGame({ entities: [{ id: 'p', components: { behaviors: { Probe: {} } } }] }, [
        { path: 'behaviors/Probe.ts', exports: { default: inputProbe(counts) } },
      ])
      t.frames(240, 1 + phase)
      t.input.setReal('Space', true)
      t.frames(240, 3) // held for 3 frames (often no fixed step in between)
      t.input.setReal('Space', false)
      t.frames(240, 12)
      expect(counts, `phase ${phase}`).toMatchObject({ fixedPressed: 1, fixedReleased: 1, framePressed: 1, frameReleased: 1 })
      t.dispose()
      t = null
    }
  })

  it('does not lose a tap that starts and ends between two frames', async () => {
    for (let phase = 0; phase < 4; phase++) {
      const counts = newCounts()
      t = await createTestGame({ entities: [{ id: 'p', components: { behaviors: { Probe: {} } } }] }, [
        { path: 'behaviors/Probe.ts', exports: { default: inputProbe(counts) } },
      ])
      t.frames(240, 1 + phase)
      t.input.applySynthetic([
        { kind: 'key', code: 'Space', down: true },
        { kind: 'key', code: 'Space', down: false },
      ])
      t.frames(240, 8)
      expect(counts, `phase ${phase}`).toMatchObject({ fixedPressed: 1, fixedReleased: 1, framePressed: 1, frameReleased: 1 })
      t.dispose()
      t = null
    }
  })

  it('accumulates look and wheel until a fixed step consumes them', async () => {
    const counts = newCounts()
    t = await createTestGame({ entities: [{ id: 'p', components: { behaviors: { Probe: {} } } }] }, [
      { path: 'behaviors/Probe.ts', exports: { default: inputProbe(counts) } },
    ])
    t.frames(240, 3)
    for (let i = 0; i < 41; i++) {
      t.input.applySynthetic([{ kind: 'look', dx: 10, dy: 0 }])
      t.input.addWheel(5)
      t.frames(240, 1)
    }
    t.frames(240, 8) // let the last fixed step pick up what is pending
    expect(counts.frameLook).toBe(410)
    expect(counts.fixedLook).toBe(410)
    expect(counts.frameWheel).toBe(205)
    expect(counts.fixedWheel).toBe(205)
    expect(counts.fixedSteps).toBeGreaterThan(10)
    expect(counts.fixedSteps).toBeLessThan(16)
  })

  it('makes the demo character jump on a single-frame tap at any phase', async () => {
    for (let phase = 0; phase < 4; phase++) {
      t = await createTestGame(demoScene, [
        { path: 'behaviors/PlayerController.ts', exports: { default: PlayerController } },
        { path: 'behaviors/FollowCamera.ts', exports: { default: FollowCamera } },
      ])
      const player = t.world.getEntity('player')!
      t.frames(240, 120 + phase) // settle
      const groundY = player.body!.raw.translation().y
      t.input.setReal('Space', true)
      t.frames(240, 1)
      t.input.setReal('Space', false)
      let highest = groundY
      for (let i = 0; i < 60; i++) {
        t.frames(240, 1)
        highest = Math.max(highest, player.body!.raw.translation().y)
      }
      expect(highest - groundY, `phase ${phase}`).toBeGreaterThan(1)
      t.dispose()
      t = null
    }
  })
})

describe('input actions at 240 Hz', () => {
  /** Counts edges of an action chosen through an `action` parameter, and reads the look action. */
  function actionProbe(counts: Counts) {
    return defineBehavior({
      name: 'ActionProbe',
      params: { trigger: { type: 'action', kind: 'button', default: 'jump', label: 'Trigger' } },
      setup({ game, params }) {
        return {
          fixedUpdate() {
            counts.fixedSteps++
            if (game.input.pressed(params.trigger)) counts.fixedPressed++
            if (game.input.released(params.trigger)) counts.fixedReleased++
            counts.fixedLook += game.input.look.x
          },
          update() {
            if (game.input.pressed(params.trigger)) counts.framePressed++
            if (game.input.released(params.trigger)) counts.frameReleased++
            counts.frameLook += game.input.look.x
          },
        }
      },
    })
  }

  async function probeGame(counts: Counts, params: Record<string, unknown> = {}) {
    return createTestGame({ entities: [{ id: 'p', components: { behaviors: { ActionProbe: params } } }] }, [
      { path: 'behaviors/ActionProbe.ts', exports: { default: actionProbe(counts) } },
    ])
  }

  it('reports an action press and release exactly once to fixedUpdate and update, from any binding, at every phase', async () => {
    const sources: [string, (down: boolean) => void][] = [
      ['key', (down) => t!.input.setReal('Space', down)],
      ['synthetic action', (down) => t!.input.applySynthetic([{ kind: 'action', id: 'jump', value: down }])],
      ['synthetic key', (down) => t!.input.applySynthetic([{ kind: 'key', code: 'Space', down }])],
    ]
    for (const [name, set] of sources) {
      for (let phase = 0; phase < 4; phase++) {
        const counts = newCounts()
        t = await probeGame(counts)
        t.frames(240, 1 + phase)
        set(true)
        t.frames(240, 3)
        set(false)
        t.frames(240, 12)
        expect(counts, `${name}, phase ${phase}`).toMatchObject({ fixedPressed: 1, fixedReleased: 1, framePressed: 1, frameReleased: 1 })
        t.dispose()
        t = null
      }
    }
  })

  it('does not lose an action tap that starts and ends between two frames', async () => {
    for (let phase = 0; phase < 4; phase++) {
      const counts = newCounts()
      t = await probeGame(counts, { trigger: 'interact' })
      t.frames(240, 1 + phase)
      t.input.setReal('KeyE', true)
      t.input.setReal('KeyE', false)
      t.frames(240, 8)
      expect(counts, `phase ${phase}`).toMatchObject({ fixedPressed: 1, fixedReleased: 1, framePressed: 1, frameReleased: 1 })
      t.dispose()
      t = null
    }
  })

  it('accumulates stick look (pixels per second) until a fixed step consumes it', async () => {
    const counts = newCounts()
    t = await probeGame(counts)
    t.frames(240, 3)
    t.input.applySynthetic([{ kind: 'action', id: 'look', value: [1, 0] }])
    t.frames(240, 120) // half a second at full tilt
    t.input.applySynthetic([{ kind: 'release-all' }])
    t.frames(240, 8)
    expect(counts.frameLook).toBeCloseTo(900 * 0.5, 0)
    expect(counts.fixedLook).toBeCloseTo(counts.frameLook, 6)
  })

  it('releases an action exactly once when the controls change while its key is held', async () => {
    const counts = newCounts()
    t = await probeGame(counts)
    t.frames(240, 2)
    t.input.setReal('Space', true)
    t.frames(240, 5)
    // The user rebinds jump to J on the Controls screen while Space is still held.
    t.input.setControls({ ...DEFAULT_CONTROLS, actions: DEFAULT_CONTROLS.actions.map((a): Action => (a.id === 'jump' && a.kind === 'button' ? { ...a, bindings: ['KeyJ'] } : a)) })
    t.frames(240, 12)
    expect(counts).toMatchObject({ fixedPressed: 1, fixedReleased: 1, framePressed: 1, frameReleased: 1 })
    t.input.setReal('Space', false) // no second release
    t.input.setReal('KeyJ', true)
    t.frames(240, 12)
    expect(counts).toMatchObject({ fixedPressed: 2, fixedReleased: 1, framePressed: 2, frameReleased: 1 })
  })
})

describe('render interpolation at 240 Hz', () => {
  /** Records the entity's y as seen by each hook. */
  function recorder(log: { fixed: number[]; late: number[]; truth: number[] }) {
    return defineBehavior({
      name: 'Recorder',
      setup({ entity }) {
        return {
          fixedUpdate() {
            log.fixed.push(entity.position.y)
            log.truth.push(entity.body!.raw.translation().y)
          },
          lateUpdate() {
            log.late.push(entity.position.y)
          },
        }
      },
    })
  }

  it('shows a falling body smoothly every frame while fixedUpdate sees the simulation', async () => {
    const log = { fixed: [] as number[], late: [] as number[], truth: [] as number[] }
    t = await createTestGame({ entities: [{ id: 'ball', transform: { position: [0, 20, 0] }, components: { mesh: { shape: 'sphere' }, body: {}, collider: {}, behaviors: { Recorder: {} } } }] }, [
      { path: 'behaviors/Recorder.ts', exports: { default: recorder(log) } },
    ])
    t.frames(240, 8)
    log.late.length = 0
    t.frames(240, 120)
    // Every rendered frame moves: no stair-stepping at the 60 Hz rate.
    let moved = 0
    for (let i = 1; i < log.late.length; i++) if (log.late[i]! < log.late[i - 1]!) moved++
    expect(moved).toBeGreaterThanOrEqual(log.late.length - 2)
    // fixedUpdate reads the true simulation pose.
    for (let i = 0; i < log.fixed.length; i++) expect(log.fixed[i]).toBeCloseTo(log.truth[i]!, 6)
  })

  it('shows a character moved in fixedUpdate smoothly, and the camera following it in lateUpdate sees that', async () => {
    t = await createTestGame(demoScene, [
      { path: 'behaviors/PlayerController.ts', exports: { default: PlayerController } },
      { path: 'behaviors/FollowCamera.ts', exports: { default: FollowCamera } },
    ])
    const player = t.world.getEntity('player')!
    t.frames(240, 60)
    t.input.setReal('KeyW', true)
    t.frames(240, 60)
    const zs: number[] = []
    for (let i = 0; i < 60; i++) {
      t.frames(240, 1)
      zs.push(player.position.z)
    }
    t.input.setReal('KeyW', false)
    // Running at constant speed: every frame advances by about speed / 240.
    const steps = zs.slice(1).map((z, i) => zs[i]! - z)
    for (const d of steps) {
      expect(d).toBeGreaterThan(5 / 240 * 0.5)
      expect(d).toBeLessThan(5 / 240 * 1.5)
    }
  })

  it('snaps on teleports, spawns and re-enables instead of gliding', async () => {
    let teleportInFixed = false
    const Mover = defineBehavior({
      name: 'Mover',
      setup({ entity }) {
        return {
          fixedUpdate() {
            if (teleportInFixed) {
              teleportInFixed = false
              entity.body!.teleport(new Vector3(-8, 10, 0))
            }
          },
        }
      },
    })
    t = await createTestGame({ entities: [ground, { id: 'ball', transform: { position: [0, 5, 0] }, components: { mesh: { shape: 'sphere' }, body: {}, collider: {}, behaviors: { Mover: {} } } }] }, [
      { path: 'behaviors/Mover.ts', exports: { default: Mover } },
    ])
    const ball = t.world.getEntity('ball')!
    t.frames(240, 30)

    // Write the transform in "update" time (between frames): it is a teleport and shows at once.
    ball.position.set(6, 8, 0)
    t.frames(240, 1)
    expect(ball.position.x).toBeCloseTo(6, 6)
    expect(ball.position.y).toBeGreaterThan(7.9)
    t.frames(240, 6)
    expect(ball.body!.raw.translation().x).toBeCloseTo(6, 4)

    // body.teleport() inside fixedUpdate: the next shown frame is already there.
    teleportInFixed = true
    for (let i = 0; i < 6 && ball.position.x > -7.9; i++) t.frames(240, 1)
    expect(ball.position.x).toBeCloseTo(-8, 4)

    // Spawned bodies appear where they were spawned.
    const spawned: Entity = t.game.spawn({ components: { mesh: { shape: 'box' }, body: {}, collider: {} } }, { position: new Vector3(3, 12, 3) })
    t.frames(240, 1)
    expect(spawned.position.y).toBeGreaterThan(11.9)
    expect(spawned.position.x).toBeCloseTo(3, 6)

    // Disable, move, enable: no glide from the old place.
    spawned.enabled = false
    t.frames(240, 4)
    spawned.position.set(-3, 15, -3)
    spawned.enabled = true
    t.frames(240, 1)
    expect(spawned.position.x).toBeCloseTo(-3, 6)
    expect(spawned.position.y).toBeGreaterThan(14.9)
  })

  it('keeps a kinematic body moved in update exactly where game code put it', async () => {
    t = await createTestGame({ entities: [{ id: 'lift', components: { mesh: { shape: 'box' }, body: { kind: 'kinematic' }, collider: {} } }] })
    const lift = t.world.getEntity('lift')!
    for (let i = 0; i < 40; i++) {
      t.frames(240, 1)
      lift.position.y = i * 0.01
      lift.rotation.y = i * 0.02
      t.frames(240, 0)
    }
    t.frames(240, 1)
    expect(lift.position.y).toBeCloseTo(0.39, 6)
    expect(lift.rotation.y).toBeCloseTo(0.78, 6)
    // The physics body catches up at the next fixed step.
    t.frames(240, 4)
    expect(lift.position.y).toBeCloseTo(0.39, 6)
    expect(lift.body!.raw.translation().y).toBeCloseTo(0.39, 3)
  })
})

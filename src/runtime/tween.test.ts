/**
 * `game.tween`, `chain` and `parallel` in a headless game with real physics:
 * values and eases, sequencing, game time (pause, time scale, real time),
 * lifetime (destroyed objects, gone owners, scene changes, take-overs) and
 * bodies (kinematic platforms carry what stands on them; dynamic bodies are
 * held on the tween's path).
 */
import { Color, Euler, Quaternion } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { defineBehavior } from './behaviors'
import { createTestGame, type TestGame } from './testing'
import type { Entity } from './api'
import type { Tween } from './tween-api'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

function scene3d(extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    name: 'Tweens',
    entities: [
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 40] }, components: { collider: { shape: 'box' } } },
      { id: 'box', name: 'Box', components: { mesh: { shape: 'box', color: '#ffffff' } } },
      { id: 'lamp', name: 'Lamp', transform: { position: [0, 3, 0] }, components: { light: { type: 'point', color: '#ffffff', intensity: 2 } } },
      ...extra,
    ],
  }
}

async function start(extra: unknown[] = [], modules: { path: string; exports: Record<string, unknown> }[] = []) {
  t = await createTestGame(scene3d(extra), modules)
  expect(t.errors).toEqual([])
  return t
}

const entity = (id: string): Entity => t!.world.getEntity(id)!
/** Seconds of game time in one-step frames (1/60 s each). */
const run = (seconds: number) => t!.step(Math.round(seconds * 60))
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('game.tween: values', () => {
  it('moves a number with an ease, starting from where it is, and ends exactly', async () => {
    const { game } = await start()
    const box = entity('box')
    box.position.y = 1
    const tween = game.tween(box.position, { y: 3 }, { seconds: 1, ease: 'linear' })
    run(0.5)
    expect(box.position.y).toBeCloseTo(2, 5)
    expect(tween.playing).toBe(true)
    run(0.5)
    expect(box.position.y).toBe(3)
    expect(tween.finished).toBe(true)
    expect(tween.playing).toBe(false)
    expect(await tween).toBe(true)
    expect(t!.tweens.count).toBe(0)
  })

  it('takes relative targets, whole vectors, one number for every axis, and the entity itself', async () => {
    const { game } = await start()
    const box = entity('box')
    box.position.set(1, 0, 0)
    game.tween(box.position, { x: '+=2', z: '-=1' }, { seconds: 0.5 })
    game.tween(box.scale, 2, { seconds: 0.5 })
    game.tween(box, { rotation: [0, Math.PI / 2, 0] }, { seconds: 0.5 })
    run(0.5)
    expect(box.position.toArray()).toEqual([3, 0, -1])
    expect(box.scale.toArray()).toEqual([2, 2, 2])
    expect(box.rotation.y).toBeCloseTo(Math.PI / 2, 6)
  })

  it('pops in from a start value set at once, overshooting with backOut', async () => {
    const { game } = await start()
    const box = entity('box')
    game.tween(box.scale, 1, { from: 0, seconds: 0.4, ease: 'backOut' })
    // Invisible right away, not for a frame at full size.
    expect(box.scale.x).toBe(0)
    let most = 0
    for (let i = 0; i < 24; i++) {
      t!.step()
      most = Math.max(most, box.scale.x)
    }
    expect(most).toBeGreaterThan(1.05)
    expect(box.scale.x).toBe(1)
  })

  it('tweens from a start back to where a value is when only `from` names it', async () => {
    const { game } = await start()
    const box = entity('box')
    box.position.y = 2
    game.tween(box.position, {}, { from: { y: 5 }, seconds: 0.5, ease: 'linear' })
    expect(box.position.y).toBe(5)
    run(0.25)
    expect(box.position.y).toBeCloseTo(3.5, 5)
    run(0.25)
    expect(box.position.y).toBe(2)
  })

  it('tweens colors (objects and "#hex" text), light intensity, material opacity, and slerps quaternions', async () => {
    const { game } = await start()
    const box = entity('box')
    const lamp = entity('lamp')
    const material = box.mesh!.material
    game.tween(material, { color: '#ff0000', opacity: 0 }, { seconds: 0.5, ease: 'linear' })
    game.tween(lamp.light!, { intensity: 0 }, { seconds: 0.5 })
    const tinted = { tint: '#000000' }
    game.tween(tinted, { tint: '#ffffff' }, { seconds: 0.5, ease: 'linear' })
    const turn = new Quaternion().setFromEuler(new Euler(0, Math.PI / 2, 0))
    game.tween(box.quaternion, turn, { seconds: 0.5, ease: 'linear' })
    // Opacity shows only on a transparent material: switched on by itself.
    run(0.25)
    expect(material.transparent).toBe(true)
    expect(box.quaternion.angleTo(new Quaternion())).toBeCloseTo(Math.PI / 4, 4)
    expect(tinted.tint).toMatch(/^#[0-9a-f]{6}$/)
    expect(tinted.tint).not.toBe('#000000')
    run(0.25)
    expect(material.color.getHexString()).toBe('ff0000')
    expect(material.opacity).toBe(0)
    expect(lamp.light!.intensity).toBe(0)
    expect(tinted.tint).toBe('#ffffff')
    expect(box.quaternion.angleTo(turn)).toBeLessThan(1e-6)
  })

  it('animates plain objects (a score counting up) with onUpdate and onFinish', async () => {
    const { game } = await start()
    const shown = { score: 0 }
    const amounts: number[] = []
    let finished = 0
    game.tween(shown, { score: 100 }, { seconds: 0.5, ease: 'linear', onUpdate: (a) => amounts.push(a), onFinish: () => finished++ })
    run(1)
    expect(shown.score).toBe(100)
    expect(amounts.length).toBe(30)
    expect(amounts[amounts.length - 1]).toBe(1)
    expect(finished).toBe(1)
  })

  it('explains mistakes clearly and falls back on an unknown ease with a warning', async () => {
    const { game } = await start()
    const box = entity('box')
    expect(() => game.tween(box.position, { height: 2 } as never)).toThrow(/has no "height"/)
    expect(() => game.tween(box, { name: 3 } as never)).toThrow(/not a number or a color/)
    expect(() => game.tween(null as never, {} as never)).toThrow(/needs an object/)
    expect(() => game.tween(box.position, { y: 'up' } as never)).toThrow(/needs a number/)
    game.tween(box.position, { y: 1 }, { ease: 'wobbly' as never, seconds: 0.1 })
    expect(t!.warnings.join('\n')).toMatch(/no ease "wobbly"; using "smooth"/)
    run(0.2)
    expect(box.position.y).toBe(1)
  })
})

describe('game.tween: sequencing', () => {
  it('repeats, and yoyo goes there and back', async () => {
    const { game } = await start()
    const box = entity('box')
    const tween = game.tween(box.position, { y: 1 }, { seconds: 0.5, repeat: 1, yoyo: true, ease: 'linear' })
    run(0.25)
    expect(box.position.y).toBeCloseTo(0.5, 5)
    run(0.25)
    expect(box.position.y).toBeCloseTo(1, 5)
    run(0.25)
    expect(box.position.y).toBeCloseTo(0.5, 5)
    run(0.25)
    expect(box.position.y).toBe(0)
    expect(tween.finished).toBe(true)
    // Without yoyo each play starts over.
    game.tween(box.position, { x: 1 }, { seconds: 0.5, repeat: 2, ease: 'linear' })
    run(0.75)
    expect(box.position.x).toBeCloseTo(0.5, 5)
    run(0.75)
    expect(box.position.x).toBe(1)
  })

  it('loops forever until stopped, and stopping rests it where the loop starts', async () => {
    const { game } = await start()
    const box = entity('box')
    box.position.y = 1
    const bob = game.tween(box.position, { y: '+=0.5' }, { seconds: 0.5, repeat: true, yoyo: true, ease: 'sineInOut' })
    run(10.3)
    expect(bob.playing).toBe(true)
    expect(box.position.y).toBeGreaterThan(1)
    bob.stop()
    expect(box.position.y).toBeCloseTo(1, 6)
    expect(await bob).toBe(false)
  })

  it('chains steps with waits and calls, runs lists together, and repeats the whole chain', async () => {
    const { game } = await start()
    const box = entity('box')
    const log: string[] = []
    const chain = game.chain(
      [
        game.tween(box.position, { y: 1 }, { seconds: 0.5, ease: 'linear' }),
        0.25,
        () => log.push('chime'),
        [game.tween(box.position, { x: 2 }, { seconds: 0.5, ease: 'linear' }), game.tween(box.scale, 2, { seconds: 0.25, ease: 'linear' })],
        game.tween(box.position, { y: 0 }, { seconds: 0.5, ease: 'linear' }),
      ],
      { repeat: 1, onFinish: () => log.push('done') },
    )
    run(0.5)
    expect(box.position.y).toBeCloseTo(1, 5)
    run(0.25)
    expect(log).toEqual(['chime'])
    run(0.25)
    expect(box.position.x).toBeCloseTo(1, 5)
    expect(box.scale.x).toBe(2)
    expect(box.position.y).toBeCloseTo(1, 5)
    run(0.25)
    expect(box.position.x).toBe(2)
    run(0.5)
    expect(box.position.y).toBe(0)
    expect(chain.playing).toBe(true)
    // The second play starts from where the chain started.
    run(0.25)
    expect(box.position.x).toBe(0)
    expect(box.scale.x).toBe(1)
    expect(box.position.y).toBeCloseTo(0.5, 5)
    run(1.5)
    expect(log).toEqual(['chime', 'chime', 'done'])
    expect(chain.finished).toBe(true)
    expect(box.position.toArray()).toEqual([2, 0, 0])
    expect(await chain).toBe(true)
  })

  it('runs steps in parallel until the longest ends', async () => {
    const { game } = await start()
    const box = entity('box')
    const lamp = entity('lamp')
    const both = game.parallel([game.tween(box.position, { y: 1 }, { seconds: 0.25 }), game.tween(lamp.light!, { intensity: 0 }, { seconds: 0.5, delay: 0.25 })])
    run(0.5)
    expect(box.position.y).toBe(1)
    expect(both.finished).toBe(false)
    run(0.25)
    expect(lamp.light!.intensity).toBe(0)
    expect(both.finished).toBe(true)
  })

  it('a tween already running cannot be put in a chain', async () => {
    const { game } = await start()
    const tween = game.tween(entity('box').position, { y: 1 })
    t!.step()
    expect(() => game.chain([tween])).toThrow(/only one chain/)
  })

  it('delays, pauses and resumes', async () => {
    const { game } = await start()
    const box = entity('box')
    const tween = game.tween(box.position, { y: 1 }, { seconds: 0.5, delay: 0.5, ease: 'linear' })
    run(0.5)
    expect(box.position.y).toBe(0)
    run(0.25)
    expect(box.position.y).toBeCloseTo(0.5, 5)
    tween.pause()
    run(1)
    expect(box.position.y).toBeCloseTo(0.5, 5)
    tween.resume()
    run(0.25)
    expect(box.position.y).toBe(1)
  })

  it('stops at the end (default), back at the start, or here; finish() runs onFinish', async () => {
    const { game } = await start()
    const box = entity('box')
    let finished = 0
    const a = game.tween(box.position, { x: 1 }, { seconds: 1, onFinish: () => finished++ })
    const b = game.tween(box.position, { y: 1 }, { seconds: 1 })
    const c = game.tween(box.position, { z: 1 }, { seconds: 1, ease: 'linear' })
    const d = game.tween(box.scale, 3, { seconds: 1, onFinish: () => finished++ })
    run(0.5)
    a.stop()
    b.stop('start')
    c.stop('here')
    expect(box.position.x).toBe(1)
    expect(box.position.y).toBe(0)
    expect(box.position.z).toBeCloseTo(0.5, 9)
    const z = box.position.z
    expect(finished).toBe(0)
    d.finish()
    expect(box.scale.x).toBe(3)
    expect(finished).toBe(1)
    expect([await a, await b, await c, await d]).toEqual([false, false, false, true])
    // Stopped at the end is not finished (its onFinish did not run).
    expect([a.finished, b.finished, c.finished, d.finished]).toEqual([false, false, false, true])
    run(1)
    expect(box.position.toArray()).toEqual([1, 0, z])
  })

  it('a new tween of the same value takes over from where it is, without a jump', async () => {
    const { game } = await start()
    const box = entity('box')
    const open = game.tween(box.rotation, { y: 1.5 }, { seconds: 1 })
    game.tween(box.position, { x: 1 }, { seconds: 1, ease: 'linear' })
    run(0.5)
    const halfway = box.rotation.y
    const close = game.tween(box.rotation, { y: 0 }, { seconds: 1 })
    t!.step()
    expect(Math.abs(box.rotation.y - halfway)).toBeLessThan(0.05)
    expect(open.playing).toBe(false)
    expect(await open).toBe(false)
    run(1)
    expect(box.rotation.y).toBe(0)
    expect(close.finished).toBe(true)
    // The other value's tween goes on.
    expect(box.position.x).toBe(1)
  })
})

describe('game.tween: time', () => {
  it('follows game time: stands still while paused and follows time.scale; unscaled runs on real time', async () => {
    const { game } = await start()
    const box = entity('box')
    const menu = { opacity: 0 }
    game.tween(box.position, { y: 1 }, { seconds: 1, ease: 'linear' })
    game.tween(menu, { opacity: 1 }, { seconds: 1, ease: 'linear', unscaled: true })
    t!.frames(60, 31)
    const y = box.position.y
    expect(y).toBeCloseTo(0.5, 1)
    game.pause()
    t!.frames(60, 15)
    expect(box.position.y).toBe(y)
    expect(menu.opacity).toBeCloseTo(0.75, 1)
    game.resume()
    game.time.scale = 0.5
    const before = box.position.y
    t!.frames(60, 30)
    expect(box.position.y - before).toBeCloseTo(0.25, 1)
    expect(menu.opacity).toBe(1)
  })
})

describe('game.tween: lifetime', () => {
  it('is dropped with a destroyed object, never touching it again or settling', async () => {
    const { game } = await start()
    const box = entity('box')
    let settled = false
    let finished = false
    const tween = game.tween(box.position, { y: 2 }, { seconds: 1, onFinish: () => (finished = true) })
    void tween.then(() => (settled = true))
    run(0.25)
    box.destroy()
    run(1)
    await flush()
    expect(t!.tweens.count).toBe(0)
    expect(settled).toBe(false)
    expect(finished).toBe(false)
    expect(t!.errors).toEqual([])
  })

  it('when the behavior that made it is destroyed, the values it changed go to their end', async () => {
    const Opener = defineBehavior({
      name: 'Opener',
      params: {},
      setup({ game }) {
        const gate = game.findByName('Box')!
        game.tween(gate.position, { y: 3 }, { seconds: 2 })
        return {}
      },
    })
    const { game } = await start([{ id: 'switch', name: 'Switch', components: { behaviors: { Opener: {} } } }], [{ path: 'behaviors/Opener.ts', exports: { default: Opener } }])
    void game
    run(0.5)
    expect(entity('box').position.y).toBeGreaterThan(0)
    expect(entity('box').position.y).toBeLessThan(3)
    entity('switch').destroy()
    t!.step()
    expect(entity('box').position.y).toBe(3)
    expect(t!.tweens.count).toBe(0)
  })

  it('tweens of the old scene stop when the scene changes', async () => {
    const { game } = await start()
    game.tween(entity('box').position, { y: 2 }, { seconds: 5, repeat: true })
    expect(t!.tweens.count).toBe(1)
    await game.loadScene('scenes/main.scene.json')
    t!.step()
    expect(t!.tweens.count).toBe(0)
    expect(entity('box').position.y).toBe(0)
  })
})

describe('game.tween: bodies', () => {
  const lift = (kind: string, at: [number, number, number] = [0, 0.25, 0]) => ({
    id: 'lift',
    name: 'Lift',
    transform: { position: at, scale: [3, 0.5, 3] },
    components: { mesh: { shape: 'box' }, body: { kind }, collider: { shape: 'box' } },
  })
  const crate = { id: 'crate', name: 'Crate', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic', mass: 1 }, collider: { shape: 'box' } } }

  it('a kinematic platform tweened up carries a crate standing on it, moving smoothly through its steps', async () => {
    const { game } = await start([lift('kinematic'), crate])
    run(1)
    const platform = entity('lift')
    const box = entity('crate')
    const gap = box.position.y - platform.position.y
    expect(gap).toBeCloseTo(0.75, 1)
    const up = game.tween(platform.position, { y: '+=3' }, { seconds: 2, ease: 'sineInOut' })
    let fastest = 0
    for (let i = 0; i < 120; i++) {
      t!.step()
      fastest = Math.max(fastest, platform.body!.velocity.y)
      expect(box.position.y - platform.position.y).toBeGreaterThan(gap - 0.1)
    }
    expect(up.finished).toBe(true)
    expect(platform.position.y).toBe(3.25)
    // Physics knew it moved (riders get its speed), not a teleport every frame.
    expect(fastest).toBeGreaterThan(1.5)
    run(1)
    expect(box.position.y - platform.position.y).toBeCloseTo(gap, 1)
    expect(platform.body!.kind).toBe('kinematic')
  })

  it('at high refresh rates a tweened platform is drawn between physics steps, like the crate on it', async () => {
    const { game } = await start([lift('kinematic'), crate])
    run(1)
    const platform = entity('lift')
    const box = entity('crate')
    const gap = box.position.y - platform.position.y
    game.tween(platform.position, { y: '+=2' }, { seconds: 1, ease: 'linear' })
    const ys: number[] = []
    for (let i = 0; i < 144; i++) {
      t!.frames(144, 1)
      ys.push(platform.position.y)
      // Drawn together: the crate doesn't shake against the platform.
      expect(box.position.y - platform.position.y).toBeCloseTo(gap, 1)
    }
    // Every frame moves it on (no stalls on frames without a physics step).
    let stalls = 0
    for (let i = 1; i < 130; i++) if (ys[i]! - ys[i - 1]! < 1e-6) stalls++
    expect(stalls).toBeLessThan(3)
  })

  it('a 2D character rides a platform a tween moves sideways', async () => {
    t = await createTestGame({
      format: 'foliage.scene',
      name: '2D',
      mode: '2d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 1] }, components: { collider: { shape: 'box' } } },
        { id: 'lift', name: 'Lift', transform: { position: [5, 1, 0], scale: [2, 0.3, 1] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'box' } } },
        { id: 'player', name: 'Player', transform: { position: [5, 1.2, 0] }, components: { sprite: { image: 'builtin:sprout', animation: 'idle' }, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, tags: ['player'], behaviors: { PlatformerCharacter: {} } } },
      ],
    })
    expect(t.errors).toEqual([])
    const player = entity('player')
    const platform = entity('lift')
    t.step(20)
    const offset = player.position.x - platform.position.x
    t.game.tween(platform.position, { x: '+=4' }, { seconds: 2, yoyo: true, repeat: 1 })
    t.step(60)
    expect(platform.position.x).toBeGreaterThan(6.5)
    expect(player.position.x - platform.position.x).toBeCloseTo(offset, 1)
    t.step(60)
    expect(platform.position.x).toBeCloseTo(9, 5)
    expect(player.position.x - platform.position.x).toBeCloseTo(offset, 1)
    expect(player.position.y).toBeGreaterThan(1)
    // And back (yoyo), still riding.
    t.step(120)
    expect(platform.position.x).toBeCloseTo(5, 5)
    expect(player.position.x - platform.position.x).toBeCloseTo(offset, 1)
  })

  it('a dynamic body is held on the tween’s path (pushing what it meets) and falls freely again after', async () => {
    const { game } = await start([crate])
    run(1)
    const box = entity('crate')
    expect(box.body!.kind).toBe('dynamic')
    const lift = game.tween(box.position, { y: 3 }, { seconds: 1, ease: 'linear' })
    run(0.5)
    expect(box.body!.kind).toBe('kinematic')
    expect(box.position.y).toBeCloseTo(0.5 + 2.5 / 2, 1)
    run(0.5)
    expect(lift.finished).toBe(true)
    // It reached the top in the step it was let go, then moved on with its speed for that step.
    expect(box.position.y).toBeCloseTo(3, 1)
    expect(box.body!.kind).toBe('dynamic')
    // It leaves with the speed it was moving at, then falls back to the ground.
    expect(box.body!.velocity.y).toBeGreaterThan(1)
    run(2)
    expect(box.position.y).toBeCloseTo(0.5, 1)
  })

  it('a static body (collider only) swung by a tween is moved as kinematic and is static again after', async () => {
    const { game } = await start([{ id: 'door', name: 'Door', transform: { position: [3, 1, 0], scale: [1, 2, 0.2] }, components: { collider: { shape: 'box' } } }])
    const door = entity('door')
    expect(door.body!.kind).toBe('static')
    const swing = game.tween(door.rotation, { y: Math.PI / 2 }, { seconds: 0.5 })
    t!.step()
    expect(door.body!.kind).toBe('kinematic')
    run(0.6)
    expect(swing.finished).toBe(true)
    expect(door.body!.kind).toBe('static')
    expect(door.rotation.y).toBeCloseTo(Math.PI / 2, 6)
    // The collider turned with it.
    const hit = t!.physics.raycast(new (door.position.constructor as any)(3, 1, -3), new (door.position.constructor as any)(0, 0, 1), 10)
    expect(hit?.distance).toBeGreaterThan(2)
  })
})

describe('game.tween: frame cost', () => {
  it('advancing many tweens does not allocate per frame for numbers, vectors, colors and quaternions', async () => {
    const { game } = await start()
    const targets = Array.from({ length: 200 }, () => ({ v: 0, c: new Color(), q: new Quaternion() }))
    const tweens: Tween[] = []
    for (const target of targets) {
      tweens.push(game.tween(target, { v: 1, c: '#ff8800', q: new Quaternion(0, 1, 0, 0) }, { seconds: 100, repeat: true, yoyo: true }))
    }
    // Warm up (the first frames compile the code), then the least growth of a few rounds (a collection may run in one).
    for (let i = 0; i < 1000; i++) t!.tweens.frame(1 / 60, 1 / 60)
    let least = Infinity
    for (let round = 0; round < 4; round++) {
      const before = process.memoryUsage().heapUsed
      for (let i = 0; i < 1000; i++) t!.tweens.frame(1 / 60, 1 / 60)
      least = Math.min(least, process.memoryUsage().heapUsed - before)
    }
    // 1000 frames x 200 tweens: even 16 bytes per tween per frame would be 3.2 MB.
    expect(least).toBeLessThan(1_000_000)
    expect(targets[0]!.v).toBeGreaterThan(0)
    expect(tweens.every((tween) => tween.playing)).toBe(true)
  })
})

describe('the built-in Door moves with tweens', () => {
  const door = (how: string) => ({ id: 'door', name: 'Door', transform: { position: [3, 1, 0], scale: [1, 2, 0.2] }, components: { mesh: { shape: 'box' }, collider: { shape: 'box' }, behaviors: { Door: { opensWith: 'link', how } } } })
  type DoorApi = { open(): void; close(): void; opened: boolean }

  it('sinks open in about half a second and is a plain static wall again after', async () => {
    await start([door('slide')])
    const gate = entity('door')
    const api = gate.get('Door') as unknown as DoorApi
    api.open()
    run(0.2)
    expect(gate.position.y).toBeLessThan(1)
    expect(gate.position.y).toBeGreaterThan(1 - 2 * 0.98)
    run(0.3)
    expect(gate.position.y).toBeCloseTo(1 - 2 * 0.98, 6)
    expect(gate.body!.kind).toBe('static')
    api.close()
    run(0.5)
    expect(gate.position.y).toBeCloseTo(1, 6)
  })

  it('turning back half-way goes on from where it is, without a jump', async () => {
    await start([door('swing')])
    const gate = entity('door')
    const api = gate.get('Door') as unknown as DoorApi
    api.open()
    run(0.2)
    const half = gate.rotation.y
    expect(half).toBeGreaterThan(0.2)
    api.close()
    let most = 0
    let previous = half
    for (let i = 0; i < 40; i++) {
      t!.step()
      most = Math.max(most, Math.abs(gate.rotation.y - previous))
      previous = gate.rotation.y
    }
    expect(most).toBeLessThan(0.15)
    expect(gate.rotation.y).toBeCloseTo(0, 6)
  })

  it('fades a mesh door (and makes its material transparent by itself)', async () => {
    await start([door('fade')])
    const gate = entity('door')
    ;(gate.get('Door') as unknown as DoorApi).open()
    run(0.5)
    expect(gate.mesh!.material.transparent).toBe(true)
    expect(gate.mesh!.material.opacity).toBe(0)
  })
})

describe('game.tween: riders on other setups', () => {
  // 3D characters are lifted by platforms but not carried sideways yet (the same with MovingPlatform): up and down here.
  it('a third-person hero rides a platform a tween lifts and lowers (3D), as on MovingPlatform', async () => {
    t = await createTestGame({
      format: 'foliage.scene',
      name: 'Lift 3D',
      mode: '3d',
      gravity: [0, -9.81, 0],
      entities: [
        { id: 'cam', name: 'Camera', transform: { position: [0, 5, 10] }, components: { camera: { projection: 'perspective', fov: 60 } } },
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0] }, components: { body: { kind: 'static' }, collider: { shape: 'box', size: [100, 1, 100] } } },
        { id: 'lift', name: 'Lift', transform: { position: [0, 0.15, 0] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'box', size: [4, 0.3, 4] } } },
        { id: 'hero', name: 'Hero', transform: { position: [0, 0.35, 0] }, components: { body: { kind: 'kinematic' }, collider: { shape: 'capsule', size: [0.6, 1.8, 0.6], offset: [0, 0.9, 0] }, behaviors: { ThirdPersonCharacter: { footsteps: false } } } },
      ],
    })
    expect(t.errors).toEqual([])
    t.step(30)
    const hero = entity('hero')
    const platform = entity('lift')
    const feet = hero.position.y - platform.position.y
    t.game.tween(platform.position, { y: '+=2' }, { seconds: 1.5, yoyo: true, repeat: 1 })
    t.step(90)
    expect(platform.position.y).toBeCloseTo(2.15, 6)
    expect(hero.position.y - platform.position.y).toBeCloseTo(feet, 1)
    t.step(110)
    expect(platform.position.y).toBeCloseTo(0.15, 6)
    expect(hero.position.y - platform.position.y).toBeCloseTo(feet, 1)
  })

  it('works in a top-down 2D scene without gravity (a sliding block)', async () => {
    t = await createTestGame({
      format: 'foliage.scene',
      name: 'Top-down',
      mode: '2d',
      gravity: [0, 0, 0],
      entities: [{ id: 'block', name: 'Block', transform: { position: [0, 0, 0] }, components: { sprite: { image: 'builtin:sprout' }, body: { kind: 'kinematic' }, collider: { shape: 'box' } } }],
    })
    const block = entity('block')
    t.game.tween(block.position, { x: 2, y: 1 }, { seconds: 0.5, ease: 'quadOut' })
    t.game.tween(block.sprite!, { opacity: 0.5 }, { seconds: 0.5 })
    t.step(30)
    expect(block.position.x).toBe(2)
    expect(block.position.y).toBe(1)
    expect(block.sprite!.opacity).toBe(0.5)
  })
})

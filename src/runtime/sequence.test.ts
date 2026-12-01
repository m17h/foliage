/**
 * Sequences in a headless game with real physics: values over time, cues
 * (sounds, animations, actions, events), play / pause / stop / seek / loop /
 * skip, waits, the camera and the fade, bodies moved in the physics steps
 * (riders carried, dynamic bodies held), missing objects, and the Sequence
 * behavior (play on start, links, once, holding the player).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTestGame, type TestGame } from './testing'
import type { Entity } from './api'
import { onEvent } from './gameplay/kit'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const ground = { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [40, 1, 40] }, components: { collider: { shape: 'box' } } }

function scene(entities: unknown[], extra: Record<string, unknown> = {}) {
  return { format: 'foliage.scene', name: 'Sequences', entities: [ground, ...entities], ...extra }
}

function seqObject(sequence: unknown, behaviors?: Record<string, unknown>, links?: unknown[]) {
  return { id: 'cut', name: 'Door opens', components: { sequence, ...(behaviors ? { behaviors } : {}), ...(links ? { links } : {}) } }
}

async function start(entities: unknown[], extra?: Record<string, unknown>) {
  t = await createTestGame(scene(entities, extra))
  expect(t.errors).toEqual([])
  return t
}

const entity = (id: string): Entity => t!.world.getEntity(id)!
/** Seconds of game time in one-step frames (1/60 s each). */
const run = (seconds: number) => t!.step(Math.round(seconds * 60))
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const doorEntity = { id: 'door', name: 'Door', transform: { position: [2, 1, 0] }, components: { mesh: { shape: 'box' } } }
const doorSequence = {
  length: 2,
  tracks: [
    { target: 'door', property: 'rotation', keys: [{ time: 1, value: [0, 90, 0], ease: 'linear' }] },
    { target: 'door', property: 'sound', keys: [{ time: 0, sound: 'builtin:door' }, { time: 1.5, sound: 'builtin:thud', volume: 0.5 }] },
  ],
}

describe('game.sequence: playing', () => {
  it('changes values over time from where they were, plays cues once, fires started and finished', async () => {
    const { game } = await start([doorEntity, seqObject(doorSequence)])
    const sounds = vi.spyOn(game.sound, 'play')
    const heard: string[] = []
    onEvent(entity('cut'), '*', (e: { event: string }) => heard.push(e.event))
    const player = game.sequence('cut')!
    expect(player.length).toBe(2)
    const done = player.play()
    run(0.5)
    expect(entity('door').rotation.y).toBeCloseTo(Math.PI / 4, 1)
    expect(sounds).toHaveBeenCalledTimes(1)
    expect(sounds.mock.calls[0]![0]).toBe('builtin:door')
    run(1.1)
    expect(entity('door').rotation.y).toBeCloseTo(Math.PI / 2, 5)
    expect(sounds).toHaveBeenCalledTimes(2)
    expect(sounds.mock.calls[1]![1]).toMatchObject({ volume: 0.5 })
    run(0.5)
    expect(player.finished).toBe(true)
    expect(await done).toBe(true)
    expect(heard).toEqual(['started', 'finished'])
    // Playing again starts over from where things are now (open stays open: nothing to do).
    void player.play()
    run(0.5)
    expect(entity('door').rotation.y).toBeCloseTo(Math.PI / 2, 5)
  })

  it('pauses, stops here / at the start / at the end, and seeks', async () => {
    const { game } = await start([doorEntity, seqObject(doorSequence)])
    const player = game.sequence('Door opens')! // by name works too
    const done = player.play()
    run(0.5)
    player.pause()
    const y = entity('door').rotation.y
    run(0.5)
    expect(entity('door').rotation.y).toBe(y)
    void player.play()
    run(0.25)
    expect(entity('door').rotation.y).toBeGreaterThan(y)
    player.stop('start')
    expect(entity('door').rotation.y).toBeCloseTo(0, 6)
    expect(await done).toBe(false)
    void player.play()
    run(0.3)
    player.stop('end')
    expect(entity('door').rotation.y).toBeCloseTo(Math.PI / 2, 6)
    player.seek(0.5)
    expect(entity('door').rotation.y).toBeCloseTo(Math.PI / 4, 3)
    expect(player.time).toBe(0.5)
  })

  it('loops, playing its cues every time round', async () => {
    const blink = { loop: true, length: 1, tracks: [
      { target: 'lamp', property: 'light.intensity', keys: [{ time: 0, value: 0 }, { time: 0.5, value: 4, ease: 'linear' }, { time: 1, value: 0, ease: 'linear' }] },
      { property: 'action', keys: [{ time: 0.25, event: 'flicker' }] },
    ] }
    const { game } = await start([{ id: 'lamp', name: 'Lamp', components: { light: { kind: 'point', intensity: 1 } } }, seqObject(blink)])
    let flickers = 0
    game.events.on('flicker', () => flickers++)
    void game.sequence('cut')!.play()
    run(0.5)
    expect(entity('lamp').light!.intensity).toBeCloseTo(4, 1)
    run(2.5)
    expect(flickers).toBe(3)
    expect(game.sequence('cut')!.playing).toBe(true)
  })

  it('waits for a button, or for an event, before going on', async () => {
    const waits = { length: 2, tracks: [
      { property: 'wait', keys: [{ time: 0.5, press: 'interact' }, { time: 1, event: 'door-done' }] },
      { target: 'door', property: 'position', keys: [{ time: 0, value: [2, 1, 0] }, { time: 2, value: [2, 3, 0], ease: 'linear' }] },
    ] }
    const { game } = await start([doorEntity, seqObject(waits)])
    const player = game.sequence('cut')!
    void player.play()
    run(1)
    expect(player.waiting).toBe(true)
    expect(player.time).toBeCloseTo(0.5, 5)
    expect(entity('door').position.y).toBeCloseTo(1.5, 2)
    t!.input.applySynthetic([{ kind: 'action', id: 'interact', value: true }])
    run(0.1)
    t!.input.applySynthetic([{ kind: 'action', id: 'interact', value: false }])
    run(1)
    expect(player.time).toBeCloseTo(1, 5)
    expect(player.waiting).toBe(true)
    game.events.emit('door-done')
    run(1.2)
    expect(player.finished).toBe(true)
    expect(entity('door').position.y).toBeCloseTo(3, 5)
  })

  it('skips to the end: values end up there and actions still happen, sounds don’t', async () => {
    const seq = { length: 3, tracks: [
      { target: 'door', property: 'position', keys: [{ time: 3, value: [2, 4, 0] }] },
      { property: 'action', keys: [{ time: 2, do: 'disable', target: 'wall' }] },
      { property: 'sound', keys: [{ time: 2.5, sound: 'builtin:coin' }] },
    ] }
    const { game } = await start([doorEntity, { id: 'wall', name: 'Wall', components: { mesh: { shape: 'box' } } }, seqObject(seq)])
    const sounds = vi.spyOn(game.sound, 'play')
    const heard: string[] = []
    onEvent(entity('cut'), '*', (e: { event: string }) => heard.push(e.event))
    const player = game.sequence('cut')!
    const done = player.play()
    run(0.5)
    player.skip()
    expect(entity('door').position.y).toBe(4)
    expect(entity('wall').enabled).toBe(false)
    expect(sounds).not.toHaveBeenCalled()
    expect(heard).toEqual(['started', 'skipped', 'finished'])
    expect(await done).toBe(true)
  })

  it('shows and hides, fades the screen and clears the fade at the end', async () => {
    const seq = { length: 1, tracks: [
      { target: 'door', property: 'visible', keys: [{ time: 0.5, value: false }] },
      { property: 'fade', color: '#ffffff', keys: [{ time: 0.5, value: 1, ease: 'linear' }, { time: 1, value: 0, ease: 'linear' }] },
    ] }
    const { game, sequences } = await start([doorEntity, seqObject(seq)])
    void game.sequence('cut')!.play()
    run(0.25)
    expect(sequences.fadeAmount).toBeCloseTo(0.5, 1)
    expect(sequences.fadeColor).toBe('#ffffff')
    expect(entity('door').object3D.visible).toBe(true)
    run(0.3)
    expect(entity('door').object3D.visible).toBe(false)
    run(0.6)
    expect(sequences.fadeAmount).toBe(0)
  })
})

describe('game.sequence: the camera', () => {
  const cams = [
    { id: 'main', name: 'Main camera', transform: { position: [0, 2, 10] }, components: { camera: {} } },
    { id: 'shot', name: 'Shot', transform: { position: [5, 5, 5] }, components: { camera: {} } },
    { id: 'route', name: 'Route', transform: { position: [0, 3, 0] }, components: { path: { points: [[0, 0, 0], [10, 0, 0]] } } },
    doorEntity,
  ]

  it('cuts to a camera object and gives the view back to the game camera at the end', async () => {
    const seq = { length: 2, tracks: [{ property: 'camera', keys: [{ time: 0.5, camera: 'shot', lookAt: 'door' }] }] }
    const { game } = await start([...cams, seqObject(seq)])
    expect(game.camera).toBe(entity('main').camera)
    void game.sequence('cut')!.play()
    run(0.25)
    expect(game.camera).toBe(entity('main').camera)
    run(0.5)
    expect(game.camera).toBe(entity('shot').camera)
    // Turned to the door: its forward points at it.
    const forward = entity('shot').getForward()
    const toDoor = entity('door').getWorldPosition().sub(entity('shot').getWorldPosition()).normalize()
    expect(forward.dot(toDoor)).toBeGreaterThan(0.99)
    run(1.5)
    expect(game.camera).toBe(entity('main').camera)
  })

  it('moves the game camera along a Path (with an ease) and puts it back after', async () => {
    const seq = { length: 3, tracks: [{ property: 'camera', keys: [{ time: 0, follow: 'route', seconds: 2, ease: 'linear' }, { time: 3, camera: 'game' }] }] }
    const { game } = await start([...cams, seqObject(seq)])
    const main = entity('main')
    void game.sequence('cut')!.play()
    run(1)
    expect(main.position.x).toBeCloseTo(5, 1)
    expect(main.position.y).toBeCloseTo(3, 5)
    run(1.2)
    expect(main.position.x).toBeCloseTo(10, 5)
    run(1)
    expect(main.position.toArray()).toEqual([0, 2, 10])
  })

  it('in 2D, travels the path on the plane and keeps the camera’s depth', async () => {
    t = await createTestGame({ format: 'foliage.scene', name: '2D', mode: '2d', entities: [
      { id: 'main', name: 'Camera', transform: { position: [0, 0, 10] }, components: { camera: { projection: 'orthographic' } } },
      { id: 'route', name: 'Route', components: { path: { points: [[0, 0], [8, 4]] } } },
      seqObject({ length: 1, tracks: [{ property: 'camera', keys: [{ time: 0, follow: 'route', ease: 'linear' }] }] }),
    ] })
    void t.game.sequence('cut')!.play()
    run(0.5)
    expect(entity('main').position.x).toBeCloseTo(4, 1)
    expect(entity('main').position.y).toBeCloseTo(2, 1)
    expect(entity('main').position.z).toBe(10)
  })
})

describe('game.sequence: bodies', () => {
  const lift = (kind: string) => ({ id: 'lift', name: 'Lift', transform: { position: [0, 0.25, 0], scale: [3, 0.5, 3] }, components: { mesh: { shape: 'box' }, body: { kind }, collider: { shape: 'box' } } })
  const crate = { id: 'crate', name: 'Crate', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'box' }, body: { kind: 'dynamic', mass: 1 }, collider: { shape: 'box' } } }
  const up = { length: 2, tracks: [{ target: 'lift', property: 'position', keys: [{ time: 2, value: [0, 3.25, 0], ease: 'sineInOut' }] }] }

  it('a kinematic platform raised by a sequence carries a crate standing on it, moved in the physics steps', async () => {
    const { game } = await start([lift('kinematic'), crate, seqObject(up)])
    run(1)
    const platform = entity('lift')
    const box = entity('crate')
    const gap = box.position.y - platform.position.y
    void game.sequence('cut')!.play()
    let fastest = 0
    for (let i = 0; i < 125; i++) {
      t!.step()
      fastest = Math.max(fastest, platform.body!.velocity.y)
      expect(box.position.y - platform.position.y).toBeGreaterThan(gap - 0.1)
    }
    expect(platform.position.y).toBeCloseTo(3.25, 5)
    expect(fastest).toBeGreaterThan(1.5)
    expect(game.sequence('cut')!.finished).toBe(true)
    run(1)
    expect(box.position.y - platform.position.y).toBeCloseTo(gap, 1)
  })

  it('at high refresh rates the platform is drawn smoothly with its rider', async () => {
    const { game } = await start([lift('kinematic'), crate, seqObject(up)])
    run(1)
    const platform = entity('lift')
    const box = entity('crate')
    const gap = box.position.y - platform.position.y
    void game.sequence('cut')!.play()
    for (let i = 0; i < 200; i++) {
      t!.frames(144, 1)
      expect(box.position.y - platform.position.y).toBeCloseTo(gap, 1)
    }
  })

  it('a dynamic body is held on the sequence’s path and falls freely again after', async () => {
    const seq = { length: 1, tracks: [{ target: 'crate', property: 'position', keys: [{ time: 1, value: [0, 5, 0], ease: 'linear' }] }] }
    const { game } = await start([crate, seqObject(seq)])
    run(0.5)
    void game.sequence('cut')!.play()
    run(0.5)
    expect(entity('crate').body!.kind).toBe('kinematic')
    run(0.6)
    expect(entity('crate').body!.kind).toBe('dynamic')
    const y = entity('crate').position.y
    expect(y).toBeGreaterThan(4.5)
    run(1)
    expect(entity('crate').position.y).toBeLessThan(y - 1)
  })

  it('takes a value over from a tween changing it', async () => {
    const { game } = await start([doorEntity, seqObject(doorSequence)])
    const tween = game.tween(entity('door').rotation, { y: -2 }, { seconds: 5 })
    run(0.2)
    void game.sequence('cut')!.play()
    run(1.2)
    expect(entity('door').rotation.y).toBeCloseTo(Math.PI / 2, 5)
    expect(tween.playing).toBe(false)
  })
})

describe('game.sequence: missing and broken things', () => {
  it('skips a track whose object is missing (one warning) and plays the rest', async () => {
    const seq = { length: 1, tracks: [
      { target: 'gone', property: 'position', keys: [{ time: 1, value: [0, 1, 0] }] },
      { target: 'door', property: 'scale', keys: [{ time: 1, value: 2, ease: 'linear' }] },
      { property: 'camera', keys: [{ time: 0, camera: 'door' }] },
    ] }
    const { game, warnings } = await start([doorEntity, seqObject(seq)])
    const done = game.sequence('cut')!.play()
    run(1.2)
    expect(await done).toBe(true)
    expect(entity('door').scale.x).toBeCloseTo(2, 5)
    expect(warnings.filter((w) => w.includes('"gone"'))).toHaveLength(1)
    expect(warnings.some((w) => w.includes('not an object with a camera'))).toBe(true)
  })

  it('finds its objects by id, so renaming them changes nothing', async () => {
    const { game } = await start([doorEntity, seqObject(doorSequence)])
    entity('door').name = 'Big gate'
    void game.sequence('cut')!.play()
    run(1.2)
    expect(entity('door').rotation.y).toBeCloseTo(Math.PI / 2, 5)
  })

  it('an object without a sequence gives null; a destroyed target or sequence object ends quietly', async () => {
    const { game } = await start([doorEntity, seqObject(doorSequence)])
    expect(game.sequence('door')).toBeNull()
    expect(game.sequence('nobody')).toBeNull()
    const done = game.sequence('cut')!.play()
    run(0.2)
    entity('door').destroy()
    run(0.2)
    entity('cut').destroy()
    run(0.2)
    expect(await done).toBe(false)
  })

  it('stops with the scene', async () => {
    const { game } = await start([doorEntity, seqObject(doorSequence)])
    const done = game.sequence('cut')!.play()
    run(0.2)
    await game.loadScene('scenes/main.scene.json')
    await flush()
    expect(await done).toBe(false)
    run(0.5)
    expect(entity('door').rotation.y).toBe(0)
  })
})

describe('the Sequence behavior', () => {
  it('plays when the scene starts and holds the player still while it plays', async () => {
    const seq = { length: 1, tracks: [{ target: 'door', property: 'position', keys: [{ time: 1, value: [2, 2, 0], ease: 'linear' }] }] }
    const player = { id: 'hero', name: 'Hero', transform: { position: [0, 1, 0] }, components: { tags: ['player'], behaviors: { ThirdPersonCharacter: {} } } }
    const { game } = await start([doorEntity, player, seqObject(seq, { Sequence: { playOnStart: true, holdPlayer: true } })])
    const held = vi.fn()
    const hero = entity('hero').get('ThirdPersonCharacter') as { setInputEnabled?: (on: boolean) => void }
    const original = hero.setInputEnabled?.bind(hero)
    hero.setInputEnabled = (on: boolean) => {
      held(on)
      original?.(on)
    }
    run(0.5)
    expect(game.sequence('cut')!.playing).toBe(true)
    expect(held).toHaveBeenCalledWith(false)
    run(0.7)
    expect(entity('door').position.y).toBeCloseTo(2, 5)
    expect(held).toHaveBeenLastCalledWith(true)
  })

  it('plays from a link and goes on with its own links when it ends; "once" plays only the first time', async () => {
    const seq = { length: 0.5, tracks: [{ target: 'door', property: 'position', keys: [{ time: 0.5, value: [2, 2, 0], ease: 'linear' }] }] }
    const { game } = await start([
      doorEntity,
      { id: 'wall', name: 'Wall', components: { mesh: { shape: 'box' } } },
      { id: 'lever', name: 'Lever', components: { collider: { shape: 'box' }, behaviors: { Switch: {} }, links: [{ when: 'on', do: 'play', target: 'cut' }] } },
      seqObject(seq, { Sequence: { once: true } }, [{ when: 'finished', do: 'disable', target: 'wall' }]),
    ])
    const lever = entity('lever').get('Switch') as { toggle?: () => void; turnOn?: () => void; set?: (on: boolean) => void }
    ;(lever.turnOn ?? lever.toggle)!.call(lever)
    run(0.7)
    expect(entity('door').position.y).toBeCloseTo(2, 5)
    expect(entity('wall').enabled).toBe(false)
    entity('door').position.y = 1
    game.sequence('cut')!.stop()
    const api = entity('cut').get('Sequence') as { play(): void; playing: boolean }
    api.play()
    run(0.7)
    expect(entity('door').position.y).toBe(1)
  })
})

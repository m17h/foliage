/**
 * ↑ / W jump in side view (PlatformerCharacter "↑ jumps too", on for new heroes), played headlessly:
 * they jump (higher while held), still climb ladders, go into exits and closed doors, never jump from
 * the stick, follow remapped controls, and do nothing for heroes made before (the setting is off).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONTROLS } from '@shared/controls'
import { NEW_BEHAVIOR_SETTINGS, newBehaviorSettings } from '@shared/gameplay/kit-defaults'
import { createTestGame, type TestGame } from './testing'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }
const HERO = { shape: 'capsule', size: [0.5, 1.5, 0.5], offset: [0, 0.76, 0] }
const box = (id: string, x0: number, y0: number, x1: number, y1: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  transform: { position: [(x0 + x1) / 2, (y0 + y1) / 2, 0], scale: [x1 - x0, y1 - y0, 1] },
  components: { collider: { shape: 'box' }, ...extra },
})

function scene(player: Record<string, unknown>, extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    name: 'Up',
    mode: '2d',
    gravity: [0, -9.81, 0],
    entities: [
      box('ground', -40, -1, 40, 0),
      { id: 'player', name: 'Player', transform: { position: [0, 0.02, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: HERO, tags: ['player'], behaviors: { PlatformerCharacter: { footsteps: false, ...player }, Health: { max: 99 } } } },
      ...extra,
    ],
  }
}
const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])

/** Highest the hero gets while `code` is held for `hold` steps (then let go). */
function peakWith(code: string, hold: number): number {
  const p = t!.world.getEntity('player')!
  const y0 = p.position.y
  let peak = y0
  key(code, true)
  for (let i = 0; i < 90; i++) {
    if (i === hold) key(code, false)
    t!.step(1)
    peak = Math.max(peak, p.position.y)
  }
  key(code, false)
  t!.step(30)
  return peak - y0
}

describe('↑ / W jump in side view', () => {
  it('new side-view heroes get it; the behavior default stays off, so heroes made before keep their controls', () => {
    expect(NEW_BEHAVIOR_SETTINGS.PlatformerCharacter).toEqual({ upJumps: true })
    expect(newBehaviorSettings('PlatformerCharacter', { runSpeed: 7 })).toEqual({ upJumps: true, runSpeed: 7 })
    expect(newBehaviorSettings('PlatformerCharacter', { upJumps: false })).toEqual({ upJumps: false })
    // Nothing global changes: W and ↑ stay Move's up keys, Jump stays Space and A (top-down, 3D and ladders unchanged).
    expect(DEFAULT_CONTROLS.actions.find((a) => a.id === 'jump')).toMatchObject({ bindings: ['Space', 'GamepadA'] })
  })

  it('↑ and W jump like Space: a tap hops, held goes higher', async () => {
    t = await createTestGame(scene({ upJumps: true }))
    t.step(10)
    const space = { tap: peakWith('Space', 3), hold: peakWith('Space', 40) }
    const up = { tap: peakWith('ArrowUp', 3), hold: peakWith('ArrowUp', 40) }
    const w = { tap: peakWith('KeyW', 3), hold: peakWith('KeyW', 40) }
    expect(space.hold).toBeGreaterThan(2.5)
    expect(space.tap).toBeLessThan(space.hold * 0.7)
    for (const v of [up, w]) {
      expect(v.tap).toBeCloseTo(space.tap, 1)
      expect(v.hold).toBeCloseTo(space.hold, 1)
    }
  })

  it('off (heroes made before): ↑ does not jump', async () => {
    t = await createTestGame(scene({}))
    t.step(10)
    expect(peakWith('ArrowUp', 40)).toBeLessThan(0.05)
    expect(peakWith('Space', 40)).toBeGreaterThan(2.5)
  })

  it('on a ladder ↑ climbs (no jump off the ladder), and Space still jumps off it', async () => {
    t = await createTestGame(scene({ upJumps: true }, [{ id: 'ladder', name: 'Ladder', transform: { position: [2, 2, 0], scale: [0.6, 4, 1] }, components: { collider: { shape: 'box', trigger: true }, behaviors: { Ladder: {} } } }]))
    const p = t.world.getEntity('player')!
    const api = p.get('PlatformerCharacter') as unknown as { state: string; on(e: string, f: () => void): () => void }
    let jumps = 0
    api.on('jump', () => jumps++)
    p.position.x = 2
    t.step(10)
    key('ArrowUp', true)
    t.step(30)
    expect(api.state).toBe('climb')
    expect(jumps).toBe(0)
    const y = p.position.y
    expect(y).toBeGreaterThan(1)
    // Let go and press again while on it: still climbing, not jumping.
    key('ArrowUp', false)
    t.step(2)
    key('ArrowUp', true)
    t.step(10)
    expect(api.state).toBe('climb')
    expect(jumps).toBe(0)
    expect(p.position.y).toBeGreaterThan(y)
    key('ArrowUp', false)
    key('Space', true)
    t.step(3)
    key('Space', false)
    expect(api.state).not.toBe('climb')
  })

  it('in front of an exit ↑ goes in instead of jumping; a closed door opens; an open door lets it jump', async () => {
    t = await createTestGame(
      scene({ upJumps: true }, [
        box('exit', 1, 0, 2, 2, { collider: { shape: 'box', trigger: true }, behaviors: { Teleport: { on: 'use', finish: true, finishText: '', restartAfter: 0 } } }),
        box('door', -2.2, 0, -1.8, 2.5, { body: { kind: 'kinematic' }, behaviors: { Door: { closesAfter: 0 } } }),
      ]),
    )
    const p = t.world.getEntity('player')!
    const api = p.get('PlatformerCharacter') as unknown as { on(e: string, f: () => void): () => void }
    let jumps = 0
    api.on('jump', () => jumps++)
    let finished = 0
    t.events.on('finished', () => finished++)
    const used: unknown[] = []
    t.events.on('interact', (e: { target: unknown }) => used.push(e.target))
    t.step(10)
    // Facing right at the exit.
    key('ArrowRight', true)
    t.step(4)
    key('ArrowRight', false)
    t.step(10)
    key('ArrowUp', true)
    t.step(3)
    key('ArrowUp', false)
    t.step(20)
    expect(jumps).toBe(0)
    expect(used.length).toBe(1)
    // Facing left at the closed door: ↑ opens it.
    key('ArrowLeft', true)
    t.step(40)
    key('ArrowLeft', false)
    t.step(10)
    const door = t.world.getEntity('door')!.get('Door') as unknown as { opened: boolean }
    expect(door.opened).toBe(false)
    expect(p.position.x).toBeLessThan(-1)
    key('ArrowUp', true)
    t.step(3)
    key('ArrowUp', false)
    t.step(60)
    expect(door.opened).toBe(true)
    expect(jumps).toBe(0)
    // Open now: ↑ jumps (it does not close it).
    key('ArrowUp', true)
    t.step(3)
    key('ArrowUp', false)
    t.step(30)
    expect(jumps).toBe(1)
    expect(door.opened).toBe(true)
    void finished
  })

  it('follows remapped controls (Move on IJKL: I jumps, W does nothing) and never jumps from the stick', async () => {
    t = await createTestGame(scene({ upJumps: true }))
    const doc = structuredClone(DEFAULT_CONTROLS)
    const move = doc.actions.find((a) => a.id === 'move')!
    if (move.kind === 'direction') move.bindings = [{ type: 'keys', up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL' }, { type: 'stick', stick: 'left' }]
    t.input.setControls(doc)
    expect(t.input.keysOf('move')).toEqual({ up: ['KeyI'], down: ['KeyK'], left: ['KeyJ'], right: ['KeyL'] })
    expect(t.input.keysOf('jump').up).toEqual([])
    t.step(10)
    expect(peakWith('KeyW', 30)).toBeLessThan(0.05)
    expect(peakWith('KeyI', 30)).toBeGreaterThan(2)
    // The stick pushed up and to the right runs; it does not jump.
    const p = t.world.getEntity('player')!
    t.input.updateGamepad({ connected: true, mapping: 'standard', axes: [0.7, -0.7, 0, 0], buttons: [] } as never)
    let peak = p.position.y
    for (let i = 0; i < 40; i++) {
      t.step(1)
      peak = Math.max(peak, p.position.y)
    }
    expect(peak).toBeLessThan(0.1)
  })
})

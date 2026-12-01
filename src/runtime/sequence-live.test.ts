/**
 * Sequences edited during Play (the editor's `set-sequence`, world.setSequence + Sequences.changed):
 * a playing sequence goes on at the same time with the new keys; values it changed keep their
 * start values (stop at the start still puts them back); removing it stops it; an idle one plays
 * the new version next time.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createTestGame, type TestGame } from './testing'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const door = { id: 'door', name: 'Door', transform: { position: [2, 1, 0] }, components: { mesh: { shape: 'box' } } }
const opens = (degrees: number, length = 2) => ({ length, tracks: [{ target: 'door', property: 'rotation', keys: [{ time: 1, value: [0, degrees, 0], ease: 'linear' }] }] })
const run = (seconds: number) => t!.step(Math.round(seconds * 60))

async function start() {
  t = await createTestGame({ format: 'foliage.scene', name: 'Live', entities: [door, { id: 'cut', name: 'Cut', components: { sequence: opens(90) } }] })
  expect(t.errors).toEqual([])
  return t
}

const edit = (sequence: unknown) => {
  const entity = t!.world.setSequence('cut', sequence)
  expect(entity).not.toBeNull()
  t!.sequences.changed(entity!)
}

describe('sequences edited while playing', () => {
  it('a playing sequence takes the new keys at the same time, and stopping at the start still restores', async () => {
    const { game } = await start()
    const rotation = () => game.getEntity('door')!.rotation.y
    const player = game.sequence('cut')!
    void player.play()
    run(0.5)
    expect(rotation()).toBeCloseTo(Math.PI / 4, 1)
    edit(opens(180))
    // Same time (0.5 s), new keys: half of 180°, eased from the door's start (0°), not from where it was.
    expect(player.playing).toBe(true)
    expect(player.time).toBeCloseTo(0.5, 2)
    expect(rotation()).toBeCloseTo(Math.PI / 2, 1)
    run(0.25)
    expect(rotation()).toBeCloseTo((Math.PI * 3) / 4, 1)
    player.stop('start')
    expect(rotation()).toBeCloseTo(0, 5)
  })

  it('a shorter timeline clamps the time; removing the sequence stops it', async () => {
    const { game } = await start()
    const player = game.sequence('cut')!
    void player.play()
    run(1.5)
    edit(opens(90, 1.2))
    expect(player.time).toBeLessThanOrEqual(1.2)
    run(0.2)
    expect(player.finished).toBe(true)
    void player.play()
    run(0.1)
    edit(null)
    expect(player.playing).toBe(false)
    expect(game.getEntity('cut')!.data('sequence')).toBeUndefined()
  })

  it('an idle sequence plays the new version next time', async () => {
    const { game } = await start()
    const player = game.sequence('cut')!
    void player.play()
    run(2.2)
    expect(player.finished).toBe(true)
    edit(opens(-90))
    game.getEntity('door')!.rotation.y = 0
    void player.play()
    run(2.2)
    expect(game.getEntity('door')!.rotation.y).toBeCloseTo(-Math.PI / 2, 4)
  })
})

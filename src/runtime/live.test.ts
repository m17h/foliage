/**
 * The live numbers table in a running game: a value read in `setup` is "used
 * when it starts" (and a restart of the behavior picks up the new value), one
 * read in `update` is read as the game plays, and a module-level name is
 * assigned in place.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { defineBehavior } from './behaviors'
import { LiveTable } from './live'
import { livePhase } from './live-phase'
import { createTestGame, type TestGame } from './testing'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
  livePhase.frame = 0
  livePhase.depth = 0
})

const scene = {
  format: 'foliage.scene',
  version: 1,
  name: 'Main',
  entities: [{ id: 'hero', name: 'Hero', transform: { position: [0, 0, 0] }, components: { behaviors: { Mover: {} } } }],
}

describe('live numbers in a running game', () => {
  it('tells start-time reads from play-time reads, and a restart takes the new value', async () => {
    const table = new LiveTable()
    // What the Play transform makes of `const speed = 2` (setup) and `x += 0.5` (update).
    const read = table.file(['behaviors/Mover.ts#speed@n0', 'behaviors/Mover.ts#step@n0'])
    const Mover = defineBehavior({
      name: 'Mover',
      setup({ entity }) {
        const speed = read(0, 2) as number
        return {
          update() {
            entity.position.x += speed * (read(1, 0.5) as number)
          },
        }
      },
    })
    current = await createTestGame(scene, [{ path: 'behaviors/Mover.ts', exports: { default: Mover } }])
    const hero = current.world.getEntity('hero')!
    current.step(1)
    expect(hero.position.x).toBeCloseTo(1)
    expect(table.reads('behaviors/Mover.ts#speed@n0')).toBe('start')
    expect(table.reads('behaviors/Mover.ts#step@n0')).toBe('live')
    // Play-time value: the next frame uses it.
    table.set('behaviors/Mover.ts#step@n0', 1)
    current.step(1)
    expect(hero.position.x).toBeCloseTo(3)
    // Start-time value: nothing changes until the behavior starts again.
    table.set('behaviors/Mover.ts#speed@n0', 10)
    current.step(1)
    expect(hero.position.x).toBeCloseTo(5)
    expect(current.world.restartBehaviors(['Mover'])).toEqual({ restarted: 1, failed: 0 })
    current.step(1)
    expect(hero.position.x).toBeCloseTo(15)
  })

  it('assigns module-level names in place', () => {
    const table = new LiveTable()
    const read = table.file(['game.ts#GRAVITY@n0'])
    let GRAVITY = read(0, -20) as number
    read.bind(0, (v) => {
      GRAVITY = v as number
    })
    expect(table.set('game.ts#GRAVITY@n0', -9.8)).toBe('binding')
    expect(GRAVITY).toBe(-9.8)
    // A reader made later (another module's) still gets the value.
    expect(table.file(['game.ts#GRAVITY@n0'])(0, -20)).toBe(-9.8)
  })
})

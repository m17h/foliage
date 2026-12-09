/**
 * What made an object the game spawned while running (SceneWorld.spawn → `entity.origin`, play reports'
 * `madeBy`): the paused game's editor shows "Arrow, made by Bow on Player" and offers the maker's card.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { normalizeObjectPath } from '@shared/objects/format'
import { defineBehavior } from './behaviors'
import type { Entity, EntitySpec } from './api'
import { createTestGame, type TestGame } from './testing'
import type { EntityImpl } from './world'

let current: TestGame | null = null
afterEach(() => {
  current?.dispose()
  current = null
})

const ARROW = 'assets/objects/arrow.object.json'
const arrowSpec: EntitySpec = { name: 'Arrow', components: { mesh: { shape: 'box' } }, children: [{ name: 'Tip', components: { mesh: { shape: 'cone' } } }] }

/** Shoots an arrow (a reusable object named by its `arrow` parameter) when it starts, the way the runtime's game.spawn(path) does. */
const Bow = defineBehavior({
  name: 'Bow',
  params: { arrow: { type: 'object', default: 'assets/objects/arrow' } },
  setup({ entity, game }) {
    return {
      start() {
        const world = (entity as EntityImpl).world
        world.spawn(arrowSpec, { position: [0, 1, 0] }, { template: normalizeObjectPath('assets/objects/arrow') })
        // A plain spec and a clone, made from a timer (still the bow's code).
        game.after(0, () => {
          const spark = game.spawn({ name: 'Spark' })
          spark.clone()
        })
      },
    }
  },
})

describe('where spawned objects come from', () => {
  it('names the behavior and object whose code made it, the reusable object and the parameter naming it', async () => {
    const t = (current = await createTestGame({ entities: [{ id: 'player', name: 'Player', components: { behaviors: { Bow: {} } } }] }, [{ path: 'behaviors/Bow.ts', exports: { default: Bow } }]))
    const arrow = t.world.findByName('Arrow') as EntityImpl
    expect(arrow.origin).toEqual({ by: { entityId: 'player', entityName: 'Player', behavior: 'Bow', source: 'behaviors/Bow.ts' }, template: ARROW, param: 'arrow' })
    // What came with it comes from the same place.
    expect((arrow.children[0] as EntityImpl).origin).toBe(arrow.origin)
    t.step(2)
    const sparks = t.world.list.filter((e) => e.name === 'Spark')
    expect(sparks).toHaveLength(2)
    expect(sparks[0]!.origin).toEqual({ by: { entityId: 'player', entityName: 'Player', behavior: 'Bow', source: 'behaviors/Bow.ts' } })
    expect(sparks[1]!.origin).toEqual({ by: { entityId: 'player', entityName: 'Player', behavior: 'Bow', source: 'behaviors/Bow.ts' }, clonedFrom: sparks[0]!.id })
    // Objects of the scene file have none.
    expect(t.world.getEntity('player')!.origin).toBeNull()
  })

  it('the game\x27s own code makes things with no maker; play reports say it, without the call stack', async () => {
    const t = (current = await createTestGame({ entities: [] }))
    t.world.recordSpawnStacks = true
    const thing = t.game.spawn({ name: 'Thing' }) as Entity as EntityImpl
    expect(thing.origin!.by).toBeNull()
    expect(thing.origin!.stack).toMatch(/spawn-origin\.test/)
    const snapshot = t.world.snapshot('s', 0, 0, true)
    expect(snapshot.entities.find((e) => e.id === thing.id)!.madeBy).toEqual({ by: null })
  })

  it('an effect code spawns names its maker and the setting choosing it ("dust-puff" names builtin:dust-puff)', async () => {
    let seen: unknown = null
    const Wand = defineBehavior({
      name: 'Wand',
      params: { zap: { type: 'effect', default: 'dust-puff' }, label: { type: 'string', default: 'Zap' } },
      setup({ entity }) {
        return {
          start() {
            seen = (entity as EntityImpl).world.effectOrigin('builtin:dust-puff')
          },
        }
      },
    })
    const t = (current = await createTestGame({ entities: [{ id: 'mage', name: 'Mage', components: { behaviors: { Wand: {} } } }] }, [{ path: 'behaviors/Wand.ts', exports: { default: Wand } }]))
    expect(seen).toEqual({ by: { entityId: 'mage', entityName: 'Mage', behavior: 'Wand', source: 'behaviors/Wand.ts' }, param: 'zap' })
    // Outside any behavior: the game's own code.
    expect(t.world.effectOrigin('builtin:dust-puff')).toEqual({ by: null })
  })
})

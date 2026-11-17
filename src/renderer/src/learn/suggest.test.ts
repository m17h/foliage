import { describe, expect, it } from 'vitest'
import { createEmptyScene, type Entity, type SceneDoc } from '@shared/scene'
import { attacksOf, describeSelection, hasPlayer, selectedKind, selectionName, suggestRequests } from './suggest'
import { whereItLives } from './changes'

describe('AI panel suggestions', () => {
  const base = { empty: false, hasPlayer: true, hasTerrain: false, selection: null }

  it('starts an empty world the way its kind of game starts', () => {
    expect(suggestRequests({ ...base, kind: 'platformer', empty: true })[0]).toMatch(/platformer character/)
    expect(suggestRequests({ ...base, kind: 'top-down', empty: true })[0]).toMatch(/top-down character/)
    expect(suggestRequests({ ...base, kind: '3d', empty: true })[0]).toMatch(/player/)
  })

  it('puts the selection first, by its name', () => {
    const list = suggestRequests({ ...base, kind: 'top-down', selection: { name: 'Knight', kind: 'player' } })
    expect(list[0]).toBe('Give Knight an attack: a sword swing on the attack key that hurts enemies')
    expect(list).toHaveLength(4)
  })

  it('offers a character that already fights something to fight, not an attack', () => {
    const swordsman = { behaviors: { TopDownCharacter: {} } } // top-down swings by default
    const archer = { behaviors: { TopDownCharacter: { attack: 'ranged' } } }
    const jumper = { behaviors: { PlatformerCharacter: {} } } // a platformer does not attack by default
    expect(attacksOf(swordsman)).toBe('melee')
    expect(attacksOf(archer)).toBe('ranged')
    expect(attacksOf(jumper)).toBe('none')
    expect(attacksOf({ sprite: {} })).toBeNull()
    const sword = suggestRequests({ ...base, kind: 'top-down', selection: { name: 'Knight', kind: 'player', attacks: attacksOf(swordsman) } })
    expect(sword.slice(0, 2)).toEqual(['Add an enemy for Knight to fight', 'Give Knight a bow too, on the secondary button'])
    expect(sword.join(' ')).not.toMatch(/an attack/)
    const bow = suggestRequests({ ...base, kind: 'top-down', selection: { name: 'Ranger', kind: 'player', attacks: 'ranged' } })
    expect(bow[1]).toMatch(/sword/)
    const plat = suggestRequests({ ...base, kind: 'platformer', selection: { name: 'Fox', kind: 'player', attacks: attacksOf(jumper) } })
    expect(plat[0]).toMatch(/Give Fox an attack/)
    // The kit's Enemy already chases and has health.
    const slime = { behaviors: { Enemy: {}, Health: {} } }
    expect(selectedKind(slime)).toBe('enemy')
    const enemy = suggestRequests({ ...base, kind: 'top-down', selection: { name: 'Slime', kind: 'enemy', attacks: attacksOf(slime) } })
    expect(enemy.join(' ')).not.toMatch(/chase the player|health so/)
  })

  it('asks for a player when there is none, and a terrain in a bare 3D scene', () => {
    const list = suggestRequests({ ...base, kind: '3d', hasPlayer: false })
    expect(list[0]).toMatch(/player/)
    expect(list[1]).toMatch(/terrain/)
  })

  it('offers turning a model into pixel art in a 2D game', () => {
    expect(suggestRequests({ ...base, kind: 'top-down', selection: { name: 'Knight', kind: 'model' } })[0]).toMatch(/pixel art/)
  })

  it('reads what a selected object is from its parts', () => {
    expect(selectedKind({ behaviors: { TopDownCharacter: {} }, sprite: {} })).toBe('player')
    expect(selectedKind({ behaviors: { Patroller: {} }, sprite: {} })).toBe('enemy')
    expect(selectedKind({ mesh: {} })).toBe('shape')
    expect(selectedKind({})).toBe('object')
  })

  it('counts a player the user coded, so it does not offer to make one (B22)', () => {
    const ent = (id: string, components: Record<string, unknown>, name = id) => ({ id, name, components })
    expect(hasPlayer([ent('k', { behaviors: { KnightController: {} } })])).toBe(true)
    expect(hasPlayer([ent('k', { behaviors: { Movement: {} } }, 'Player')])).toBe(true)
    expect(hasPlayer([ent('k', { behaviors: { Movement: {} }, tags: ['player'] })])).toBe(true)
    expect(hasPlayer([ent('k', { behaviors: { TopDownCharacter: {} } })])).toBe(true)
    expect(hasPlayer([ent('tree', { sprite: {} }), ent('slime', { behaviors: { Enemy: {} } }), ent('cam', { camera: {} }, 'Players camera')])).toBe(false)
    const list = suggestRequests({ ...base, kind: '3d', hasPlayer: hasPlayer([ent('me', { behaviors: { PlayerMove: {} } })]) })
    expect(list.join(' ')).not.toMatch(/Make a player/)
  })

  it('names every selected object, not only one (B22)', () => {
    const ent = (name: string, components: Record<string, unknown>) => ({ id: name.toLowerCase(), name, components })
    expect(selectionName(['Knight'])).toBe('Knight')
    expect(selectionName(['Knight', 'Slime'])).toBe('Knight and Slime')
    expect(selectionName(['A', 'B', 'C'])).toBe('A, B and C')
    expect(selectionName(['A', 'B', 'C', 'D', 'E'])).toBe('the 5 selected objects')
    const two = describeSelection([ent('Oak', { mesh: {} }), ent('Pine', { mesh: {} })])
    expect(two).toEqual({ name: 'Oak and Pine', kind: 'shape', attacks: null, many: true })
    expect(suggestRequests({ ...base, kind: '3d', selection: two })[0]).toBe('Give Oak and Pine a mossy stone material')
    const mixed = describeSelection([ent('Oak', { mesh: {} }), ent('Lamp', { light: {} })])!
    expect(mixed.kind).toBe('object')
    expect(suggestRequests({ ...base, kind: '3d', selection: mixed })[0]).toBe('Explain what Oak and Lamp do')
    expect(describeSelection([ent('Knight', { behaviors: { TopDownCharacter: {} } })])).toEqual({ name: 'Knight', kind: 'player', attacks: 'melee' })
    expect(describeSelection([])).toBeNull()
  })

  it('never repeats itself', () => {
    const list = suggestRequests({ ...base, kind: '3d', empty: true, selection: { name: 'Ground', kind: 'terrain' } }, 8)
    expect(new Set(list).size).toBe(list.length)
  })
})

const comps = (c: object) => c as unknown as Entity['components']

describe('where what the AI made lives', () => {
  const scene = (entities: Partial<Entity>[]): SceneDoc => {
    const doc = createEmptyScene()
    return { ...doc, entities: entities.map((e, i) => ({ id: `e${i}`, name: 'Thing', parent: null, enabled: true, transform: doc.entities[0]?.transform ?? ({} as Entity['transform']), components: {}, ...e }) as Entity) }
  }

  it('says where a new character’s card is', () => {
    const before = scene([])
    const after = scene([{ id: 'k', name: 'Knight', components: comps({ sprite: {}, behaviors: { TopDownCharacter: {} } }) }])
    expect(whereItLives(before, after)).toEqual([{ text: 'Knight: how it moves is on its card (Inspector, Top Down Character).', entityId: 'k', section: 'Top Down Character' }])
  })

  it('names an object and not each of its parts', () => {
    const after = scene([
      { id: 'house', name: 'House', components: comps({ mesh: {} }) },
      { id: 'door', name: 'Door', parent: 'house', components: comps({ mesh: {} }) },
    ])
    expect(whereItLives(scene([]), after).map((l) => l.entityId)).toEqual(['house'])
  })

  it('mentions a changed look and changed objects', () => {
    const before = scene([{ id: 'l', name: 'Lamp', components: comps({ light: { intensity: 1 } }) }])
    const after = { ...scene([{ id: 'l', name: 'Lamp', components: comps({ light: { intensity: 3 } }) }]), environment: { ...before.environment, weather: { kind: 'rain' } } } as unknown as SceneDoc
    const lines = whereItLives(before, after)
    expect(lines.map((l) => l.section)).toEqual(['Light', 'Look'])
  })

  it('says nothing when nothing changed', () => {
    const doc = scene([{ id: 'a', name: 'A', components: comps({ mesh: {} }) }])
    expect(whereItLives(doc, doc)).toEqual([])
  })
})

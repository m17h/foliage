import { describe, expect, it } from 'vitest'
import { applyEntries, applyScene, entityWords, entryParts, experimentName, groupOf, partsOfFile, sceneParts, type PartChoice } from './merge'

const entity = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: {}, ...extra,
})
const scene = (entities: unknown[], environment: Record<string, unknown> = { background: '#000000' }, more: Record<string, unknown> = {}) =>
  JSON.stringify({ format: 'foliage.scene', version: 1, name: 'Main', mode: '2d', environment, entities, ...more }, null, 2)

const lantern = (intensity: number, color = '#ffcc66') => entity('lantern', 'Lanterns', { components: { light: { kind: 'point', intensity, color } } })

describe('scene parts', () => {
  const base = scene([entity('hero', 'Hero'), lantern(1), entity('tree', 'Tree')])
  const exp = scene([entity('hero', 'Hero'), lantern(3), entity('moon', 'Moon', { transform: { position: [0, 9, 0], rotation: [0, 0, 0], scale: [2, 2, 2] } })], { background: '#0a1030' })

  it('lists what the experiment changed, object by object, in plain words', () => {
    const parts = sceneParts('scenes/main.scene.json', base, exp, base)
    const byTitle = Object.fromEntries(parts.map((p) => [p.title, p]))
    expect(byTitle.Moon?.change).toBe('added')
    expect(byTitle.Tree?.change).toBe('removed')
    expect(byTitle.Lanterns?.words).toBe('brighter')
    expect(byTitle['Background color']?.words).toBe('new color')
    expect(parts.every((p) => !p.both && p.group === 'objects' && p.where === 'main')).toBe(true)
    expect(byTitle.Hero).toBeUndefined()
  })

  it('marks what the user changed too since the base', () => {
    const mine = scene([entity('hero', 'Hero'), lantern(1, '#ff0000'), entity('tree', 'Tree')])
    const parts = sceneParts('scenes/main.scene.json', base, exp, mine)
    expect(parts.find((p) => p.title === 'Lanterns')?.both).toBe(true)
    expect(parts.find((p) => p.title === 'Moon')?.both).toBe(false)
  })

  it('puts in only the chosen parts, over the game as it is now', () => {
    // Meanwhile the user added a rock and moved the hero.
    const mine = scene([entity('hero', 'Hero', { transform: { position: [5, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } }), lantern(1), entity('tree', 'Tree'), entity('rock', 'Rock')])
    const parts = sceneParts('scenes/main.scene.json', base, exp, mine)
    const choices = new Map<string, PartChoice>()
    for (const p of parts) if (p.title !== 'Tree') choices.set(p.id, 'experiment')
    const out = JSON.parse(applyScene(base, exp, mine, choices, parts)!)
    const names = out.entities.map((e: { name: string }) => e.name)
    // A new object goes after its neighbour in the experiment.
    expect(names).toEqual(['Hero', 'Lanterns', 'Moon', 'Tree', 'Rock'])
    expect(names).toContain('Moon')
    expect(names).toContain('Tree')
    expect(names).toContain('Rock')
    expect(out.entities.find((e: { name: string }) => e.name === 'Hero').transform.position).toEqual([5, 0, 0])
    expect(out.entities.find((e: { name: string }) => e.name === 'Lanterns').components.light.intensity).toBe(3)
    expect(out.environment.background).toBe('#0a1030')
  })

  it('keeps the user\'s version of a part they changed too unless they pick the experiment\'s', () => {
    const mine = scene([entity('hero', 'Hero'), lantern(1, '#ff0000'), entity('tree', 'Tree')])
    const parts = sceneParts('scenes/main.scene.json', base, exp, mine)
    const lanternPart = parts.find((p) => p.title === 'Lanterns')!
    const kept = JSON.parse(applyScene(base, exp, mine, new Map([[lanternPart.id, 'mine' as const]]), parts)!)
    expect(kept.entities.find((e: { id: string }) => e.id === 'lantern').components.light.color).toBe('#ff0000')
    const taken = JSON.parse(applyScene(base, exp, mine, new Map([[lanternPart.id, 'experiment' as const]]), parts)!)
    expect(taken.entities.find((e: { id: string }) => e.id === 'lantern').components.light).toEqual({ kind: 'point', intensity: 3, color: '#ffcc66' })
  })

  it('never leaves a child pointing at an object that was not brought in', () => {
    const b = scene([entity('hero', 'Hero')])
    const e = scene([entity('hero', 'Hero'), entity('pole', 'Pole'), entity('flag', 'Flag', { parent: 'pole' })])
    const parts = sceneParts('scenes/main.scene.json', b, e, b)
    const flag = parts.find((p) => p.title === 'Flag')!
    const out = JSON.parse(applyScene(b, e, b, new Map([[flag.id, 'experiment' as const]]), parts)!)
    expect(out.entities.find((x: { id: string }) => x.id === 'flag').parent).toBeNull()
  })

  it('offers a scene that does not parse as one whole file', () => {
    const parts = sceneParts('scenes/main.scene.json', base, '{ broken', base)
    expect(parts).toHaveLength(1)
    expect(parts[0]!.kind).toBe('file')
  })
})

describe('entity words', () => {
  it('says how an object changed', () => {
    const a = entity('x', 'Crate')
    expect(entityWords(a, { ...a, transform: { position: [1, 0, 0], rotation: [0, 0, 0], scale: [2, 2, 2] } })).toBe('moved, bigger')
    expect(entityWords(a, { ...a, components: { behaviors: { Wander: { speed: 4 } } } })).toBe('Wander added')
    const b = { ...a, components: { behaviors: { Wander: { speed: 2 } } } }
    expect(entityWords(b, { ...a, components: { behaviors: { Wander: { speed: 4 } } } })).toBe('Wander: speed 2 → 4')
  })
})

describe('JSON documents, entry by entry', () => {
  const base = JSON.stringify({ actions: [{ name: 'Jump', keys: ['Space'] }, { name: 'Run', keys: ['Shift'] }], deadZone: 0.2 })
  const exp = JSON.stringify({ actions: [{ name: 'Jump', keys: ['Space', 'KeyW'] }, { name: 'Run', keys: ['Shift'] }, { name: 'Dash', keys: ['KeyE'] }], deadZone: 0.3 })

  it('lists changed entries and items of named lists', () => {
    const parts = entryParts('controls.json', base, exp, base)
    expect(parts.map((p) => `${p.title}:${p.change}`).sort()).toEqual(['Dash:added', 'Dead zone:changed', 'Jump:changed'])
    expect(parts.find((p) => p.title === 'Dead zone')?.words).toBe('0.2 → 0.3')
  })

  it('puts in the chosen entries, keeping the user\'s other changes', () => {
    const mine = JSON.stringify({ actions: [{ name: 'Jump', keys: ['Space'] }, { name: 'Run', keys: ['ShiftLeft'] }], deadZone: 0.2, vibration: true })
    const parts = entryParts('controls.json', base, exp, mine)
    const dash = parts.find((p) => p.title === 'Dash')!
    const out = JSON.parse(applyEntries(exp, mine, new Map([[dash.id, 'experiment' as const]]), parts)!)
    expect(out.actions.map((a: { name: string }) => a.name)).toEqual(['Jump', 'Run', 'Dash'])
    expect(out.actions[1].keys).toEqual(['ShiftLeft'])
    expect(out.deadZone).toBe(0.2)
    expect(out.vibration).toBe(true)
  })
})

describe('files', () => {
  it('groups files the way the screen shows them', () => {
    expect(groupOf('scenes/main.scene.json')).toBe('objects')
    expect(groupOf('assets/hero.png')).toBe('art')
    expect(groupOf('assets/hero.pixel.json')).toBe('art')
    expect(groupOf('behaviors/enemy.ts')).toBe('code')
    expect(groupOf('controls.json')).toBe('code')
  })

  it('offers code whole, marked when the user changed it too', () => {
    const parts = partsOfFile('behaviors/enemy.ts', 'a', 'b', 'c')
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ kind: 'file', change: 'changed', both: true, group: 'code' })
    expect(partsOfFile('behaviors/new.ts', null, 'x', null)[0]).toMatchObject({ change: 'added', both: false })
  })

  it('names experiments from what was asked', () => {
    expect(experimentName('Make a night version of the whole game')).toBe('Night version')
    expect(experimentName('Redo combat so it feels heavier')).toBe('Combat')
  })
})

import { describe, expect, it } from 'vitest'
import { readRig, type RigDoc } from '@shared/rig/format'
import type { DataTable, InventoryKind } from '@shared/game-data/format'
import { fitValues, gearFacts, gearItem, gearSlots, slotItems, withFit, withMount, withViewPlace } from './model'

const doc = (() => {
  const r = readRig({ size: [16, 16], parts: [{ name: 'torso', image: 't' }, { name: 'head', parent: 'torso', image: 'h' }], gear: { cape: { on: 'torso', behind: true } } })
  if (!r.ok) throw new Error(r.error)
  return r.rig
})()

const armor: DataTable = {
  format: 'foliage.data', version: 1, name: 'Armor',
  fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'picture', label: 'Picture', type: 'asset', kind: 'image' }, { key: 'part', label: 'Part', type: 'choice', options: ['head', 'body'] }],
  rows: [{ id: 'cap', name: 'Cap', picture: 'cap.png', part: 'head', worn: 'cap-worn.png', wornColors: [{ from: '#111111', to: '#222222' }] }, { id: 'mail', name: 'Mail', picture: 'mail.png', part: 'body' }],
}
const equipment: InventoryKind = {
  format: 'foliage.inventory', version: 1, name: 'Equipment', spaces: 0, holds: [], stats: [], start: [],
  slots: [{ id: 'ring', name: 'Ring' }, { id: 'head', name: 'Head', takes: { tables: ['armor'], field: 'part', is: ['head'] }, shows: 'head' }],
}

describe('the Gear view\'s data', () => {
  it('lists the project\'s slots (showing first) and the character\'s own', () => {
    const slots = gearSlots([{ id: 'equipment', doc: equipment }], doc)
    expect(slots.map((s) => [s.id, s.hint])).toEqual([['head', 'head'], ['cape', 'cape'], ['ring', '']])
    expect(slotItems(slots[0]!, { armor }).map((i) => i.ref)).toEqual(['armor/cap'])
    expect(gearItem({ armor }, 'armor/cap')).toMatchObject({ name: 'Cap', picture: 'cap.png', worn: 'cap-worn.png', colors: [['#111111', '#222222']] })
    expect(gearItem({ armor }, 'armor/nope')).toBeNull()
  })

  it('changes where a slot sits and how an item fits, keeping the rest', () => {
    const base = { on: ['head'] }
    let d: RigDoc = withMount(doc, 'head', base, { hides: ['hair'] })
    expect(d.gear!.head).toEqual({ on: ['head'], hides: ['hair'] })
    expect(d.gear!.cape).toEqual(doc.gear!.cape)
    d = withFit(d, 'head', base, 'armor/cap', null, { y: -1 })
    d = withFit(d, 'head', base, 'armor/cap', 'up', { x: 2 })
    expect(d.gear!.head!.fits).toEqual({ 'armor/cap': { y: -1, views: { up: { x: 2 } } } })
    expect(fitValues(d.gear, 'head', 'armor/cap', 'up')).toEqual({ x: 2, y: 0, rot: 0 })
    // Back to nothing: the fit goes away.
    d = withFit(d, 'head', base, 'armor/cap', 'up', { x: 0 })
    d = withFit(d, 'head', base, 'armor/cap', null, { y: 0 })
    expect(d.gear!.head!.fits).toBeUndefined()
    d = withViewPlace(d, 'head', base, 'up', { behind: true })
    expect(d.gear!.head!.views).toEqual({ up: { behind: true } })
    expect(withMount(d, 'head', base, { hides: [] }).gear!.head!.hides).toBeUndefined()
  })

  it('asks the AI about exactly this slot and item', () => {
    const slots = gearSlots([{ id: 'equipment', doc: equipment }], doc)
    const facts = gearFacts('assets/hero.rig.json', slots[0]!, gearItem({ armor }, 'armor/cap'), ['down', 'up'])
    expect(facts).toMatchObject({ name: 'Cap', item: 'armor/cap', slot: { name: 'Head' }, facings: ['down', 'up'] })
    expect(facts.lookAtIt).toContain('gear: { "head": "armor/cap" }')
  })
})

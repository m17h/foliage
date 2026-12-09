/**
 * Map settings changed field by field (tilemap_edit's settings op) and a map file changed on disk
 * merged with the editor's unsaved hand edits: values set by hand are never lost.
 */
import { describe, expect, it } from 'vitest'
import { defaultLayers, type TilemapDoc } from './format'
import { TilemapData } from './data'
import { applyOps, mergeTilemapSettings, TilemapOpSchema } from './ops'
import { changedTilemapSettings, mergeTilemapDoc, stableJson } from './merge'

const doc = (extra: Partial<TilemapDoc> = {}): TilemapDoc => ({ format: 'foliage.tilemap', version: 1, size: [32, 32], look: 'classic', view: 'top', layers: defaultLayers('top'), terrains: [{ id: 'grass' }], tiles: [], places: [], seed: 1, ...extra })

describe('the settings op', () => {
  it('merges water and sway key by key and keeps what is not given', () => {
    const d = doc({ water: { color: '#ff0000', waves: 0.3 }, sway: { amount: 1.5, touch: 0.2 }, tileLight: 2 })
    const changed = mergeTilemapSettings(d, { water: { waves: 0.8 }, sway: { touch: 0.9 } })
    expect(d.water).toEqual({ color: '#ff0000', waves: 0.8 })
    expect(d.sway).toEqual({ amount: 1.5, touch: 0.9 })
    expect(d.tileLight).toBe(2)
    expect(changed).toEqual(['water', 'sway'])
  })

  it('takes settings away with null and turns sway on with its defaults', () => {
    const d = doc({ water: {}, blocksLight: false, cycles: [] })
    mergeTilemapSettings(d, { water: null, blocksLight: null, sway: {}, look: 'rich', tileLight: 0 })
    expect('water' in d).toBe(false)
    expect('blocksLight' in d).toBe(false)
    expect(d.sway).toEqual({ amount: 1, touch: 0.7 })
    expect(d.look).toBe('rich')
    expect(d.tileLight).toBe(0)
    expect(d.cycles).toEqual([])
  })

  it('runs as a tilemap_edit op and refuses values out of range', () => {
    const d = doc()
    const op = TilemapOpSchema.parse({ op: 'settings', water: { strength: 0.6 }, liquidFront: 0.4 })
    const r = applyOps(d, TilemapData.forDoc(d), [op])
    expect(r.lines).toEqual(['settings: water, liquidFront'])
    expect(d.water).toEqual({ strength: 0.6 })
    expect(TilemapOpSchema.safeParse({ op: 'settings', tileLight: 9 }).success).toBe(false)
    expect(TilemapOpSchema.safeParse({ op: 'settings', size: [1, 1] }).success).toBe(false)
    expect(applyOps(d, TilemapData.forDoc(d), [op]).lines).toEqual(['settings: nothing changed'])
  })
})

describe('merging a map file changed on disk', () => {
  it('takes each field from whoever changed it', () => {
    const base = doc({ water: { waves: 0.3 }, tileLight: 1 })
    const mine = doc({ water: { waves: 0.3, color: '#00ff00' }, tileLight: 1, sway: { amount: 1, touch: 0.7 } })
    const theirs = doc({ water: { waves: 0.9 }, tileLight: 2, places: [{ id: 'start', kind: 'player-start', x: 1, y: 1 }] })
    const m = mergeTilemapDoc(base, mine, theirs)
    expect(m.doc.water).toEqual({ waves: 0.9, color: '#00ff00' })
    expect(m.doc.tileLight).toBe(2)
    expect(m.doc.sway).toEqual({ amount: 1, touch: 0.7 })
    expect(m.doc.places).toHaveLength(1)
    expect(m.kept.sort()).toEqual(['sway', 'water'])
    expect(m.conflicts).toEqual(['water'])
  })

  it('keeps the hand-set setting when both changed it, and the file’s structure', () => {
    const base = doc({ blocksLight: true })
    const mine = doc({ blocksLight: false, terrains: [{ id: 'grass' }, { id: 'sand' }] })
    const theirs = doc({ blocksLight: true, tileLight: 3, terrains: [{ id: 'grass' }, { id: 'water' }] })
    theirs.blocksLight = undefined
    const m = mergeTilemapDoc(base, mine, theirs)
    expect(m.doc.blocksLight).toBe(false)
    expect(m.doc.terrains.map((t) => t.id)).toEqual(['grass', 'water'])
    expect(m.doc.tileLight).toBe(3)
  })

  it('a hand-removed setting stays removed; one the file removed comes back when changed by hand', () => {
    const base = doc({ water: { waves: 0.3 }, sway: { amount: 1, touch: 0.7 } })
    const mine = doc({ sway: { amount: 2, touch: 0.7 } })
    const theirs = doc({ water: { waves: 0.5 } })
    const m = mergeTilemapDoc(base, mine, theirs)
    expect(m.doc.water).toBeUndefined()
    expect(m.doc.sway).toEqual({ amount: 2, touch: 0.7 })
  })

  it('compares values whatever their key order', () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe(stableJson({ a: { c: 3, d: 2 }, b: 1 }))
    expect(changedTilemapSettings(doc({ water: { waves: 0.3, color: '#ffffff' } }), doc({ water: { color: '#ffffff', waves: 0.3 } }))).toEqual({})
  })
})

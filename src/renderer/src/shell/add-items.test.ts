import { describe, expect, it } from 'vitest'
import { ADD_ITEMS, ONLY_3D, addMenuLayout, addSearchRows, allAddItems, pushRecent, recentFor, searchAdd, type AddEntry } from './add-items'
import { useAppSettings } from '@/lib/app-settings'
import { DEFAULT_APP_SETTINGS } from '@shared/app-settings'

const splats = (on: boolean) => useAppSettings.setState({ settings: { ...DEFAULT_APP_SETTINGS, experimentalSplats: on } })

const top = (kind: '2d' | '3d') => addMenuLayout(kind).entries.map((e: AddEntry) => (e.kind === 'item' ? e.item.label : `${e.label} ▸`))

describe('add menu layout', () => {
  it('is short: about six rows at the top level, families one step away', () => {
    expect(top('3d')).toEqual(['Playable character', 'Shape ▸', 'Reusable objects ▸', 'Light ▸', 'Effect…', 'Terrain…', 'More ▸'])
    expect(top('2d')).toEqual(['Playable character', 'Tilemap…', 'Sprite', 'New pixel art…', 'Light ▸', 'Effect…', 'More ▸'])
  })

  it('leads with what the kind of scene is made of, the other kind tucked into More', () => {
    const more2d = addMenuLayout('2d').entries.at(-1)!
    expect(more2d.kind === 'submenu' && more2d.nested?.label).toBe('3D')
    const more3d = addMenuLayout('3d').entries.at(-1)!
    expect(more3d.kind === 'submenu' && more3d.groups.map((g) => g.label)).toEqual([null, 'Gameplay', '2D'])
  })

  it('offers Splat only while Settings › Experimental › Gaussian splats is on', () => {
    splats(false)
    expect(allAddItems('3d').map((i) => i.id)).not.toContain('splat')
    expect(searchAdd('3d', 'gaussian splat').map((r) => r.key)).not.toContain('splat')
    splats(true)
    expect(allAddItems('3d').map((i) => i.id)).toContain('splat')
    splats(false)
  })

  it('keeps every item one step away in either kind of scene, each once; Import is found by typing', () => {
    splats(true)
    for (const kind of ['2d', '3d'] as const) {
      const all = allAddItems(kind).map((i) => i.id)
      expect(new Set(all).size).toBe(all.length)
      const expected = Object.keys(ADD_ITEMS).filter((id) => id !== 'import' && (kind === '3d' || !ONLY_3D.includes(id)))
      expect([...all].sort()).toEqual(expected.sort())
      expect(addMenuLayout(kind).searchOnly.map((i) => i.id)).toEqual(['import'])
    }
    expect(allAddItems('2d').map((i) => i.id)).not.toContain('decal')
    splats(false)
  })

  it('marks what opens a dialog with an ellipsis, and only that', () => {
    for (const entry of Object.values(ADD_ITEMS)) {
      expect(entry.dialog).toBe(entry.label.endsWith('…'))
      if (entry.preset) expect(entry.dialog).toBe(false)
    }
    expect(ADD_ITEMS['playable-character'].dialog).toBe(false)
  })

  it('uses sentence case', () => {
    const labels = [...Object.values(ADD_ITEMS).map((i) => i.label), ...top('3d'), ...top('2d')]
    for (const label of labels) {
      const words = label.replace(/[…▸]/g, '').trim().split(' ').slice(1)
      expect(words.filter((w) => /^[A-Z][a-z]/.test(w))).toEqual([])
    }
  })
})

describe('recently added', () => {
  it('keeps the newest first, once each, ten at most', () => {
    let recent: string[] = []
    for (const key of ['box', 'point-light', 'box', 'effect']) recent = pushRecent(recent, key)
    expect(recent).toEqual(['effect', 'box', 'point-light'])
    for (let i = 0; i < 20; i++) recent = pushRecent(recent, `object:assets/objects/o${i}.object.json`)
    expect(recent).toHaveLength(10)
  })

  it('shows three that apply to this kind of scene, objects only while they exist', () => {
    const recent = ['decal', 'object:assets/objects/gone.object.json', 'sprite', 'object:assets/objects/crate.object.json', 'box', 'camera']
    const exists = (path: string) => path.endsWith('crate.object.json')
    expect(recentFor('3d', recent, exists)).toEqual(['decal', 'sprite', 'object:assets/objects/crate.object.json'])
    expect(recentFor('2d', recent, exists)).toEqual(['sprite', 'object:assets/objects/crate.object.json', 'box'])
  })
})

describe('typing in Add', () => {
  const objects = [{ key: 'object:Starter kit/crate.object.json', label: 'Crate', where: 'Reusable objects, Starter kit', keywords: 'box wooden' }]

  it('finds items by name and by the words people use, with where they live', () => {
    expect(searchAdd('3d', 'cub')[0]).toMatchObject({ key: 'box', where: 'Shape' })
    expect(searchAdd('3d', 'sun')[0]).toMatchObject({ key: 'directional-light', where: 'Light' })
    expect(searchAdd('3d', 'sprite')[0]).toMatchObject({ key: 'sprite', where: 'More, 2D' })
    expect(searchAdd('2d', 'terrain')[0]).toMatchObject({ key: 'terrain', where: 'More, 3D' })
  })

  it('finds reusable objects and search-only rows, and nothing for an empty query', () => {
    expect(searchAdd('3d', 'crate', objects)[0]!.key).toBe('object:Starter kit/crate.object.json')
    expect(searchAdd('3d', 'import')[0]).toMatchObject({ key: 'import', where: 'Assets' })
    expect(searchAdd('3d', '   ')).toEqual([])
    expect(searchAdd('3d', 'zzzz')).toEqual([])
  })

  it('lists every row once', () => {
    for (const kind of ['2d', '3d'] as const) {
      const keys = addSearchRows(kind, objects).map((r) => r.key)
      expect(new Set(keys).size).toBe(keys.length)
    }
  })
})

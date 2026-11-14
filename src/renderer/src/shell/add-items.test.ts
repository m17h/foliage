import { describe, expect, it } from 'vitest'
import { ADD_ITEMS, addMenuLayout, allAddItems } from './add-items'

const ids = (groups: { items: { id: string }[] }[]) => groups.flatMap((g) => g.items.map((i) => i.id))

describe('add menu layout', () => {
  it('leads with what the kind of scene is made of', () => {
    expect(ids(addMenuLayout('2d').main)[0]).toBe('layered-character')
    expect(addMenuLayout('2d').main[0]!.items[0]!.label).toBe('Playable character…')
    expect(ids(addMenuLayout('3d').main)[0]).toBe('playable-character')
    expect(ids(addMenuLayout('3d').main)[1]).toBe('box')
    expect(ids(addMenuLayout('2d').main)).not.toContain('box')
    expect(ids(addMenuLayout('3d').main)).not.toContain('sprite')
  })

  it('keeps every item one step away in either kind of scene, each once', () => {
    for (const kind of ['2d', '3d'] as const) {
      const all = allAddItems(kind).map((i) => i.id)
      expect(new Set(all).size).toBe(all.length)
      expect([...all].sort()).toEqual(Object.keys(ADD_ITEMS).sort())
    }
  })

  it('marks what opens a dialog with an ellipsis, and only that', () => {
    for (const item of Object.values(ADD_ITEMS)) {
      expect(item.dialog).toBe(item.label.endsWith('…'))
      if (item.preset) expect(item.dialog).toBe(false)
    }
    expect(ADD_ITEMS['playable-character'].dialog).toBe(false)
  })

  it('uses sentence case', () => {
    for (const item of Object.values(ADD_ITEMS)) {
      const words = item.label.replace('…', '').split(' ').slice(1)
      expect(words.filter((w) => /^[A-Z][a-z]/.test(w))).toEqual([])
    }
  })
})

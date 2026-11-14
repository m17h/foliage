import { describe, expect, it } from 'vitest'
import { rankPalette, type PaletteEntry } from './palette'

const entries: PaletteEntry[] = [
  { id: 'file.newProject', label: 'New project…', where: 'File menu', shortcut: 'Mod+N' },
  { id: 'add.pixel', label: 'New pixel art…', where: 'Add menu', keywords: 'draw paint sprite' },
  { id: 'add.collision', label: 'Add collision', where: 'Inspector', keywords: 'collider physics shape' },
  { id: 'play.toggle', label: 'Play', where: 'Toolbar', shortcut: 'F5' },
  { id: 'panel.console', label: 'Console', where: 'View menu', keywords: 'log errors output' },
  { id: 'view.plan', label: 'Plan', where: 'Title bar', keywords: 'board story quests' },
  { id: 'edit.undo', label: 'Undo', where: 'Edit menu', disabled: true },
  { id: 'tool.select', label: 'Select', where: 'Toolbar' },
  { id: 'edit.deselect', label: 'Deselect all', where: 'Edit menu' },
]

const ids = (query: string) => rankPalette(entries, query).map((e) => e.id)

describe('rankPalette', () => {
  it('shows everything, in order, before anything is typed', () => {
    expect(ids('')).toEqual(entries.map((e) => e.id))
    expect(ids('   ')).toEqual(entries.map((e) => e.id))
  })

  it('puts the label that starts with the query first', () => {
    expect(ids('sel')[0]).toBe('tool.select')
    expect(ids('new')).toEqual(['file.newProject', 'add.pixel'])
  })

  it('finds things by the words people use for them', () => {
    expect(ids('collider')).toEqual(['add.collision'])
    expect(ids('errors')).toEqual(['panel.console'])
    expect(ids('board')).toEqual(['view.plan'])
  })

  it('needs every word to match, in any order', () => {
    expect(ids('art pixel')).toEqual(['add.pixel'])
    expect(ids('pixel project')).toEqual([])
  })

  it('ranks the label above keywords above where it lives', () => {
    // "menu" is only in "where"; "draw" only in keywords.
    expect(ids('draw')).toEqual(['add.pixel'])
    expect(ids('file')).toEqual(['file.newProject'])
  })

  it('ignores case, accents and the ellipsis', () => {
    expect(ids('NEW PIXEL ART…')).toEqual(['add.pixel'])
    expect(ids('plán')).toEqual(['view.plan'])
  })

  it('sinks what cannot run right now below what can', () => {
    const list: PaletteEntry[] = [
      { id: 'a', label: 'Undo', where: 'Edit menu', disabled: true },
      { id: 'b', label: 'Undo all changes', where: 'Edit menu' },
    ]
    expect(rankPalette(list, 'undo').map((e) => e.id)).toEqual(['b', 'a'])
  })

  it('does not match one-letter fragments in the middle of words', () => {
    expect(ids('x')).toEqual([])
  })
})

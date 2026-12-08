import { describe, expect, it } from 'vitest'
import type { PaletteEntry } from '@/shell/palette'
import { allHowTos } from './howto'
import { findAll } from './find'
import './entries'

// A slice of what Find lists: commands and Add items, as CommandPalette builds them.
const ROWS: PaletteEntry[] = [
  { id: 'play.toggle', label: 'Play or stop', where: 'Play menu and toolbar', keywords: 'run start test game' },
  { id: 'add:terrain', label: 'Terrain…', where: 'Add menu', keywords: 'add new create landscape ground hills island mountains' },
  { id: 'add:effect', label: 'Effect…', where: 'Add menu', keywords: 'add new create particles fire smoke sparks explosion magic rain splash dust fireflies leaves vfx' },
  { id: 'panel.console', label: 'Console', where: 'View menu and title bar', keywords: 'log errors output messages' },
  { id: 'view.layers', label: 'Layers', where: 'View menu' },
  { id: 'view.sliders', label: 'Tuning', where: 'View menu', keywords: 'sliders slider toggles switches controls knobs tweak tune buttons filters custom panel' },
  { id: 'file.newPixelArt', label: 'New pixel art…', where: 'File menu' },
]

const first = (query: string, mode: '2d' | '3d' | null = null) => {
  const top = findAll(ROWS, allHowTos(), query, mode)[0]
  return top ? (top.kind === 'command' ? top.row.id : top.entry.id) : null
}
const answers = (query: string) => findAll(ROWS, allHowTos(), query, null).filter((r) => r.kind === 'answer').length

describe('Find: commands and answers together', () => {
  it('puts a command whose name is typed first', () => {
    expect(first('play')).toBe('play.toggle')
    expect(first('terr')).toBe('add:terrain')
    expect(first('console')).toBe('panel.console')
    expect(first('layers')).toBe('view.layers')
  })

  it('answers questions before commands that only share a word', () => {
    expect(first('rain')).toBe('look.weather')
    expect(first('how do I make it rain')).toBe('look.weather')
    expect(first('dead cells')).toBe('character.from-3d')
    expect(first('3d to sprite')).toBe('character.from-3d')
    expect(first('make my character attack')).toBe('play.attack')
    expect(first('why is it dark')).toBe('look.dark')
    expect(first('make the map bigger', '2d')).toBe('world.bigger')
    expect(first('make the map bigger', '3d')).toBe('world.bigger-3d')
  })

  it('still lists the answer below a command typed by name', () => {
    const list = findAll(ROWS, allHowTos(), 'terrain', '3d').map((r) => (r.kind === 'command' ? r.row.id : r.entry.id))
    expect(list[0]).toBe('add:terrain')
    expect(list).toContain('world.terrain')
  })

  it('lists at most four answers', () => {
    expect(answers('character')).toBeLessThanOrEqual(4)
    expect(answers('xyzzy')).toBe(0)
  })
})

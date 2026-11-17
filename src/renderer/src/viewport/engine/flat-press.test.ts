/**
 * B26: in the 2D view a drag that starts on a tile map's (or terrain's) body
 * must not carry the level away; the gizmo still moves it, a tile tool still
 * paints, and other objects still move by their body.
 */
import { describe, expect, it, vi } from 'vitest'
import { flatPressKind, type FlatPressInput } from './flat-press'

const map = { id: 'level', components: { tilemap: { file: 'maps/level.tilemap.json' } } } as never
const terrain = { id: 'hills', components: { terrain: { file: 'terrains/hills.terrain.json' } } } as never
const coin = { id: 'coin', components: { sprite: { image: 'coin.png' } } } as never

function press(over: Partial<FlatPressInput>) {
  return flatPressKind({ space: false, alt: false, tilePainter: () => false, placeBrush: () => false, gizmo: () => false, pick: () => null, ...over })
}

describe('B26: what a press in the 2D view starts', () => {
  it("a press on a tile map's or terrain's body selects or box-selects, never moves it", () => {
    expect(press({ pick: () => map })).toEqual({ kind: 'pending', hitId: 'level' })
    expect(press({ pick: () => terrain })).toEqual({ kind: 'pending', hitId: 'hills' })
  })
  it("the tile map's gizmo still moves it, before anything under it is picked", () => {
    const pick = vi.fn(() => map)
    expect(press({ gizmo: () => true, pick })).toEqual({ kind: 'gizmo', hitId: null })
    expect(pick).not.toHaveBeenCalled()
  })
  it('a tile tool that is on paints instead (it comes first)', () => {
    const gizmo = vi.fn(() => true)
    expect(press({ tilePainter: () => true, gizmo, pick: () => map })).toEqual({ kind: 'tiles', hitId: null })
    expect(gizmo).not.toHaveBeenCalled()
  })
  it('other objects still move by their body; empty space, Alt and Space keep their meaning', () => {
    expect(press({ pick: () => coin })).toEqual({ kind: 'pending-body', hitId: 'coin' })
    expect(press({})).toEqual({ kind: 'pending', hitId: null })
    expect(press({ alt: true, pick: () => coin })).toEqual({ kind: 'pending', hitId: null })
    expect(press({ space: true, pick: () => coin })).toEqual({ kind: 'pan', hitId: null })
    expect(press({ placeBrush: () => true, pick: () => coin })).toEqual({ kind: 'world', hitId: null })
  })
})

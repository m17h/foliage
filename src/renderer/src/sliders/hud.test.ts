import { describe, expect, it } from 'vitest'
import { coverOf, placeAvoidingHud, type PlaceInput } from './hud'

const view = { width: 1000, height: 700 }
const panel = { width: 264, height: 200 }
const base: Omit<PlaceInput, 'boxes'> = { view, panel, margin: 12, corner: 'br', chosen: false, current: null }

describe('the Tuning panel keeps off the game HUD', () => {
  it('stays in its corner when nothing is there', () => {
    expect(placeAvoidingHud({ ...base, boxes: [{ x: 10, y: 10, width: 200, height: 40 }] })).toMatchObject({ corner: 'br', offset: 0 })
  })

  it('moves clear when its own corner is covered, and back only when clearly better', () => {
    const minimap = { x: 700, y: 460, width: 290, height: 230 }
    const first = placeAvoidingHud({ ...base, boxes: [minimap] })
    expect(first.cover).toBe(0)
    // Clear of it: up that side past it (cheaper than another corner) or elsewhere.
    expect(first.corner !== 'br' || first.offset >= 230).toBe(true)
    // Nothing changed: it stays put (no jitter), even though the remembered corner is preferred.
    expect(placeAvoidingHud({ ...base, boxes: [minimap], current: first })).toMatchObject({ corner: first.corner, offset: first.offset })
    // The HUD went away: home again.
    expect(placeAvoidingHud({ ...base, boxes: [], current: first })).toMatchObject({ corner: 'br', offset: 0 })
  })

  it('in a corner the user chose, a light touch stays; heavy cover slides it along that side just enough', () => {
    const chosen = { ...base, chosen: true, corner: 'tr' as const }
    // A thin strip touching the corner: fine.
    expect(placeAvoidingHud({ ...chosen, boxes: [{ x: 900, y: 0, width: 100, height: 14 }] })).toMatchObject({ corner: 'tr', offset: 0 })
    // Hearts in the top right: it slides down past them, still in that corner.
    const hearts = { x: 760, y: 12, width: 228, height: 48 }
    const placed = placeAvoidingHud({ ...chosen, boxes: [hearts] })
    expect(placed.corner).toBe('tr')
    expect(placed.offset).toBeGreaterThan(40)
    expect(placed.offset).toBeLessThan(70)
    expect(placed.cover).toBe(0)
  })

  it('measures how much HUD a place hides (a fully hidden piece is 1, whatever its size)', () => {
    expect(coverOf({ x: 0, y: 0, w: 100, h: 100 }, [{ x: 50, y: 0, width: 100, height: 100 }])).toBeCloseTo(0.5, 5)
    expect(coverOf({ x: 0, y: 0, w: 300, h: 300 }, [{ x: 10, y: 10, width: 40, height: 20 }, { x: 100, y: 100, width: 10, height: 10 }])).toBeCloseTo(2, 5)
  })

  it('a small counter in a big corner panel counts: the panel slides past it', () => {
    const lives = { x: 710, y: 22, width: 66, height: 34 }
    const placed = placeAvoidingHud({ ...base, panel: { width: 264, height: 480 }, view: { width: 802, height: 883 }, corner: 'tr', chosen: true, boxes: [lives] })
    expect(placed).toMatchObject({ corner: 'tr', cover: 0 })
    expect(placed.offset).toBeGreaterThanOrEqual(50)
  })
})

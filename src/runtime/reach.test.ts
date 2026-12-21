import { describe, expect, it } from 'vitest'
import { BoxGeometry, ConeGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry } from 'three'
import { drawnParts, generated, isHud, lookOf, noteCanvasText, ownBoxes, stayingTexts, thingsIn } from './reach'

const box = () => new Mesh(new BoxGeometry(), new MeshBasicMaterial())
function robot(parts = 6, x = 0): Group {
  const g = new Group()
  for (let i = 0; i < parts; i++) {
    const part = box()
    part.position.y = i
    g.add(part)
  }
  g.position.x = x
  return g
}

describe('designs made by code', () => {
  it('counts what is drawn, not what is hidden or an effect', () => {
    const r = robot(6)
    expect(drawnParts(r)).toBe(6)
    r.children[0]!.visible = false
    r.children[1]!.userData.effectPart = true
    ;((r.children[2] as Mesh).material as MeshBasicMaterial).visible = false
    expect(drawnParts(r)).toBe(3)
    r.visible = false
    expect(drawnParts(r)).toBe(0)
  })

  it('looks into a holder of things that stand apart, not into one thing with joints', () => {
    const holder = new Group()
    holder.add(robot(4, -5), robot(4, 0), robot(4, 5))
    expect(thingsIn(holder)).toHaveLength(3)
    const jointed = new Group()
    jointed.add(robot(4, 0), robot(4, 0.5))
    expect(thingsIn(jointed)).toEqual([jointed])
  })

  it('leaves things alone that all differ: they are generated', () => {
    const alike = Array.from({ length: 6 }, () => lookOf(robot(6)))
    expect(generated(alike)).toBe(false)
    const grown = Array.from({ length: 6 }, (_, i) => {
      const g = robot(1 + i)
      g.add(new Mesh(i % 2 ? new SphereGeometry() : new ConeGeometry(), new MeshBasicMaterial()))
      return lookOf(g)
    })
    expect(generated(grown)).toBe(true)
  })
})

describe('UI made by code', () => {
  it('knows a HUD from a board of letters or numbers', () => {
    expect(isHud(['KILLS 00 : 20', 'HEALTH', '+', '100'])).toBe(true)
    expect(isHud(['2', '16', '256', '1024'])).toBe(false)
    expect(isHud(['A', 'K', 'Q', '10', 'J'])).toBe(false)
    expect(isHud(['Score', 'Best'])).toBe(false)
  })

  it('does not count the alike cells of a board', () => {
    const cell = { width: 52, height: 52 }
    expect(ownBoxes([...Array.from({ length: 64 }, () => cell), { width: 200, height: 24 }])).toBe(1)
    expect(ownBoxes([{ width: 90, height: 30 }, { width: 120, height: 30 }, { width: 160, height: 60 }])).toBe(3)
  })

  it('keeps the texts that stay on a canvas, not the ones that fly by', () => {
    const canvas = {}
    for (let t = 0; t <= 1000; t += 20) {
      noteCanvasText(canvas, 'Ammo   30', 100, 100, t)
      noteCanvasText(canvas, '+10', 300, 300 - t, t)
    }
    expect(stayingTexts(canvas, 1000)).toEqual(['Ammo 30'])
    // Painted once and left there: it stays.
    const once = {}
    noteCanvasText(once, 'Level 1', 10, 10, 0)
    expect(stayingTexts(once, 9000)).toEqual(['Level 1'])
  })
})

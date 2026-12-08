import { describe, expect, it } from 'vitest'
import { collectHudBoxes, type HudElement, type HudStyle } from './hud-boxes'

interface Fake extends HudElement {
  style: HudStyle
  text?: string
  children: Fake[]
}

function el(rect: [number, number, number, number], style: HudStyle = {}, children: Fake[] = [], text?: string, tagName = 'DIV'): Fake {
  return {
    tagName,
    style,
    text,
    children,
    childNodes: text ? [{ nodeType: 3, textContent: text }] : [],
    getBoundingClientRect: () => ({ left: rect[0], top: rect[1], width: rect[2], height: rect[3] }),
  }
}

const collect = (root: Fake) => collectHudBoxes(root, (e) => (e as Fake).style)

describe('the HUD boxes the editor hears', () => {
  it('gives what draws (words, backgrounds, pictures), not empty layout boxes; backdrops are looked into', () => {
    const score = el([16, 16, 90, 24], {}, [], 'Score 12')
    const hearts = el([700, 16, 80, 24], {}, [el([700, 16, 24, 24], {}, [], undefined, 'IMG'), el([728, 16, 24, 24], {}, [], undefined, 'IMG')])
    // A full-width row that only lays out its children.
    const row = el([0, 0, 800, 56], {}, [score, hearts])
    const card = el([300, 200, 200, 160], { backgroundColor: 'rgb(20, 20, 30)' })
    const backdrop = el([0, 0, 800, 600], { backgroundColor: 'rgba(0, 0, 0, 0.5)' }, [card])
    const root = el([0, 0, 800, 600], {}, [row, backdrop])
    expect(collect(root)).toEqual([
      { x: 300, y: 200, width: 200, height: 160 },
      { x: 16, y: 16, width: 92, height: 24 },
      { x: 700, y: 16, width: 24, height: 24 },
      { x: 728, y: 16, width: 24, height: 24 },
    ])
  })

  it('leaves out what is hidden, faded out or outside the view', () => {
    const hidden = el([10, 10, 50, 20], { display: 'none' }, [], 'A')
    const faded = el([10, 40, 50, 20], { opacity: '0.02' }, [], 'B')
    const away = el([900, 10, 50, 20], {}, [], 'C')
    const fadedParent = el([0, 0, 200, 200], { opacity: '0.1' }, [el([10, 70, 50, 20], { opacity: '0.4' }, [], 'D')])
    expect(collect(el([0, 0, 800, 600], {}, [hidden, faded, away, fadedParent]))).toEqual([])
  })
})

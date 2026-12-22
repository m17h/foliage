import { describe, expect, it } from 'vitest'
import { applyOwnCss, documentSheet, parseOwnCss, withUrls } from './own-css'

const url = (path: string) => `game://p/${path}`

describe('a UI document’s own CSS', () => {
  it('splits declarations from nested rules, whatever is in quotes and brackets', () => {
    const own = parseOwnCss('letter-spacing: .1em; /* a; b */ background: url("a;b.png"), linear-gradient(red, blue) !important; &:hover { color: red; &::before { content: "}" } } --glow: 3px')
    expect(own.declarations).toEqual([
      { name: 'letter-spacing', value: '.1em', important: false },
      { name: 'background', value: 'url("a;b.png"), linear-gradient(red, blue)', important: true },
      { name: '--glow', value: '3px', important: false },
    ])
    expect(own.rules).toEqual(['&:hover { color: red; &::before { content: "}" } }'])
  })

  it('names project files by path and leaves other addresses alone', () => {
    expect(withUrls('url(assets/frame.png) url("data:image/png;base64,AA") url(#clip)', url)).toBe('url("game://p/assets/frame.png") url("data:image/png;base64,AA") url(#clip)')
  })

  it('sets declarations on the element and gives nested rules a selector', () => {
    const set: string[][] = []
    const e = { style: { setProperty: (...args: string[]) => set.push(args) } } as unknown as HTMLElement
    const sheet = applyOwnCss(e, 'color: gold; &:hover { color: white }', '[data-ui-node="buy"]', url)
    expect(set).toEqual([['color', 'gold', '']])
    expect(sheet).toBe('[data-ui-node="buy"] {\n&:hover { color: white }\n}')
  })

  it('keeps a document’s stylesheet to itself, with #id for its nodes and keyframes outside', () => {
    const sheet = documentSheet('@keyframes pulse { to { scale: 1.1 } } #buy:hover, .x { color: #abc123 } #other { top: 0 }', 'ui/shop.ui.json', new Set(['buy', 'abc123']), url)
    expect(sheet).toBe('@keyframes pulse { to { scale: 1.1 } }\n@scope ([data-ui-doc="ui/shop.ui.json"]) {\n[data-ui-node="buy"]:hover, .x { color: #abc123 }\n#other { top: 0 }\n}')
  })
})

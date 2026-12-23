import { describe, expect, it } from 'vitest'
import { swapCssColor, swapShownColors } from './live-words'

const CSS = '/* bubbles */ .scrap { background: #fbf3e1; border: 1px solid #FFF }\n.scrap.loud { background:#fbf3e1cc }\n@media (min-width: 1px) { .tip { color: #fff } }'

describe('a color of the CSS on the page', () => {
  it('changes only in its rule and property', () => {
    expect(swapCssColor(CSS, { selector: '.scrap', property: 'background' }, '#fbf3e1', '#ff0000')).toBe(CSS.replace('#fbf3e1;', '#ff0000;'))
    expect(swapCssColor(CSS, { selector: '.scrap', property: 'border' }, '#ffffff', '#000000')).toBe(CSS.replace('#FFF', '#000000'))
  })

  it('keeps how see-through it is, and reaches rules inside others', () => {
    expect(swapCssColor(CSS, { selector: '.scrap.loud', property: 'background' }, '#fbf3e1', '#ff0000')).toContain('background:#ff0000cc')
    expect(swapCssColor(CSS, { selector: '.tip', property: 'color' }, '#ffffff', '#ff0000')).toContain('.tip { color: #ff0000 }')
  })

  it('leaves the page alone when it is not there', () => {
    expect(swapCssColor(CSS, { selector: '.gone', property: 'color' }, '#ffffff', '#ff0000')).toBeNull()
    const sheets = [{ textContent: CSS }, { textContent: null }]
    expect(swapShownColors(sheets, { selector: '.scrap', property: 'color' }, '#ffffff', '#ff0000')).toBe(0)
    expect(sheets[0]!.textContent).toBe(CSS)
  })
})

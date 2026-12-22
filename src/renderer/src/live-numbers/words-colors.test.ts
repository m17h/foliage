import { describe, expect, it, vi } from 'vitest'
import type { LiveNumber } from '@shared/live-numbers/format'

vi.stubGlobal('window', { bridge: { invoke: vi.fn(), on: vi.fn(() => () => undefined) } })
const { colorNames, colorsOnScreen } = await import('./words')

const color = (selector: string, label: string) => ({ id: label, label, css: { property: 'color', selector } }) as unknown as LiveNumber

describe('the colors of what was clicked', () => {
  const all = [color('#hud .panel', 'Panel background'), color('.scrap', 'Scrap background'), color('.scrap.loud', 'Scrap loud background'), color('.tip, .panel .scrap:hover', 'Scrap hover text color'), color('b', 'B text color')]

  it('are those of the rules for its classes, its own before those around it', () => {
    expect(colorsOnScreen({ classes: [['scrap'], ['panel', 'x']] }, all).map((n) => n.label)).toEqual(['Scrap background', 'Scrap hover text color', 'Panel background'])
    expect(colorsOnScreen({ classes: [['loud', 'scrap']] }, all).map((n) => n.label)).toEqual(['Scrap background', 'Scrap loud background', 'Scrap hover text color'])
    expect(colorsOnScreen({}, all)).toEqual([])
  })

  it('are named without the word they share', () => {
    expect(colorNames([all[1]!, all[2]!])).toEqual(['Background', 'Loud background'])
    expect(colorNames([all[0]!, all[1]!])).toEqual(['Panel background', 'Scrap background'])
    expect(colorNames([all[1]!])).toEqual(['Background'])
  })
})

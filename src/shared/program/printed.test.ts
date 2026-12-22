import { describe, expect, it } from 'vitest'
import { PRINTED_MOST, printedLines, printer } from './printed'

describe('what a program prints', () => {
  it('comes back whole: long lines, objects, short lists of numbers', () => {
    const { lines, print } = printer()
    print('table', 'x'.repeat(2000))
    print({ a: 1 }, Float32Array.of(0.1, 0.25), new Float32Array(48000))
    expect(lines).toEqual([`table ${'x'.repeat(2000)}`, '{"a":1} Float32Array(2) [0.1, 0.25] Float32Array(48000)'])
  })

  it('says when something is left out, once', () => {
    const { lines, print } = printer()
    for (let i = 0; i < 400; i++) print('y'.repeat(99))
    expect(lines.at(-1)).toMatch(/left out/)
    expect(lines.filter((l) => /left out/.test(l))).toHaveLength(1)
    expect(lines.join('\n').length).toBeLessThan(PRINTED_MOST + 200)
    expect(printedLines(lines).filter((l) => /left out/.test(l))).toHaveLength(1)
    expect(printedLines('no list')).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { formatNumber, numberFieldText } from './number'

const base = { draft: null, typed: false, scrubValue: null, value: 2.5, mixed: false, precision: 3, unit: ' m' }

describe('numberFieldText', () => {
  it('shows the value with its unit when not editing', () => {
    expect(numberFieldText(base)).toBe('2.5 m')
    expect(numberFieldText({ ...base, mixed: true })).toBe('—')
    expect(numberFieldText({ ...base, scrubValue: 4 })).toBe('4 m')
  })

  it('shows what is typed while it is typed', () => {
    expect(numberFieldText({ ...base, draft: '7+1', typed: true })).toBe('7+1')
    // Typed text stays even when the value changes underneath (the person is still typing).
    expect(numberFieldText({ ...base, draft: '7+1', typed: true, value: 9 })).toBe('7+1')
  })

  it('follows the value once Enter committed the typed text (a stale draft never shows)', () => {
    // Typed 3, Enter: the field stays focused showing "3".
    expect(numberFieldText({ ...base, draft: '3', typed: false, value: 3 })).toBe('3')
    // Another object selected (its value is 0.25): the field shows 0.25, not the 3 typed for the first.
    expect(numberFieldText({ ...base, draft: '3', typed: false, value: 0.25 })).toBe('0.25')
    // Undo back to 2.5.
    expect(numberFieldText({ ...base, draft: '3', typed: false })).toBe(formatNumber(2.5, 3))
  })

  it('keeps an empty field for mixed values until something is typed', () => {
    expect(numberFieldText({ ...base, draft: '', typed: false, mixed: true })).toBe('')
  })
})

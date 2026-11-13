import { describe, expect, it } from 'vitest'
import { isMouseCode, keyDisplayName, mouseButtonCode } from './key-names'

describe('key names', () => {
  it('names letters, digits and common keys', () => {
    expect(keyDisplayName('KeyE')).toBe('E')
    expect(keyDisplayName('Digit7')).toBe('7')
    expect(keyDisplayName('Space')).toBe('Space')
    expect(keyDisplayName('Escape')).toBe('Esc')
    expect(keyDisplayName('ArrowUp')).toBe('Up Arrow')
    expect(keyDisplayName('Numpad4')).toBe('Numpad 4')
    expect(keyDisplayName('NumpadEnter')).toBe('Numpad Enter')
    expect(keyDisplayName('F5')).toBe('F5')
    expect(keyDisplayName('Slash')).toBe('/')
  })

  it('names modifiers by side and platform', () => {
    expect(keyDisplayName('ShiftLeft')).toBe('Left Shift')
    expect(keyDisplayName('ControlRight')).toBe('Right Ctrl')
    expect(keyDisplayName('ControlRight', 'mac')).toBe('Right Control')
    expect(keyDisplayName('AltLeft', 'mac')).toBe('Left Option')
    expect(keyDisplayName('MetaLeft')).toBe('Left Windows')
    expect(keyDisplayName('MetaLeft', 'mac')).toBe('Left Command')
  })

  it('names mouse buttons', () => {
    expect(keyDisplayName('Mouse0')).toBe('Left mouse button')
    expect(keyDisplayName('Mouse1')).toBe('Middle mouse button')
    expect(keyDisplayName('Mouse2')).toBe('Right mouse button')
    expect(mouseButtonCode(2)).toBe('Mouse2')
    expect(isMouseCode('Mouse0')).toBe(true)
    expect(isMouseCode('KeyM')).toBe(false)
  })

  it('falls back to readable words', () => {
    expect(keyDisplayName('AudioVolumeUp')).toBe('Audio Volume Up')
    expect(keyDisplayName('')).toBe('None')
  })
})

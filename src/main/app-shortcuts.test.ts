import { describe, expect, it } from 'vitest'
import { playShortcut } from './app-shortcuts'

const key = (k: string, mods: Partial<{ shift: boolean; control: boolean; meta: boolean; alt: boolean }> = {}) => ({ key: k, shift: false, control: false, meta: false, alt: false, ...mods })

describe('play keys forwarded from the game frame', () => {
  it('maps F5, F6, F7 and Shift+F5', () => {
    expect(playShortcut(key('F5'))).toBe('play.toggle')
    expect(playShortcut(key('F5', { shift: true }))).toBe('play.restart')
    expect(playShortcut(key('F6'))).toBe('play.pause')
    expect(playShortcut(key('F7'))).toBe('play.step')
    expect(playShortcut(key('F8'))).toBe('agent.point')
  })
  it('leaves other keys and chords alone', () => {
    expect(playShortcut(key('F6', { shift: true }))).toBeNull()
    expect(playShortcut(key('F5', { control: true }))).toBeNull()
    expect(playShortcut(key('F7', { alt: true }))).toBeNull()
    expect(playShortcut(key('F9'))).toBeNull()
    expect(playShortcut(key('k', { control: true }))).toBeNull()
  })
})

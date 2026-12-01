/**
 * Play in the editor keeps the player's settings (runtime/settings.ts) per
 * project, apart from the saved progress: clearing progress keeps them.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { parseGameEnvelope } from './protocol'
import { clearPlaySave, MAX_PLAY_SETTINGS, readPlaySave, readPlaySettings, setSavedProgressProject, writePlaySave, writePlaySettings } from './saved-progress'

const wrap = (message: unknown) => ({ channel: 'age-game', message })

function fakeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  }
}

const g = globalThis as { localStorage?: Storage }
const had = g.localStorage
afterEach(() => {
  if (had === undefined) delete g.localStorage
  else g.localStorage = had
  setSavedProgressProject(null)
})

describe('settings from Play', () => {
  it('are kept per project and survive Clear saved progress', () => {
    g.localStorage = fakeStorage()
    setSavedProgressProject('C:\\Games\\One')
    writePlaySave('C:\\Games\\One', '{"save":1}')
    writePlaySettings('C:\\Games\\One', '{"settings":1}')
    expect(readPlaySettings('c:/games/one')).toBe('{"settings":1}')
    expect(readPlaySettings('C:\\Games\\Two')).toBeNull()
    clearPlaySave()
    expect(readPlaySave('C:\\Games\\One')).toBeNull()
    expect(readPlaySettings('C:\\Games\\One')).toBe('{"settings":1}')
    writePlaySettings('C:\\Games\\One', 'x'.repeat(MAX_PLAY_SETTINGS + 1))
    expect(readPlaySettings('C:\\Games\\One')).toBe('{"settings":1}')
    writePlaySettings('C:\\Games\\One', null)
    expect(readPlaySettings('C:\\Games\\One')).toBeNull()
  })

  it('the game’s "settings" message is accepted; too big is refused', () => {
    expect(parseGameEnvelope(wrap({ type: 'settings', data: '{}' }))).toEqual({ type: 'settings', data: '{}' })
    expect(parseGameEnvelope(wrap({ type: 'settings', data: null }))).toEqual({ type: 'settings', data: null })
    expect(parseGameEnvelope(wrap({ type: 'settings', data: 'x'.repeat(300_000) }))).toBeNull()
  })
})

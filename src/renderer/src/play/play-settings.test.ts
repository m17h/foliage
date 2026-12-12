/**
 * Play in the editor keeps the player's settings (runtime/settings.ts) per
 * project, apart from the saved progress: clearing progress keeps them.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { parseGameEnvelope } from './protocol'
import { clearPlaySave, MAX_PLAY_SETTINGS, readPlaySave, readPlaySettings, setPlaySaveOwner, setSavedProgressProject, useSavedProgress, writePlaySave, writePlaySettings } from './saved-progress'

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
  setPlaySaveOwner('player')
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

  it("Claude's play tests keep progress of their own: the person's next Play starts fresh, and theirs is untouched", () => {
    g.localStorage = fakeStorage()
    setSavedProgressProject('C:\Games\One')
    writePlaySave('C:\Games\One', '{"mine":1}')
    setPlaySaveOwner('claude')
    expect(readPlaySave('C:\Games\One')).toBeNull()
    writePlaySave('C:\Games\One', '{"test":1}')
    expect(readPlaySave('C:\Games\One')).toBe('{"test":1}')
    // The menu's "has saved progress" is about the person's own.
    expect(useSavedProgress.getState().has).toBe(true)
    setPlaySaveOwner('player')
    expect(readPlaySave('C:\Games\One')).toBe('{"mine":1}')
    // Clear saved progress forgets both.
    clearPlaySave()
    expect(readPlaySave('C:\Games\One')).toBeNull()
    expect(readPlaySave('C:\Games\One', 'claude')).toBeNull()
  })

  it('discards check saves and routes delayed saves to the owner of the stopped frame', () => {
    g.localStorage = fakeStorage()
    setSavedProgressProject('/game')
    writePlaySave('/game', 'player')
    writePlaySave('/game', 'agent', 'claude')
    setPlaySaveOwner('check')
    expect(readPlaySave('/game')).toBeNull()
    writePlaySave('/game', 'during check')
    expect(readPlaySave('/game')).toBeNull()
    setPlaySaveOwner('player')
    writePlaySave('/game', 'late check', 'check')
    writePlaySave('/game', 'late agent', 'claude')
    expect(readPlaySave('/game')).toBe('player')
    expect(readPlaySave('/game', 'claude')).toBe('late agent')
    expect(g.localStorage.length).toBe(2)
  })

  it('the game’s "settings" message is accepted; too big is refused', () => {
    expect(parseGameEnvelope(wrap({ type: 'settings', data: '{}' }))).toEqual({ type: 'settings', data: '{}' })
    expect(parseGameEnvelope(wrap({ type: 'settings', data: null }))).toEqual({ type: 'settings', data: null })
    expect(parseGameEnvelope(wrap({ type: 'settings', data: 'x'.repeat(300_000) }))).toBeNull()
  })
})

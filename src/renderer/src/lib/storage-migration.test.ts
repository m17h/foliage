import { describe, expect, it } from 'vitest'
import { migrateStorageKeys } from './storage-migration'

/** A Storage over a Map, enough for the migration. */
function memoryStorage(initial: Record<string, string>): Storage & { entries(): Record<string, string> } {
  const map = new Map(Object.entries(initial))
  return {
    get length() { return map.size },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    entries: () => Object.fromEntries(map),
  }
}

describe('localStorage keys under the new name', () => {
  it('copies the editor keys saved under the old prefix, keeps newer values and unrelated keys', () => {
    const storage = memoryStorage({
      'age.shell.layout.v1': '{"sizes":{"agent":30}}',
      'age.agent.prefs': '{"mode":"auto"}',
      'foliage.agent.prefs': '{"mode":"ask"}',
      'assets.view': 'list',
    })
    expect(migrateStorageKeys(storage)).toBe(1)
    expect(storage.entries()).toEqual({
      'age.shell.layout.v1': '{"sizes":{"agent":30}}',
      'age.agent.prefs': '{"mode":"auto"}',
      'foliage.agent.prefs': '{"mode":"ask"}',
      'assets.view': 'list',
      'foliage.shell.layout.v1': '{"sizes":{"agent":30}}',
    })
    // Once copied, nothing more happens.
    expect(migrateStorageKeys(storage)).toBe(0)
  })
})

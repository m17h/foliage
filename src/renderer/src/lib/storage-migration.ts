/**
 * The editor's localStorage keys under the product's new name.
 *
 * Before the rename to Foliage the editor's own keys started with `age.`
 * (`age.shell.layout.v1`, `age.agent.prefs`...); they start with `foliage.`
 * now. Imported first by main.tsx, so it runs before any store reads its key:
 * every old key the new name doesn't have yet is copied over (layout, panels,
 * agent preferences, console filters... stay as the user left them). The old
 * keys are left in place; nothing reads them any more.
 */
import { LEGACY } from '@shared/naming'

export const STORAGE_PREFIX = 'foliage.'

/** Copies `age.*` keys to `foliage.*` where the new key is missing. Returns how many were copied. */
export function migrateStorageKeys(storage: Storage): number {
  const keys: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key?.startsWith(LEGACY.storagePrefix)) keys.push(key)
  }
  let copied = 0
  for (const key of keys) {
    const next = STORAGE_PREFIX + key.slice(LEGACY.storagePrefix.length)
    const value = storage.getItem(key)
    if (value === null || storage.getItem(next) !== null) continue
    storage.setItem(next, value)
    copied++
  }
  return copied
}

try {
  if (typeof localStorage !== 'undefined') migrateStorageKeys(localStorage)
} catch {
  // Storage unavailable or full: the defaults apply.
}

/**
 * Remembers whether a "More" disclosure is open, per kind of section (not per
 * object): opening More on one sprite opens it on every sprite, and it stays
 * open next time. Every open disclosure of the same kind follows a change at
 * once. Stored in localStorage under `ui.more.<id>`.
 */

type Listener = (open: boolean) => void

export interface DisclosureStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const PREFIX = 'ui.more.'

function defaultStorage(): DisclosureStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function createDisclosureMemory(storage: () => DisclosureStorage | null = defaultStorage) {
  const listeners = new Map<string, Set<Listener>>()
  const cache = new Map<string, boolean>()

  const read = (id: string, fallback = false): boolean => {
    const cached = cache.get(id)
    if (cached !== undefined) return cached
    try {
      const raw = storage()?.getItem(PREFIX + id) ?? null
      return raw === null ? fallback : raw === '1'
    } catch {
      return fallback
    }
  }

  const write = (id: string, open: boolean): void => {
    cache.set(id, open)
    try {
      storage()?.setItem(PREFIX + id, open ? '1' : '0')
    } catch {
      /* storage unavailable: remembered for this session only */
    }
    for (const listener of listeners.get(id) ?? []) listener(open)
  }

  const subscribe = (id: string, listener: Listener): (() => void) => {
    let set = listeners.get(id)
    if (!set) listeners.set(id, (set = new Set()))
    set.add(listener)
    return () => {
      set.delete(listener)
      if (!set.size) listeners.delete(id)
    }
  }

  return { read, write, subscribe }
}

export const disclosureMemory = createDisclosureMemory()

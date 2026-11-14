import { describe, expect, it, vi } from 'vitest'
import { VIEWPORT_KEYS, findConflicts, normalizeKeys, undeclaredOverrides } from './shortcut-table'

// The command table imports the editor's stores; give them the little they read at import time.
vi.hoisted(() => {
  const store = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  g.window = Object.assign(globalThis, { bridge: { invoke: async () => null, on: () => () => {}, send: () => {} }, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
})

async function bindings() {
  const { COMMANDS } = await import('./commands')
  return Object.entries(COMMANDS).map(([id, c]) => ({ id, keys: (c as { keys?: readonly string[] }).keys ?? [] }))
}

describe('keyboard shortcuts', () => {
  it('normalizes bindings', () => {
    expect(normalizeKeys('Shift+Mod+]')).toBe('mod+shift+]')
    expect(normalizeKeys('mod+shift+v')).toBe(normalizeKeys('Mod+Shift+V'))
  })

  it('gives every command its own keys', async () => {
    expect(findConflicts(await bindings())).toEqual([])
    expect(findConflicts([{ id: 'a', keys: ['Mod+C'] }, { id: 'b', keys: ['mod+c'] }])).toEqual(['mod+c: a and b'])
  })

  it('has the keys added on November 14 and copy and paste', async () => {
    const all = new Map((await bindings()).flatMap((b) => b.keys.map((k) => [normalizeKeys(k), b.id] as const)))
    expect(all.get('b')).toBe('world.brush')
    expect(all.get('h')).toBe('world.hide')
    expect(all.get('alt+h')).toBe('world.showHidden')
    expect(all.get('end')).toBe('world.dropToGround')
    expect(all.get('mod+g')).toBe('world.group')
    expect(all.get('mod+shift+l')).toBe('world.lock')
    expect(all.get('mod+k')).toBe('help.palette')
    expect(all.get('mod+c')).toBe('edit.copy')
    expect(all.get('mod+x')).toBe('edit.cut')
    expect(all.get('mod+v')).toBe('edit.paste')
    expect(all.get('mod+shift+v')).toBe('edit.pasteInPlace')
  })

  it('lets viewport keys take a command key only where that is meant', async () => {
    expect(undeclaredOverrides(await bindings(), VIEWPORT_KEYS)).toEqual([])
    expect(VIEWPORT_KEYS.find((k) => k.keys === 'E')?.replaces).toBe('tool.rotate')
  })
})

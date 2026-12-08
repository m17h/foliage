/**
 * Keys that are not commands: they work while something is going on in the
 * viewport (a brush is out, an object is being dragged, Repeat is open). The
 * Keyboard shortcuts dialog lists them under the commands' own keys, and the
 * test checks that none of them collides with a command except where the
 * collision is meant (`replaces`: the brush's E instead of the Rotate tool).
 * Pure, so it is tested without a window.
 */

export interface ContextKey {
  keys: string
  /** A second key shown beside the first ("]" with "["). */
  also?: string
  label: string
  /** When it works, in a few words. */
  when: string
  /** A command whose key this one takes over while it applies (documented on purpose). */
  replaces?: string
}

export const VIEWPORT_KEYS: readonly ContextKey[] = [
  { keys: '[', also: ']', label: 'Brush size', when: 'A brush is out' },
  { keys: 'Shift+[', also: 'Shift+]', label: 'Brush strength', when: 'A brush is out' },
  { keys: 'E', label: 'Eraser on or off', when: 'A brush is out', replaces: 'tool.rotate' },
  { keys: 'Shift', label: 'Hold to erase or lower', when: 'A brush is out' },
  { keys: 'Escape', label: 'Put the brush away', when: 'A brush is out', replaces: 'edit.deselect' },
  { keys: 'Shift', label: 'Hold to slide along surfaces', when: 'Moving an object' },
  { keys: 'Ctrl', label: 'Hold to move freely (or snap)', when: 'Moving an object' },
  { keys: 'Alt', label: 'Drag the arrows to copy', when: 'Moving an object' },
  { keys: 'Enter', label: 'Keep the copies', when: 'Repeat is open' },
  { keys: 'F2', label: 'Rename', when: 'In the Objects panel' },
  { keys: 'Shift', label: 'Shift+click adds to the selection', when: 'The game is paused' },
  { keys: 'Alt', label: 'Alt+click picks what is behind', when: 'The game is paused' },
  { keys: 'Ctrl', label: 'Hold while dragging to snap (or not)', when: 'The game is paused' },
  { keys: 'Escape', label: 'Cancel a drag', when: 'The game is paused', replaces: 'edit.deselect' },
  { keys: 'Left', also: 'Right', label: 'Nudge the selection (2D objects: one pixel, Shift: one grid cell; UI pieces: 1 px, Shift: 10 px)', when: 'The game is paused' },
]

/** The viewport keys grouped by when they work, in order. */
export function viewportKeyGroups(keys: readonly ContextKey[] = VIEWPORT_KEYS): { when: string; keys: ContextKey[] }[] {
  const out: { when: string; keys: ContextKey[] }[] = []
  for (const k of keys) {
    const group = out.find((g) => g.when === k.when)
    if (group) group.keys.push(k)
    else out.push({ when: k.when, keys: [k] })
  }
  return out
}

/** "Mod+Shift+]" and "mod+shift+]" are the same binding; modifiers in a fixed order. */
export function normalizeKeys(keys: string): string {
  const parts = keys.split('+').map((p) => p.trim().toLowerCase())
  const key = parts.pop() ?? ''
  const mods = ['mod', 'ctrl', 'alt', 'shift'].filter((m) => parts.includes(m))
  return [...mods, key].join('+')
}

export interface Binding {
  id: string
  keys: readonly string[]
}

/** Pairs of commands bound to the same keys. */
export function findConflicts(bindings: readonly Binding[]): string[] {
  const seen = new Map<string, string>()
  const out: string[] = []
  for (const b of bindings) {
    for (const k of b.keys) {
      const key = normalizeKeys(k)
      const other = seen.get(key)
      if (other && other !== b.id) out.push(`${key}: ${other} and ${b.id}`)
      else seen.set(key, b.id)
    }
  }
  return out
}

/** Context keys that take a command's key without saying so. */
export function undeclaredOverrides(bindings: readonly Binding[], context: readonly ContextKey[]): string[] {
  const byKey = new Map<string, string>()
  for (const b of bindings) for (const k of b.keys) byKey.set(normalizeKeys(k), b.id)
  return context.filter((c) => byKey.has(normalizeKeys(c.keys)) && byKey.get(normalizeKeys(c.keys)) !== c.replaces).map((c) => `${c.keys} (${c.label}) takes ${byKey.get(normalizeKeys(c.keys))}`)
}

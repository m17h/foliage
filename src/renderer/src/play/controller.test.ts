import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, type SceneDoc } from '@shared/scene'
import { addEntity, createEntity, updateEntity } from '@shared/scene-ops'
import type { ConsoleEntry } from '@shared/play'
import { DEFAULT_CONTROLS } from '@shared/controls'

let paramChanges: typeof import('./controller').paramChanges
let controlsForReady: typeof import('./controller').controlsForReady
let selectConsole: typeof import('./agent').selectConsole
let toConsoleLine: typeof import('./agent').toConsoleLine

beforeAll(async () => {
  // The controller reaches the main process through window.bridge; nothing here calls it.
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(), on: () => () => undefined, send: vi.fn() } })
  ;({ paramChanges, controlsForReady } = await import('./controller'))
  ;({ selectConsole, toConsoleLine } = await import('./agent'))
})

function scene(): SceneDoc {
  let doc = createEmptyScene('Test')
  doc = addEntity(doc, createEntity('box', { id: 'player', components: { mesh: { shape: 'box' }, behaviors: { Mover: { speed: 2 }, Jumper: {} } } as never }))
  doc = addEntity(doc, createEntity('box', { id: 'enemy', components: { behaviors: { Mover: { speed: 1 } } } as never }))
  return doc
}

describe('controls for a starting game', () => {
  it('are sent when the editor has a controls file or edits, and not for untouched defaults (the game reads the same)', () => {
    expect(controlsForReady({ doc: DEFAULT_CONTROLS, exists: false })).toBeNull()
    expect(controlsForReady({ doc: DEFAULT_CONTROLS, exists: true })).toBe(DEFAULT_CONTROLS)
    const edited = { ...DEFAULT_CONTROLS, actions: [] }
    expect(controlsForReady({ doc: edited, exists: false })).toBe(edited)
  })
})

describe('live parameter edits', () => {
  it('sends the full override map of each behavior whose values changed', () => {
    const before = scene()
    const after = updateEntity(before, 'player', { components: { behaviors: { Mover: { speed: 5, turn: true }, Jumper: {} } } })
    expect(paramChanges(before, after)).toEqual([{ type: 'set-params', entityId: 'player', behavior: 'Mover', params: { speed: 5, turn: true } }])
  })

  it('ignores unchanged values, other components, added behaviors and new entities', () => {
    const before = scene()
    expect(paramChanges(before, before)).toEqual([])
    const sameValues = updateEntity(before, 'player', { components: { behaviors: { Mover: { speed: 2 }, Jumper: {} } } })
    expect(paramChanges(before, sameValues)).toEqual([])
    const moved = updateEntity(before, 'enemy', { transform: { position: [1, 2, 3] } })
    expect(paramChanges(before, moved)).toEqual([])
    const added = updateEntity(before, 'enemy', { components: { behaviors: { Mover: { speed: 1 }, Spinner: { rate: 3 } } } })
    expect(paramChanges(before, added)).toEqual([])
    const withNew = addEntity(before, createEntity('box', { id: 'new', components: { behaviors: { Mover: { speed: 9 } } } as never }))
    expect(paramChanges(before, withNew)).toEqual([])
  })

  it('reports a reset to defaults as an empty map', () => {
    const before = scene()
    const after = updateEntity(before, 'enemy', { components: { behaviors: { Mover: {} } } })
    expect(paramChanges(before, after)).toEqual([{ type: 'set-params', entityId: 'enemy', behavior: 'Mover', params: {} }])
  })
})

describe('console lines for agents', () => {
  const entries: ConsoleEntry[] = Array.from({ length: 50 }, (_, i) => ({
    id: i + 1,
    time: i,
    level: i === 10 ? 'error' : 'log',
    source: 'game',
    text: i === 10 ? 'x'.repeat(5000) : `line ${i + 1}`,
    count: 1,
    ...(i === 10 ? { location: { file: 'behaviors/A.ts', line: 3, column: 7 }, stack: 'Error\n at a\n at b\n at c\n at d\n at e\n at f\n at g\n at h', origin: { behavior: 'A', hook: 'update' } } : {}),
  }))

  it('returns the newest lines, oldest first, and how many were left out', () => {
    const { lines, omitted } = selectConsole(entries, { limit: 5 })
    expect(lines.map((l) => l.id)).toEqual([46, 47, 48, 49, 50])
    expect(omitted).toBe(45)
    const since = selectConsole(entries, { sinceId: 47, limit: 30 })
    expect(since.lines.map((l) => l.id)).toEqual([48, 49, 50])
    expect(since.omitted).toBe(0)
    const first = selectConsole(entries, { sinceId: 5, limit: 3, fromStart: true })
    expect(first.lines.map((l) => l.id)).toEqual([6, 7, 8])
  })

  it('shortens text and stacks and formats the location', () => {
    const line = toConsoleLine(entries[10]!)
    expect(line.text.length).toBe(1001)
    expect(line.at).toBe('behaviors/A.ts:3:7')
    expect(line.origin).toEqual({ behavior: 'A', hook: 'update' })
    expect(line.stack!.split('\n')).toHaveLength(6)
    expect(toConsoleLine(entries[0]!)).toEqual({ id: 1, level: 'log', source: 'game', text: 'line 1', count: 1 })
  })
})

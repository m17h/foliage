import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SaveReport } from '@/store/flush-editor'

const saves = vi.hoisted(() => ({ next: { ok: true, unsaved: [] } as SaveReport }))
vi.mock('@/store/flush-editor', async (original) => ({
  ...await original<typeof import('@/store/flush-editor')>(),
  flushEditorSaves: vi.fn(async () => saves.next),
}))

const invoke = vi.fn()
let exportStore: typeof import('./store')

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', { bridge: { invoke, on: vi.fn(() => () => undefined), send: vi.fn() } })
  exportStore = await import('./store')
})
beforeEach(() => {
  invoke.mockReset()
  invoke.mockImplementation(async () => ({ ok: true, folder: 'C:/out', files: [] }))
  saves.next = { ok: true, unsaved: [] }
})

describe('exporting waits for the editor to have saved what the user sees', () => {
  it('stops the export and says which document could not be saved', async () => {
    saves.next = { ok: false, unsaved: [{ what: 'a tile map', path: 'maps/cave.tilemap.json', error: 'disk full' }] }
    const result = await exportStore.startExport({ name: 'Game', folder: 'C:/out', web: false })
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toBe("Couldn't save a tile map maps/cave.tilemap.json (disk full). The game wasn't exported, so it won't miss your latest changes. Fix that, then export again.")
    expect(invoke.mock.calls.some((c) => c[0] === 'export:run')).toBe(false)
    expect(exportStore.useExportStore.getState()).toMatchObject({ phase: 'failed', open: true })
  })

  it('exports once everything is saved', async () => {
    await exportStore.startExport({ name: 'Game', folder: 'C:/out', web: false })
    expect(invoke).toHaveBeenCalledWith('export:run', expect.objectContaining({ name: 'Game', folder: 'C:/out' }))
  })
})

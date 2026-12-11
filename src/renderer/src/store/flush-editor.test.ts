import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInventory, emptyTable, serializeDataTable } from '@shared/game-data/format'
import { emptyUiDoc, serializeUiDoc } from '@shared/ui-doc/format'
import { createEmptyScene, serializeScene } from '@shared/scene'

let data: typeof import('@/game-data/store')
let ui: typeof import('@/ui-docs/store')
let editor: typeof import('./flush-editor')
const invoke = vi.fn(async () => null)
const disk = new Map<string, string>()
const failed = new Set<string>()
const table = 'data/fruit.data.json'
const hud = 'ui/hud.ui.json'
const full = { ok: false as const, error: 'disk full' }
const ok = { ok: true as const }
function delayedWrite() {
  let resolve!: (result: typeof ok | typeof full) => void
  const promise = new Promise<typeof ok | typeof full>((r) => { resolve = r })
  write.mockImplementationOnce(() => promise)
  return resolve
}
const read = async (path: string) => disk.get(path) ?? null
const write = vi.fn(async (path: string, text: string) => {
  if (failed.has(path)) return full
  disk.set(path, text)
  return ok
})
const remove = vi.fn(async (path: string) => {
  if (failed.has(path)) return full
  disk.delete(path)
  return ok
})
const connect = async () => {
  ui.connectUiDocs({ read, write })
  await data.connectGameData({ list: async () => [...disk.keys()], read, write, remove })
  await ui.loadUiDoc(hud)
}

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke, on: () => () => undefined, send: vi.fn() }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  data = await import('@/game-data/store')
  ui = await import('@/ui-docs/store')
  editor = await import('./flush-editor')
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(async () => {
  vi.clearAllMocks()
  disk.clear()
  failed.clear()
  disk.set(hud, serializeUiDoc(emptyUiDoc('Score', 'hud')))
  await connect()
})

describe('save verification for screens and game data', () => {
  it('reports both failed files even after unrelated saves succeed, then retries only the failures', async () => {
    failed.add(hud)
    failed.add(table)
    ui.replaceUiDoc(hud, emptyUiDoc('New score', 'hud'), 'Rename')
    data.addTable(emptyTable('Fruit'))
    expect((await editor.flushEditorSaves()).ok).toBe(false)
    const menu = 'ui/menu.ui.json'
    disk.set(menu, serializeUiDoc(emptyUiDoc('Menu')))
    await ui.loadUiDoc(menu)
    ui.replaceUiDoc(menu, emptyUiDoc('New menu'), 'Rename')
    data.addInventory(emptyInventory('Bag'))
    await Promise.all([data.flushGameData(), ui.flushUiDocs()])
    expect(data.gameDataStore.getState().saveError).toContain(table)
    expect(ui.uiDocsStore.getState().saveError).toContain(hud)
    expect(editor.unsavedDocuments()).toEqual([
      { what: 'a screen', path: hud, error: 'disk full' },
      { what: 'game data', path: table, error: 'disk full' },
    ])
    const { saveEverything } = await import('@/export/store')
    expect(await saveEverything()).toContain("wasn't exported")
    failed.clear()
    write.mockClear()
    expect(await saveEverything()).toBeNull()
    expect(write.mock.calls.map(([path]) => path).sort()).toEqual([table, hud])
    expect(disk.get(hud)).toContain('New score')
    expect(disk.get(table)).toContain('Fruit')
    expect(ui.uiDocsStore.getState().saveError).toBeNull()
    expect(data.gameDataStore.getState().saveError).toBeNull()
  })

  it('keeps a failed removal after a rename, and retries it even though the old entry is gone', async () => {
    data.addTable(emptyTable('Fruit'))
    await data.flushGameData()
    failed.add(table)
    data.renameTableId('fruit', 'food')
    expect((await editor.flushEditorSaves()).unsaved).toEqual([{ what: 'game data', path: table, error: 'disk full' }])
    expect(data.getTable('fruit')).toBeNull()
    expect(disk.has('data/food.data.json')).toBe(true)
    expect(disk.has(table)).toBe(true)
    failed.clear()
    expect((await editor.flushEditorSaves()).ok).toBe(true)
    expect(disk.has(table)).toBe(false)
  })

  it('does not retry over an outside change, including a file pending deletion', async () => {
    data.addTable(emptyTable('Fruit'))
    await data.flushGameData()
    failed.add(table)
    failed.add(hud)
    data.removeDataFile(table)
    ui.replaceUiDoc(hud, emptyUiDoc('My score', 'hud'), 'Rename')
    await editor.flushEditorSaves()
    failed.clear()
    disk.set(table, serializeDataTable(emptyTable('Outside fruit')))
    disk.set(hud, serializeUiDoc(emptyUiDoc('Outside score', 'hud')))
    await ui.fileChanged(hud)
    await data.dataFileChanged(table)
    vi.clearAllMocks()
    const result = await editor.flushEditorSaves()
    expect(result.unsaved.map((f) => f.path)).toEqual([hud, table])
    expect(editor.describeUnsaved(result)).toContain('outside the editor')
    expect(write).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(ui.getUiDoc(hud)?.name).toBe('My score')
    data.undoData()
    ui.undoUiDoc()
    await vi.waitFor(() => {
      expect(data.getTable('fruit')?.name).toBe('Outside fruit')
      expect(ui.getUiDoc(hud)?.name).toBe('Outside score')
    })
    expect(editor.unsavedDocuments()).toEqual([])
    expect(write).not.toHaveBeenCalled()
  })

  it('clears an undone failure and waits for the latest queued edit', async () => {
    failed.add(table)
    data.addTable(emptyTable('Fruit'))
    await data.flushGameData()
    data.undoData()
    expect(editor.unsavedDocuments()).toEqual([])
    const finish = delayedWrite()
    ui.replaceUiDoc(hud, emptyUiDoc('First'), 'Rename')
    ui.replaceUiDoc(hud, emptyUiDoc('Second'), 'Rename')
    const report = editor.flushEditorSaves()
    finish(full)
    expect((await report).ok).toBe(true)
    expect(disk.get(hud)).toContain('Second')
  })

  it('does not carry late failures or queued edits into another project', async () => {
    const finish = delayedWrite()
    data.addTable(emptyTable('Fruit'))
    data.changeTable('fruit', 'Rename', (doc) => ({ ...doc, name: 'New fruit' }))
    const settling = data.flushGameData()
    await connect()
    finish(full)
    await settling
    expect((await editor.flushEditorSaves()).ok).toBe(true)
    expect(data.gameDataStore.getState().saveError).toBeNull()
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('blocks Play and project close before using a stale copy on disk', async () => {
    const { sceneStore } = await import('./scene')
    const { projectStore } = await import('./project')
    const { startController } = await import('@/play/controller')
    const mainScene = 'scenes/main.scene.json'
    const scene = createEmptyScene('Test')
    sceneStore.getState().load(scene, mainScene, serializeScene(scene))
    projectStore.setState({ project: { path: '/game', name: 'Test', manifest: { format: 'foliage.project', version: 1, name: 'Test', mainScene } } })
    const controller = startController()
    try {
      failed.add(hud)
      ui.replaceUiDoc(hud, emptyUiDoc('New score', 'hud'), 'Rename')
      expect(await controller.actions.start()).toMatchObject({ ok: false, error: expect.stringContaining(hud) })
      await projectStore.getState().close()
      expect(projectStore.getState().error).toContain(hud)
      expect(invoke).not.toHaveBeenCalledWith('project:close')
    } finally {
      controller.stop()
      // Let the controller's deferred live-numbers hook finish before restoring window.
      await new Promise((resolve) => setTimeout(resolve, 0))
      sceneStore.getState().unload()
      projectStore.setState({ project: null, error: null })
    }
  })
})

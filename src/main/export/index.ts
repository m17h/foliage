/**
 * Export game in the main process: the dialog's IPC (`export:*`) and the
 * `game.export` engine method the AI's `export_game` tool calls. One export
 * runs at a time. See run.ts for the steps and shell/main.ts for the program
 * that runs the exported game.
 */
import { app, nativeImage, shell } from 'electron'
import { join } from 'node:path'
import { EXPORTS_FOLDER, platformLabel, type ExportDefaults, type ExportOptions, type ExportPlatform, type ExportResult } from '@shared/export'
import { emit, getMainWindow, handle, listen } from '../context'
import { registerLocalEngineMethod } from '../engine-rpc'
import { getEnginePaths } from '../game/engine-paths'
import { isInside } from '../game/resolve'
import { packStore } from '../motion'
import { getCurrentProject } from '../project/state'
import { defaultExportFolder, defaultGameName, exportGame } from './run'
import { previewWebGame, type WebBuild } from './preview'
import { findRuntimeSource } from './runtime-files'
import type { SizedPng } from './icons'

const platform = (process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux') as ExportPlatform

let running: Promise<ExportResult> | null = null
/** Folders of exports made in this session: the only ones "Show in folder" opens. */
const made = new Set<string>()
let preview: WebBuild | null = null

const FLUSH_WAIT_MS = 120_000
let nextFlushId = 1
const flushWaiters = new Map<number, (error: string | null) => void>()

/**
 * Asks the editor to write its unsaved edits (the AI path; the dialog saves before it asks).
 * Resolves why some could not be written, else null. Gives up waiting after two minutes: songs that
 * changed just now are rendered first.
 */
function flushEditor(): Promise<string | null> {
  const id = nextFlushId++
  return new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => {
      flushWaiters.delete(id)
      resolve("The editor did not finish saving. Try exporting again when it is ready.")
    }, FLUSH_WAIT_MS)
    flushWaiters.set(id, (error) => {
      clearTimeout(timer)
      flushWaiters.delete(id)
      resolve(error)
    })
    if (!emit('export:flushRequest', { id })) flushWaiters.get(id)?.('The editor could not be reached to save your changes.')
  })
}

/** The project's icon image as square PNGs of each size (the middle square of a wide or tall picture). */
function iconPngs(path: string, sizes: readonly number[]): SizedPng[] | null {
  const image = nativeImage.createFromPath(path)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  const side = Math.min(width, height)
  const square = width === height ? image : image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
  return sizes.map((size) => ({ size, png: (side === size ? square : square.resize({ width: size, height: size, quality: 'best' })).toPNG() }))
}

function defaults(): ExportDefaults | null {
  const project = getCurrentProject()
  if (!project) return null
  const name = defaultGameName(project.name)
  const documents = app.getPath('documents')
  return { name, folder: defaultExportFolder(documents, name), platform, platformLabel: platformLabel(platform), exportsRoot: join(documents, EXPORTS_FOLDER) }
}

export function runExport(options: ExportOptions, flush: boolean): Promise<ExportResult> {
  if (running) return Promise.resolve({ ok: false, error: 'An export is already running. Wait for it to finish, then try again.' })
  const project = getCurrentProject()
  if (!project) return Promise.resolve({ ok: false, error: 'Open a project to export its game.' })
  const engine = getEnginePaths()
  const runtime = options.webOnly === true ? null : findRuntimeSource({
    platform,
    resourcesPath: app.isPackaged ? process.resourcesPath : null,
    nodeModulesDir: engine?.nodeModulesDir ?? null,
    execPath: process.execPath,
  })
  const store = packStore()
  const task = exportGame(options, {
    project,
    engine,
    runtime,
    platform,
    documentsDir: app.getPath('documents'),
    flushEditor: flush ? flushEditor : undefined,
    readPackFile: (id, file) => store.read(id, file),
    packExtras: async (id) => ((await store.info(id))?.manifest.files ?? []).filter((file) => /^license/i.test(file)),
    iconPngs,
    onWebBuilt: (folder, files) => { preview = { folder, files: new Set(files) } },
    onProgress: (progress) => emit('export:progress', progress),
  }).then((result) => {
    if (result.ok) made.add(result.summary.folder)
    return result
  })
  running = task.finally(() => {
    running = null
  })
  return running
}

export function registerExport(): void {
  handle('export:defaults', () => defaults())
  // The dialog writes the editor's edits itself before asking.
  handle('export:run', (options) => runExport(options && typeof options === 'object' ? options : {}, false))
  handle('export:preview', async (folder) => {
    const parent = getMainWindow()
    if (!parent || !preview || preview.folder !== folder) return 'Export this game again before opening a preview.'
    return previewWebGame(parent, preview).then(() => null, () => 'Could not open the preview. Check that the web folder is still in place.')
  })
  handle('export:reveal', (path) => {
    if (typeof path !== 'string' || ![...made].some((folder) => isInside(folder, path))) return
    shell.showItemInFolder(path)
  })
  listen('export:flushed', (payload) => {
    if (payload && typeof payload.id === 'number') flushWaiters.get(payload.id)?.(typeof payload.error === 'string' ? payload.error.slice(0, 2000) : null)
  })
  registerLocalEngineMethod('game.export', async (params) => {
    if (!getMainWindow()) return { ok: false, error: 'The editor window is not available.' }
    return runExport(params ?? {}, true)
  })
}

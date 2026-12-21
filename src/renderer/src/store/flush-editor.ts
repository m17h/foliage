/**
 * Writes every edit the editor still holds in memory (scene autosave, controls,
 * boards, characters, pixel art, terrain, tile maps, sliders) and waits until
 * they are on disk. Before Claude starts and after it finishes, the project's
 * restore point must hold what the user sees; before a restore, nothing
 * pending may overwrite the files put back.
 *
 * The answer says whether that worked, document by document: a save that
 * failed (or could not happen) is never taken for "saved". A drag in progress
 * is waited for (its result is saved once it ends), not counted as a failure.
 */
import { flushPendingSave } from './persistence'
import { flushControlsSave } from './controls-sync'
import { flushBoardSaves, boardsStore } from './boards'
import { flushRigSaves, rigsStore } from './rig'
import { flushPixelSaves, pixelStore } from './pixel'
import { controlsStore } from './controls'
import { sceneStore } from './scene'
import { flushTerrainSaves, terrainStore } from '@/terrain/store'
import { flushUiDocs, unsavedUiDocs } from '@/ui-docs/store'
import { flushSoundFiles, unsavedSoundFiles } from '@/sounds-page/store'
import { flushGameData, unsavedGameData } from '@/game-data/store'
import { flushTilemapSaves, tilemapStore } from '@/tilemap/store'
import { flushSlidersSave } from '@/sliders/sync'
import { slidersStore } from '@/sliders/store'
import { CONTROLS_FILE } from '@shared/controls'
import { SLIDERS_FILE } from '@shared/sliders/format'

/** One document the editor could not save. */
export interface UnsavedDocument {
  /** What it is, in plain words ("the scene", "a tile map"...). */
  what: string
  path: string | null
  /** Why, when known. */
  error: string | null
}

export interface SaveReport {
  ok: boolean
  unsaved: UnsavedDocument[]
}

/** How long a drag in progress is waited for before giving up. */
const DRAG_WAIT_MS = 120_000

/** Resolves once no drag is in progress (true), or false after `ms`. */
function dragEnded(ms: number): Promise<boolean> {
  if (!sceneStore.getState().gestureBase) return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => { stop(); resolve(false) }, ms)
    const stop = sceneStore.subscribe((state) => {
      if (state.gestureBase) return
      clearTimeout(timer)
      stop()
      resolve(true)
    })
  })
}

/** Documents with edits not on disk now. */
export function unsavedDocuments(): UnsavedDocument[] {
  const out: UnsavedDocument[] = []
  const scene = sceneStore.getState()
  if (scene.doc && scene.path && scene.doc !== scene.savedDoc) out.push({ what: 'the scene', path: scene.path, error: scene.fileError })
  const terrain = terrainStore.getState()
  for (const path of Object.keys(terrain.unsaved)) out.push({ what: 'a terrain', path, error: terrain.errors[path] ?? null })
  const tilemaps = tilemapStore.getState()
  for (const path of Object.keys(tilemaps.unsaved)) out.push({ what: 'a tile map', path, error: tilemaps.errors[path] ?? null })
  for (const file of unsavedUiDocs()) out.push({ what: 'a screen', ...file })
  for (const file of unsavedGameData()) out.push({ what: 'game data', ...file })
  for (const file of unsavedSoundFiles()) out.push({ what: 'a sound', ...file })
  for (const [path, file] of Object.entries(pixelStore.getState().files)) if (file.dirty || file.saveError) out.push({ what: 'pixel art', path, error: file.saveError })
  for (const [path, file] of Object.entries(rigsStore.getState().files)) if (file.saveError) out.push({ what: 'a character', path, error: file.saveError })
  for (const [path, file] of Object.entries(boardsStore.getState().files)) if (file.saveError) out.push({ what: 'a plan board', path, error: file.saveError })
  const controls = controlsStore.getState().saveError
  if (controls) out.push({ what: 'the controls', path: CONTROLS_FILE, error: controls })
  const sliders = slidersStore.getState().saveError
  if (sliders) out.push({ what: 'the sliders', path: SLIDERS_FILE, error: sliders })
  return out
}

export async function flushEditorSaves(): Promise<SaveReport> {
  // A drag in progress is saved once it ends: wait for it.
  if (!(await dragEnded(DRAG_WAIT_MS))) {
    return { ok: false, unsaved: [{ what: 'the scene', path: sceneStore.getState().path, error: 'something is still being dragged' }] }
  }
  const named: [string, () => Promise<void>][] = [
    ['the scene', flushPendingSave], ['the controls', flushControlsSave], ['the plan boards', flushBoardSaves], ['the characters', flushRigSaves],
    ['the pixel art', flushPixelSaves], ['the terrain', flushTerrainSaves], ['the tile maps', flushTilemapSaves], ['the sliders', flushSlidersSave], ['the screens', flushUiDocs], ['the game data', flushGameData], ['the sounds', flushSoundFiles],
  ]
  const results = await Promise.allSettled(named.map(([, flush]) => flush()))
  const unsaved: UnsavedDocument[] = []
  results.forEach((result, i) => {
    if (result.status === 'rejected') unsaved.push({ what: named[i]![0], path: null, error: result.reason instanceof Error ? result.reason.message : String(result.reason) })
  })
  // Savers say "done" even when a write failed: what still differs from the disk is what counts.
  for (const doc of unsavedDocuments()) if (!unsaved.some((u) => u.path === doc.path && u.what === doc.what)) unsaved.push(doc)
  return { ok: unsaved.length === 0, unsaved }
}

/** "Couldn't save the scene scenes/main.scene.json (disk full) and a tile map maps/a.tilemap.json." */
export function describeUnsaved(report: SaveReport): string {
  const items = report.unsaved.slice(0, 4).map((u) => `${u.what}${u.path ? ` ${u.path}` : ''}${u.error ? ` (${u.error})` : ''}`)
  const more = report.unsaved.length > 4 ? ` and ${report.unsaved.length - 4} more` : ''
  return `Couldn't save ${items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? 'your work'}${more}.`
}

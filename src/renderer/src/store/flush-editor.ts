/**
 * Writes every edit the editor still holds in memory (scene autosave, controls,
 * boards, characters, pixel art, terrain, tile maps, sliders) and waits until
 * they are on disk. Before Claude starts and after it finishes, the project's
 * restore point must hold what the user sees; before a restore, nothing
 * pending may overwrite the files put back.
 */
import { flushPendingSave } from './persistence'
import { flushControlsSave } from './controls-sync'
import { flushBoardSaves } from './boards'
import { flushRigSaves } from './rig'
import { flushPixelSaves } from './pixel'
import { flushTerrainSaves } from '@/terrain/store'
import { flushTilemapSaves } from '@/tilemap/store'
import { flushSlidersSave } from '@/sliders/sync'

export async function flushEditorSaves(): Promise<void> {
  await Promise.allSettled([flushPendingSave(), flushControlsSave(), flushBoardSaves(), flushRigSaves(), flushPixelSaves(), flushTerrainSaves(), flushTilemapSaves(), flushSlidersSave()])
}

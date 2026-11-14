/**
 * Scripted checks (scripts/shot.mjs, `npm run dev`): `window.__foliageTerrain`
 * gives the terrain store, tool settings and commands. Left out of normal
 * production builds (DEV_HOOKS).
 */
import { DEV_HOOKS } from '@/lib/dev-hooks'
import * as actions from './actions'
import * as store from './store'
import * as tiles from '@shared/terrain/tiles'
import * as worker from './worker-client'
import { projectFileUrl } from '@/lib/project-files'
import { currentBrush } from './brush-controller'
import { terrainTools } from './tools'
import { drawTerrainMap, canvasPngBase64 } from './map-image'
import { setGroundPixelMaker } from '@runtime/terrain/ground-cache'
import { installGroundMaker } from './ground-maker'

export function installTerrainDevHooks(): void {
  if (!DEV_HOOKS) return
  ;(window as unknown as { __foliageTerrain?: unknown }).__foliageTerrain = { store, actions, tiles, worker, fileUrl: projectFileUrl, tools: terrainTools, brush: currentBrush, drawTerrainMap, canvasPngBase64, ground: { workerOff: () => setGroundPixelMaker(null), installGroundMaker } }
}

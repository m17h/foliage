/** Development hooks for scripted checks (`window.__foliageTilemap`; dev and shot builds only). */
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { addPlayable2DByHand } from '@/characters2d/actions'
import * as store from './store'
import * as actions from './actions'
import { currentTilePainter, tileTools } from './painter'
import { newTilemap } from './NewTilemapDialog'
import { atlasOrigin } from '@runtime/tilemap/atlas-cache'

export function installTilemapDevHooks(): void {
  if (!DEV_HOOKS) return
  ;(window as unknown as { __foliageTilemap?: unknown }).__foliageTilemap = { store, actions, tools: tileTools, painter: currentTilePainter, addPlayer: addPlayable2DByHand, newTilemap, atlasOrigin }
}

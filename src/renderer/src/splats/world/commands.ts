/**
 * Splat worlds in the command table (shell/commands.ts): Find (Mod+K) runs
 * "Make this a level", shows the collision, opens the shaping tools and the
 * single fixes on the selected splat object.
 */
import { findEntity } from '@shared/scene-ops'
import type { Command } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { buildSplatCollision, setCollisionOverlay, splatWorldStore } from './actions'
import { makeSplatLevelByHand, recentreSplatOnFloor, straightenSplat } from './level'
import { openSplatShaping } from '../edit/shaping-store'
import { saveSplatAsNewFile } from '../edit/bake'

/** The selected splat object (the last selected), in the World with nothing playing. */
function selectedSplat(): string | null {
  if (shellStore.getState().screen !== 'world' || playStore.getState().status !== 'stopped') return null
  const s = sceneStore.getState()
  const id = s.selection[s.selection.length - 1]
  const e = id && s.doc ? findEntity(s.doc, id) : undefined
  return e && (e.components as { splat?: unknown }).splat ? e.id : null
}

const withSplat = (fn: (id: string) => void) => () => {
  const id = selectedSplat()
  if (id) fn(id)
}

export const SPLAT_WORLD_COMMANDS = {
  'splat.makeLevel': {
    label: 'Make this splat a level',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat playable walk collision floor player capture scan room game level',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => void makeSplatLevelByHand(id)),
  },
  'splat.collision': {
    label: 'Make splat collision',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat collider physics solid walk on mesh ground walls',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => void buildSplatCollision(id).catch(() => {})),
  },
  'splat.showCollision': {
    label: 'Show splat collision',
    category: 'View',
    editor: true,
    keywords: 'gaussian splat collider overlay walkable debug see',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => setCollisionOverlay(id, !splatWorldStore.getState().overlay.includes(id))),
  },
  'splat.shape': {
    label: 'Shape the splat (crop, clean up, erase)…',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat crop clean floaters erase lasso split cut remove delete hide blocker',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => openSplatShaping(id)),
  },
  'splat.straighten': {
    label: 'Straighten the splat',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat level tilted crooked floor up upright rotate',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => void straightenSplat(id)),
  },
  'splat.realSize': {
    label: 'Set the splat’s real size…',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat scale measure metres doorway too big too small',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => openSplatShaping(id, 'size')),
  },
  'splat.pivotFloor': {
    label: 'Put the splat’s pivot on its floor',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat recentre origin pivot floor ground',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => void recentreSplatOnFloor(id)),
  },
  'splat.saveAs': {
    label: 'Save the splat as a new file',
    category: 'Tools',
    editor: true,
    keywords: 'gaussian splat bake edits export spz',
    enabled: () => !!selectedSplat(),
    run: withSplat((id) => void saveSplatAsNewFile(id)),
  },
} satisfies Record<string, Command & { keywords?: string }>

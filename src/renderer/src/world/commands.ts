/**
 * World-building commands, merged into the central command table
 * (shell/commands.ts), so menus, shortcuts and Find (Mod+K) show the same
 * labels and keys.
 */
import type { Command } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { editorStore } from '@/store/editor'
import { findEntity, topLevelOnly } from '@shared/scene-ops'
import { editorHidden, showAllInEditor, toggleHiddenInEditor } from './hidden'
import { copyInfo, editOriginal, groupSelection, saveAsReusable, selectAllCopies, ungroupSelection, unlinkCopies, revertAllToOriginal, applyToOriginal } from './actions'
import { placingStore } from './placing-store'
import { worldViewport } from './viewport-tools'
import { repeatStore } from './repeat-store'
import { focusStore } from './focus'
import { finishEditingOriginal } from './actions'
import { pausedEditing } from '@/play/edit/store'
import { splitModelByHand, splitProblem } from './split-model'

const scene = () => sceneStore.getState()
const inWorld = () => shellStore.getState().screen === 'world' && playStore.getState().status === 'stopped'
const in3d = () => inWorld() && editorStore.getState().viewMode !== '2d' && scene().doc?.mode !== '2d'
const selected = () => inWorld() && scene().selection.length > 0
const primary = () => scene().selection[scene().selection.length - 1] ?? null
const primaryCopy = () => {
  const id = primary()
  return id ? copyInfo(scene().doc, id) : null
}

export type WorldCommand = Command & { keywords?: string }

export const WORLD_COMMANDS = {
  'world.saveReusable': {
    label: 'Save as reusable',
    category: 'Edit',
    editor: true,
    keywords: 'prefab template saved object reuse save object file',
    enabled: () => selected() && !(primaryCopy() && primaryCopy()!.rootId !== primary()),
    run: () => {
      const id = primary()
      if (id) void saveAsReusable(id)
    },
  },
  'world.editOriginal': {
    label: 'Edit original',
    category: 'Edit',
    editor: true,
    keywords: 'prefab open saved object reusable change all copies',
    enabled: () => selected() && !!primaryCopy(),
    run: () => {
      const id = primary()
      if (id) void editOriginal(id)
    },
  },
  'world.finishEditing': {
    label: 'Done editing the original',
    category: 'Edit',
    editor: true,
    keywords: 'back return scene prefab',
    enabled: () => !!focusStore.getState().file,
    run: () => void finishEditingOriginal(),
  },
  'world.selectCopies': {
    label: 'Select all copies',
    category: 'Edit',
    editor: true,
    keywords: 'same instances prefab reusable select similar',
    enabled: () => selected() && !!primaryCopy(),
    run: selectAllCopies,
  },
  'world.unlink': {
    label: 'Unlink copy',
    category: 'Edit',
    editor: true,
    keywords: 'unpack break link prefab ordinary detach',
    enabled: () => selected() && primaryCopy()?.rootId === primary(),
    run: () => unlinkCopies(scene().selection),
  },
  'world.useOriginal': {
    label: 'Use the original for everything',
    category: 'Edit',
    editor: true,
    keywords: 'revert reset overrides prefab copy',
    enabled: () => selected() && !!primaryCopy(),
    run: () => {
      const info = primaryCopy()
      if (info) revertAllToOriginal(info.rootId)
    },
  },
  'world.applyAll': {
    label: 'Apply changes to the original',
    category: 'Edit',
    editor: true,
    keywords: 'apply overrides prefab copy push',
    enabled: () => selected() && !!primaryCopy(),
    run: () => {
      const id = primary()
      if (id) void applyToOriginal(id)
    },
  },
  'world.group': {
    label: 'Group',
    category: 'Edit',
    keys: ['Mod+G'],
    editor: true,
    keywords: 'parent combine together folder',
    enabled: selected,
    run: () => void groupSelection(),
  },
  'world.ungroup': {
    label: 'Ungroup',
    category: 'Edit',
    keys: ['Mod+Shift+G'],
    editor: true,
    keywords: 'take apart unparent split',
    enabled: selected,
    run: ungroupSelection,
  },
  'world.split': {
    label: 'Split into pieces',
    category: 'Edit',
    editor: true,
    keywords: 'take apart separate model parts break level glb mesh objects explode',
    enabled: () => selected() && !splitProblem(scene().doc, primary()),
    run: () => {
      const id = primary()
      if (id) void splitModelByHand(id)
    },
  },
  // Hidden in the editor only (world/hidden.ts); the inspector's checkbox turns things off in the game.
  'world.hide': {
    label: 'Hide or show in the editor',
    category: 'Edit',
    keys: ['H'],
    editor: true,
    keywords: 'visible eye hidden isolate',
    enabled: selected,
    run: () => toggleHiddenInEditor(scene().selection),
  },
  'world.showHidden': {
    label: 'Show everything hidden in the editor',
    category: 'Edit',
    keys: ['Alt+H'],
    editor: true,
    keywords: 'unhide visible eye reveal',
    enabled: () => inWorld() && editorHidden().size > 0,
    run: showAllInEditor,
  },
  'world.lock': {
    label: 'Lock or unlock',
    category: 'Edit',
    keys: ['Mod+Shift+L'],
    editor: true,
    keywords: 'freeze pin cannot select click through',
    enabled: selected,
    run: () => toggleLock(scene().selection),
  },
  'world.backdrop': {
    label: 'Backdrop (clicks go through it in the paused game)',
    category: 'Edit',
    editor: true,
    keywords: 'background sky ground floor click through pass paused game select pick',
    enabled: () => scene().selection.length > 0 && (inWorld() || pausedEditing()),
    run: () => toggleBackdrop(scene().selection),
  },
  'world.dropToGround': {
    label: 'Drop to ground',
    category: 'Edit',
    keys: ['End'],
    editor: true,
    keywords: 'floor surface terrain snap down place stand',
    enabled: () => selected() && in3d(),
    run: () => void worldViewport()?.standOnSurface(scene().selection),
  },
  'world.randomTurn': {
    label: 'Random turn',
    category: 'Edit',
    editor: true,
    keywords: 'rotate variety natural randomize',
    enabled: () => selected() && in3d(),
    run: () => void worldViewport()?.randomize('turn'),
  },
  'world.randomSize': {
    label: 'Random size',
    category: 'Edit',
    editor: true,
    keywords: 'scale variety natural randomize',
    enabled: () => selected() && in3d(),
    run: () => void worldViewport()?.randomize('size'),
  },
  'world.repeat': {
    label: 'Repeat…',
    category: 'Edit',
    editor: true,
    keywords: 'array line grid circle copies duplicate many row',
    enabled: () => selected() && in3d(),
    run: () => repeatStore.getState().open(),
  },
  'world.alignLeft': { label: 'Align left sides', category: 'Edit', editor: true, keywords: 'line up x', enabled: () => multi(2), run: () => worldViewport()?.align(0, 'min') },
  'world.alignCenterX': { label: 'Align centers (left to right)', category: 'Edit', editor: true, keywords: 'line up x middle', enabled: () => multi(2), run: () => worldViewport()?.align(0, 'center') },
  'world.alignBottom': { label: 'Align bottoms', category: 'Edit', editor: true, keywords: 'line up y floor level', enabled: () => multi(2), run: () => worldViewport()?.align(1, 'min') },
  'world.alignFront': { label: 'Align fronts', category: 'Edit', editor: true, keywords: 'line up z', enabled: () => multi(2), run: () => worldViewport()?.align(2, 'max') },
  'world.alignCenterZ': { label: 'Align centers (front to back)', category: 'Edit', editor: true, keywords: 'line up z middle', enabled: () => multi(2), run: () => worldViewport()?.align(2, 'center') },
  'world.distributeX': { label: 'Space evenly (left to right)', category: 'Edit', editor: true, keywords: 'distribute gaps equal x', enabled: () => multi(3), run: () => worldViewport()?.distribute(0) },
  'world.distributeZ': { label: 'Space evenly (front to back)', category: 'Edit', editor: true, keywords: 'distribute gaps equal z', enabled: () => multi(3), run: () => worldViewport()?.distribute(2) },
  'world.brush': {
    label: 'Place brush',
    category: 'Tools',
    keys: ['B'],
    editor: true,
    keywords: 'paint scatter stamp spray objects many forest village props 2d kit',
    enabled: inWorld,
    run: () => {
      const placing = placingStore.getState()
      if (placing.brush) placing.closeBrush()
      else {
        scene().clearSelection()
        placing.openBrush()
      }
    },
  },
  'world.stickToSurfaces': {
    label: 'Stick to surfaces while moving',
    category: 'Tools',
    editor: true,
    keywords: 'surface snapping slide ground terrain ride',
    enabled: in3d,
    run: () => placingStore.getState().set({ stickToSurfaces: !placingStore.getState().stickToSurfaces }),
  },
} satisfies Record<string, WorldCommand>

function multi(n: number): boolean {
  const doc = scene().doc
  return inWorld() && !!doc && topLevelOnly(doc, scene().selection).length >= n && in3d()
}

export function isLocked(id: string): boolean {
  const doc = scene().doc
  const e = doc ? findEntity(doc, id) : undefined
  return (e?.components as Record<string, unknown> | undefined)?.locked === true
}

export function isBackdrop(id: string): boolean {
  const doc = scene().doc
  const e = doc ? findEntity(doc, id) : undefined
  return (e?.components as Record<string, unknown> | undefined)?.backdrop === true
}

/**
 * Backdrops (the sky, the ground, background layers) are clicked through in the paused game, so a stray
 * click never picks up the floor; Alt+click still selects them. Turning it off on something the game
 * guessed (it covers most of the view) writes `backdrop: false`.
 */
export function toggleBackdrop(ids: readonly string[], value?: boolean): void {
  const doc = scene().doc
  if (!doc || !ids.length) return
  const on = value ?? !isBackdrop(ids[ids.length - 1]!)
  const name = ids.length === 1 ? (findEntity(doc, ids[0]!)?.name ?? 'object') : `${ids.length} objects`
  scene().commit(on ? `Make ${name} a backdrop` : `Make ${name} clickable`, (d) => ({
    ...d,
    entities: d.entities.map((e) => {
      if (!ids.includes(e.id)) return e
      const components = { ...(e.components as Record<string, unknown>) }
      components.backdrop = on
      return { ...e, components: components as typeof e.components }
    }),
  }))
}

/** Locked objects show but cannot be picked in the viewport (still in the Objects panel). */
export function toggleLock(ids: readonly string[]): void {
  const doc = scene().doc
  if (!doc || !ids.length) return
  const lock = !isLocked(ids[ids.length - 1]!)
  scene().commit(lock ? (ids.length === 1 ? `Lock ${findEntity(doc, ids[0]!)?.name ?? 'object'}` : `Lock ${ids.length} objects`) : 'Unlock', (d) => ({
    ...d,
    entities: d.entities.map((e) => {
      if (!ids.includes(e.id)) return e
      const components = { ...(e.components as Record<string, unknown>) }
      if (lock) components.locked = true
      else delete components.locked
      return { ...e, components: components as typeof e.components }
    }),
  }))
  if (lock) scene().select(scene().selection.filter((id) => !ids.includes(id)))
}

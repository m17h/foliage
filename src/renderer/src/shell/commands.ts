/**
 * Central command table. Menus, toolbar tooltips, the keyboard handler and
 * the "Keyboard shortcuts" dialog all read from here, so a shortcut is
 * defined (and displayed) in exactly one place.
 *
 * Shortcut strings use the `Kbd` format: `"Mod+Shift+Z"`, where `Mod` is
 * Ctrl on Windows/Linux and Cmd on macOS. The first entry of `keys` is the
 * one shown in menus and tooltips; the others are extra bindings.
 */
import { openDirectionDialog } from '@/palette/direction'
import { openPaletteDialog } from '@/palette/store'
import { effectsPreview } from '@/effects/preview'
import { filtersView } from '@/filters/view'
import { formatShortcut, isMac, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { DEFAULT_PANELS, PANEL_IDS, editorStore, type BottomTab, type PanelId, type TransformTool } from '@/store/editor'
import { playStore } from '@/store/play'
import type { PlayStartResult } from '@/store/play'
import { controlsStore, selectCanRedoControls, selectCanUndoControls } from '@/store/controls'
import { redoSounds, soundsHistory, undoSounds } from '@/sounds-page/store'
import { SOUNDS_VIEW } from '@/sounds-page/ui-store'
import { useDataUi } from '@/game-data/ui-store'
import { canRedoData, canUndoData, redoData, undoData } from '@/game-data/store'
import { boardsStore, selectCanRedoBoard, selectCanUndoBoard } from '@/store/boards'
import { deleteBoardSelection, duplicateBoardSelection, hasBoardSelection } from '@/panels/board/actions'
import { sheetEditorHandle } from '@/panels/sprites/editor-store'
import { pixelStudioUndoTarget } from '@/panels/pixel/undo-target'
import { characterUndoTarget } from '@/panels/character/undo-target'
import { bakeUndoTarget } from '@/panels/bake/undo-target'
import { openNewCharacterDialog } from '@/panels/character/character-store'
import { newPixelArt } from '@/panels/pixel/NewPixelArtDialog'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { toggleSway } from '@/panels/inspector/sway-actions'
import { addFillLayer, addObjectLayer, moveObjectsToLayer } from '@/layers2d/actions'
import { activeLayerId, useLayersStore } from '@/layers2d/store'
import { worldUndoTarget } from '@/terrain/store'
import { getViewportHandle } from '@/viewport/handle'
import { importWithPicker } from '@/panels/assets/import'
import { openSettings } from '@/panels/connections/store'
import { checkForUpdates } from '@/panels/connections/updates'
import { clearWorldFocus, layoutStore, toggleWorldFocus } from './layout-store'
import { shellStore } from './shell-store'
import { WORLD_COMMANDS } from '@/world/commands'
import { SOUND_COMMANDS } from '@/sound/commands'
import { MY_EFFECTS_COMMANDS } from '@/effects/my-effects-commands'
import { KIT2D_COMMANDS } from '@/kit2d/commands'
import { EXPORT_COMMANDS } from '@/export/commands'
import { EXPERIMENT_COMMANDS } from '@/experiments/commands'
import { copySelection, hasTextSelection, pasteObjects } from '@/world/clipboard'
import { openToolOptions } from './tool-options'
import { openFrameTime } from '@/perf/FrameTime'
import { savedProgressStore } from '@/play/saved-progress'
import { clearSavedProgress, setGameNavmesh, setPlaySetting } from '@/play/controller'
import { usePlayShaking } from '@/play/shaking'
import { SHAKING_SETTING } from '@shared/effects/impact'
import { useWalkableView } from '@/play/walkable-view'
import { pauseEditStore, pausedEditing } from '@/play/edit/store'
import { getPauseEditHandle } from '@/play/edit/handle'
import { duplicateInPausedGame } from '@/play/edit/actions'
import { DUPLICATE_COMMANDS } from '@/duplicate/commands'

export const FOCUS_AGENT_EVENT = 'foliage:focus-agent-input'

export type CommandCategory = 'File' | 'Edit' | 'Tools' | 'View' | 'Play' | 'Screens' | 'Panels' | 'Agent' | 'Help'

export interface Command {
  label: string
  category: CommandCategory
  keys?: readonly string[]
  /** Needs an open project and scene. */
  editor?: boolean
  /** Still fires while typing in a text field (app-level shortcuts such as New Project). */
  global?: boolean
  /** Fires on key auto-repeat (undo/redo). */
  repeat?: boolean
  enabled?: () => boolean
  run: () => void
}

const scene = () => sceneStore.getState()
const editor = () => editorStore.getState()

export function hasEditor(): boolean {
  return projectStore.getState().project !== null && sceneStore.getState().doc !== null
}

const hasSelection = () => scene().selection.length > 0

/** Some selected entity is a sprite (arrange commands). */
const hasSpriteSelection = () => {
  const { doc, selection } = scene()
  return !!doc && viewportInFront() && selection.some((id) => doc.entities.find((e) => e.id === id)?.components.sprite)
}

/** The Controls screen covers the scene: undo/redo act on the controls and scene tools are unavailable. */
export const controlsScreenOpen = () => shellStore.getState().screen === 'controls'
/** The Plan screen covers the scene: undo/redo and the Edit commands act on the open board. */
export const planScreenOpen = () => shellStore.getState().screen === 'plan'
/** The sprite sheet editor covers the scene: undo/redo act on the open sheet. */
const spritesScreenOpen = () => shellStore.getState().screen === 'sprites'
/** Some full-size screen covers the scene editor. */
const worldCovered = () => shellStore.getState().screen !== 'world'
/** The viewport is in front and not showing the game: viewport tools and view commands have something to act on. */
const viewportInFront = () => !worldCovered() && notPlaying()
/** The world is in front and the game paused in it: the tools act on the paused game (play/edit). */
const pausedGameInFront = () => !worldCovered() && pausedEditing()
/** Viewport tools (Move, Rotate, Scale, arrows) have handles to act on: the viewport or the paused game. */
const handlesInFront = () => viewportInFront() || pausedGameInFront()
/** Something of the paused game is selected that is not an object of the scene (a spawned object, a UI piece). */
const gameSelection = () => {
  const s = pauseEditStore.getState()
  return pausedGameInFront() && (s.spawned !== null || s.ui !== null)
}

interface UndoTarget {
  canUndo: boolean
  canRedo: boolean
  undo(): void
  redo(): void
}

/** What Undo / Redo act on: the screen in front (board, controls, sprite sheet), otherwise the scene. */
function undoTarget(): UndoTarget {
  if (planScreenOpen()) {
    const boards = boardsStore.getState()
    return { canUndo: selectCanUndoBoard(boards), canRedo: selectCanRedoBoard(boards), undo: boards.undo, redo: boards.redo }
  }
  if (controlsScreenOpen()) {
    const controls = controlsStore.getState()
    return { canUndo: selectCanUndoControls(controls), canRedo: selectCanRedoControls(controls), undo: controls.undo, redo: controls.redo }
  }
  // The Data screen: its own steps (tables and inventories), which also join the world's Ctrl+Z.
  if (shellStore.getState().screen === 'data' && useDataUi.getState().selected === SOUNDS_VIEW) return { canUndo: !!soundsHistory.lastUndo(), canRedo: !!soundsHistory.nextRedo(), undo: undoSounds, redo: redoSounds }
  if (shellStore.getState().screen === 'data') return { canUndo: canUndoData(), canRedo: canRedoData(), undo: undoData, redo: redoData }
  if (spritesScreenOpen()) {
    const sheet = sheetEditorHandle.current
    return { canUndo: !!sheet?.canUndo, canRedo: !!sheet?.canRedo, undo: () => sheet?.undo(), redo: () => sheet?.redo() }
  }
  if (shellStore.getState().screen === 'pixel') return pixelStudioUndoTarget()
  if (shellStore.getState().screen === 'character') return characterUndoTarget()
  if (shellStore.getState().screen === 'bake') return bakeUndoTarget()
  // The world: scene edits and terrain strokes share one history.
  return worldUndoTarget()
}

/** Opens the Controls screen, optionally with one action selected. */
export function openControls(actionId?: string | null): void {
  shellStore.getState().setScreen('controls', actionId ?? null)
}

function toggleControls() {
  const shell = shellStore.getState()
  shell.setScreen(shell.screen === 'controls' ? 'world' : 'controls')
}

/** Shows the Plan screen, or returns to the world when it is already in front. */
function togglePlan() {
  const shell = shellStore.getState()
  shell.setScreen(shell.screen === 'plan' ? 'world' : 'plan')
}

function setTool(tool: TransformTool) {
  editor().setTool(tool)
}

function togglePanel(panel: PanelId) {
  editor().togglePanel(panel)
}

/** Hides every panel, or brings back the ones that were showing, and says how to undo it. */
function toggleHidePanels() {
  if (toggleWorldFocus()) {
    toast('Panels hidden', {
      id: 'focus-world',
      description: `Press ${formatShortcut('F11')} to bring them back.`,
      action: { label: 'Show panels', onClick: () => void (layoutStore.getState().focusRestore && toggleWorldFocus()) },
    })
  } else toast.dismiss('focus-world')
}

/** Shows the bottom dock on `tab`; hides the dock when that tab is already showing. */
function toggleBottomTab(tab: BottomTab) {
  const { panels, bottomTab } = editor()
  if (panels.bottom && bottomTab === tab) editor().setPanelVisible('bottom', false)
  else editor().showBottomTab(tab)
}

/** Shows the console tab (and the bottom dock) without moving keyboard focus. */
export function showConsole(): void {
  editor().showBottomTab('console')
}

// --- play --------------------------------------------------------------------

const play = () => playStore.getState()
const isPlaying = () => play().status !== 'stopped'
const notPlaying = () => !isPlaying()

function firstBuildProblem(): string | null {
  const error = play().build?.errors[0]
  if (!error) return null
  const where = error.file ? (error.line !== undefined ? `Line ${error.line} of ${error.file}: ` : `${error.file}: `) : ''
  const text = `${where}${error.text.split('\n')[0]?.trim() ?? error.text}`
  return /[.!?]$/.test(text) ? text : `${text}.`
}

/** Explains a failed start in plain words, with a way to the details. Never silent. */
function reportStartFailure(result: PlayStartResult) {
  const codeProblem = play().buildStatus === 'failed'
  toast.error(codeProblem ? "The game's code has a problem" : "The game couldn't start", {
    id: 'play-start',
    description: codeProblem
      ? `${firstBuildProblem() ?? result.error ?? 'It does not build right now.'} Open the console to see it and ask the AI to fix it.`
      : (result.error ?? 'Something went wrong while starting. The console may have more details.'),
    action: { label: 'Show console', onClick: showConsole },
    duration: 8000,
  })
}

async function runStart(start: () => Promise<PlayStartResult>) {
  toast.dismiss('play-start')
  try {
    const result = await start()
    if (!result.ok) reportStartFailure(result)
  } catch (err) {
    reportStartFailure({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}

/** Play when stopped; stop when playing, paused or still starting. */
export function togglePlay(): void {
  if (isPlaying()) play().stop()
  else void runStart(() => play().start())
}

export function togglePause(): void {
  const status = play().status
  if (status === 'playing') play().pause()
  else if (status === 'paused') play().resume()
}

export function restartPlay(): void {
  void runStart(() => play().restart())
}

/** Starts or leaves pointing at things (tags/point/point-mode.ts listens). */
export const POINT_EVENT = 'foliage:point-for-ai'

/** Shows the agent panel if needed, then asks it to focus its prompt. */
export function focusAgentInput(): void {
  const wasHidden = !editor().panels.agent
  if (wasHidden) editor().setPanelVisible('agent', true)
  const dispatch = () => window.dispatchEvent(new CustomEvent(FOCUS_AGENT_EVENT))
  // A freshly shown panel mounts on the next frame.
  if (wasHidden) requestAnimationFrame(() => requestAnimationFrame(dispatch))
  else dispatch()
}

export function frameSelection(): void {
  if (pausedGameInFront()) getPauseEditHandle()?.frameSelection()
  else getViewportHandle()?.focusSelection()
}

/** C while the game is paused: look around with the editor's camera, or back to the game's own view. */
export function toggleLookAround(): void {
  const handle = getPauseEditHandle()
  handle?.setLookAround(!pauseEditStore.getState().lookAround)
}

async function revealProject() {
  try {
    await bridge.invoke('project:reveal')
  } catch (err) {
    toast.error('Could not reveal the project folder', { description: String(err) })
  }
}

const DELETE_KEYS = isMac ? ['Backspace', 'Delete'] : ['Delete', 'Backspace']

/** 2D scenes (layers, washes): the open scene is 2D. */
const is2dScene = () => sceneStore.getState().doc?.mode === '2d'

export const COMMANDS = {
  // --- File
  'file.newProject': {
    label: 'New project…',
    category: 'File',
    keys: ['Mod+N'],
    global: true,
    run: () => shellStore.getState().setNewProjectOpen(true),
  },
  'file.openProject': {
    label: 'Open project…',
    category: 'File',
    keys: ['Mod+O'],
    global: true,
    run: () => void projectStore.getState().openWithPicker(),
  },
  'file.import': {
    label: 'Import files…',
    category: 'File',
    editor: true,
    run: () => void importWithPicker(),
  },
  'file.newPixelArt': {
    label: 'New pixel art…',
    category: 'File',
    editor: true,
    run: () => newPixelArt(),
  },
  'file.newCharacter': {
    label: 'New layered character…',
    category: 'File',
    editor: true,
    run: () => openNewCharacterDialog(),
  },
  'file.history': {
    label: 'Project history…',
    category: 'File',
    editor: true,
    run: () => shellStore.setState({ historyOpen: true }),
  },
  'file.packages': {
    label: 'Packages…',
    category: 'File',
    editor: true,
    run: () => shellStore.setState({ packagesOpen: true }),
  },
  'file.reveal': {
    label: 'Show project folder',
    category: 'File',
    editor: true,
    run: () => void revealProject(),
  },
  'app.settings': {
    label: 'Settings…',
    category: 'File',
    keys: ['Mod+,'],
    global: true,
    run: () => openSettings(),
  },
  'file.closeProject': {
    label: 'Close project',
    category: 'File',
    editor: true,
    run: () => void projectStore.getState().close(),
  },

  // --- Edit
  'edit.undo': {
    label: 'Undo',
    category: 'Edit',
    keys: ['Mod+Z'],
    editor: true,
    repeat: true,
    enabled: () => undoTarget().canUndo,
    run: () => undoTarget().undo(),
  },
  'edit.redo': {
    label: 'Redo',
    category: 'Edit',
    keys: ['Mod+Shift+Z', 'Mod+Y'],
    editor: true,
    repeat: true,
    enabled: () => undoTarget().canRedo,
    run: () => undoTarget().redo(),
  },
  // Copy, Cut and Paste objects through the system clipboard (world/clipboard.ts). Text selected
  // on the page (the AI's messages) keeps the usual copy; text fields keep theirs (not global).
  'edit.copy': {
    label: 'Copy',
    category: 'Edit',
    keys: ['Mod+C'],
    editor: true,
    enabled: () => !worldCovered() && hasSelection() && !hasTextSelection(),
    run: () => void copySelection(),
  },
  'edit.cut': {
    label: 'Cut',
    category: 'Edit',
    keys: ['Mod+X'],
    editor: true,
    enabled: () => !worldCovered() && hasSelection() && !hasTextSelection(),
    run: () => void copySelection(true),
  },
  'edit.paste': {
    label: 'Paste',
    category: 'Edit',
    keys: ['Mod+V'],
    editor: true,
    enabled: () => !worldCovered(),
    run: () => void pasteObjects(),
  },
  'edit.pasteInPlace': {
    label: 'Paste in place',
    category: 'Edit',
    keys: ['Mod+Shift+V'],
    editor: true,
    enabled: () => !worldCovered(),
    run: () => void pasteObjects(true),
  },
  // Duplicate / Delete / Deselect act on the scene in the world and on the board on the Plan screen.
  'edit.duplicate': {
    label: 'Duplicate',
    category: 'Edit',
    keys: ['Mod+D'],
    editor: true,
    enabled: () => (planScreenOpen() ? hasBoardSelection() : !worldCovered() && hasSelection()),
    // While the game is paused the copies stand where the originals are in the game (play/edit/actions.ts).
    run: () => (planScreenOpen() ? duplicateBoardSelection() : pausedEditing() && duplicateInPausedGame() > 0 ? undefined : scene().duplicateSelection()),
  },
  ...DUPLICATE_COMMANDS,
  'edit.delete': {
    label: 'Delete',
    category: 'Edit',
    keys: DELETE_KEYS,
    editor: true,
    enabled: () => (planScreenOpen() ? hasBoardSelection() : !worldCovered() && hasSelection()),
    run: () => (planScreenOpen() ? deleteBoardSelection() : scene().deleteSelection()),
  },
  'edit.deselect': {
    label: 'Deselect all',
    category: 'Edit',
    keys: ['Escape'],
    editor: true,
    enabled: () => (planScreenOpen() ? hasBoardSelection() : !worldCovered() && (hasSelection() || gameSelection())),
    run: () => {
      if (planScreenOpen()) return boardsStore.getState().select([])
      scene().clearSelection()
      if (gameSelection()) pauseEditStore.setState({ spawned: null, ui: null, uiRect: null })
    },
  },

  // --- Tools
  // Viewport tools have nothing to act on while the game or a screen covers the viewport.
  // While the game is paused they act on its handles (play/edit).
  'tool.select': { label: 'Select', category: 'Tools', keys: ['Q'], editor: true, enabled: handlesInFront, run: () => setTool('select') },
  'tool.move': { label: 'Move', category: 'Tools', keys: ['W'], editor: true, enabled: handlesInFront, run: () => setTool('move') },
  'tool.rotate': { label: 'Rotate', category: 'Tools', keys: ['E'], editor: true, enabled: handlesInFront, run: () => setTool('rotate') },
  'tool.scale': { label: 'Scale', category: 'Tools', keys: ['R'], editor: true, enabled: handlesInFront, run: () => setTool('scale') },
  'tool.toggleSpace': {
    label: 'Arrows: global or local',
    category: 'Tools',
    keys: ['X'],
    editor: true,
    enabled: handlesInFront,
    run: () => editor().toggleSpace(),
  },
  // The grid size lives in Tool options (the chevron beside snapping); this opens it there.
  'tool.gridSize': {
    label: 'Grid size…',
    category: 'Tools',
    editor: true,
    enabled: viewportInFront,
    run: () => openToolOptions(),
  },
  'tool.toggleSnap': {
    label: 'Snapping on or off',
    category: 'Tools',
    editor: true,
    // The 2D view has its own snapping (pixel grid, objects).
    run: () =>
      editor().viewMode === '2d'
        ? editor().setSnap2d({ snap2dEnabled: !editor().snap2dEnabled })
        : editor().setSnapEnabled(!editor().snapEnabled),
  },

  // --- View
  'view.frameSelection': {
    label: 'Frame selection',
    category: 'View',
    keys: ['F'],
    editor: true,
    // In the paused game: looks at the selection (Look around).
    enabled: () => viewportInFront() || (pausedGameInFront() && (hasSelection() || gameSelection())),
    run: frameSelection,
  },
  'view.resetCamera': {
    label: 'Reset camera',
    category: 'View',
    editor: true,
    enabled: viewportInFront,
    run: () => getViewportHandle()?.resetView(),
  },
  // --- 2D layers (layers2d)
  'view.layers': {
    label: 'Layers',
    category: 'View',
    editor: true,
    enabled: is2dScene,
    run: () => useLayersStore.getState().setOpen(!useLayersStore.getState().open),
  },
  'view.layerDepth': {
    label: 'Preview layer depth while panning',
    category: 'View',
    editor: true,
    enabled: is2dScene,
    run: () => useLayersStore.getState().setPreviewParallax(!useLayersStore.getState().previewParallax),
  },
  'layers.add': {
    label: 'Add layer',
    category: 'Edit',
    editor: true,
    enabled: is2dScene,
    run: () => void addObjectLayer(),
  },
  'layers.add.color': {
    label: 'Add color wash layer',
    category: 'Edit',
    editor: true,
    enabled: is2dScene,
    run: () => void addFillLayer('color'),
  },
  'layers.add.gradient': {
    label: 'Add gradient layer',
    category: 'Edit',
    editor: true,
    enabled: is2dScene,
    run: () => void addFillLayer('gradient'),
  },
  'layers.add.mist': {
    label: 'Add mist layer',
    category: 'Edit',
    editor: true,
    enabled: is2dScene,
    run: () => void addFillLayer('mist'),
  },
  'layers.add.clouds': {
    label: 'Add clouds layer',
    category: 'Edit',
    editor: true,
    enabled: is2dScene,
    run: () => void addFillLayer('clouds'),
  },
  'layers.add.vignette': {
    label: 'Add vignette layer',
    category: 'Edit',
    editor: true,
    enabled: is2dScene,
    run: () => void addFillLayer('vignette'),
  },
  'layers.add.shafts': {
    label: 'Add light shafts layer',
    category: 'Edit',
    editor: true,
    enabled: is2dScene,
    run: () => void addFillLayer('shafts'),
  },
  'layers.moveSelection': {
    label: 'Move selection to the active layer',
    category: 'Edit',
    editor: true,
    enabled: () => is2dScene() && sceneStore.getState().selection.length > 0,
    run: () => moveObjectsToLayer(sceneStore.getState().selection, activeLayerId()),
  },
  'view.toggleGrid': {
    label: 'Show grid',
    category: 'View',
    keys: ['G'],
    editor: true,
    enabled: viewportInFront,
    run: () => editor().setShowGrid(!editor().showGrid),
  },
  'view.playEffects': {
    label: 'Play effects in the view',
    category: 'View',
    editor: true,
    enabled: viewportInFront,
    run: () => effectsPreview.getState().toggle(),
  },
  'view.screenFilters': {
    label: 'Show screen filters',
    category: 'View',
    editor: true,
    enabled: viewportInFront,
    run: () => filtersView.getState().setShow(!filtersView.getState().show),
  },
  'view.toggleProjection': {
    label: 'Perspective or orthographic view',
    category: 'View',
    editor: true,
    enabled: viewportInFront,
    run: () => editor().setProjection(editor().projection === 'perspective' ? 'orthographic' : 'perspective'),
  },
  'view.toggle2d': {
    label: '2D or 3D view',
    category: 'View',
    keys: ['2'],
    editor: true,
    enabled: viewportInFront,
    run: () => editor().setViewMode(editor().viewMode === '2d' ? '3d' : '2d'),
  },
  'view.zoomActualSize': {
    label: 'Zoom to 100%',
    category: 'View',
    keys: ['Shift+1'],
    editor: true,
    enabled: () => viewportInFront() && editor().viewMode === '2d',
    run: () => getViewportHandle()?.zoomToActualSize(),
  },

  // --- Arrange (sprite draw order within a layer)
  'arrange.forward': {
    label: 'Bring forward',
    category: 'Edit',
    keys: ['Mod+]'],
    editor: true,
    enabled: hasSpriteSelection,
    run: () => getViewportHandle()?.arrange('forward'),
  },
  'arrange.backward': {
    label: 'Send backward',
    category: 'Edit',
    keys: ['Mod+['],
    editor: true,
    enabled: hasSpriteSelection,
    run: () => getViewportHandle()?.arrange('backward'),
  },
  'arrange.front': {
    label: 'Bring to front',
    category: 'Edit',
    keys: ['Mod+Shift+]'],
    editor: true,
    enabled: hasSpriteSelection,
    run: () => getViewportHandle()?.arrange('front'),
  },
  'arrange.back': {
    label: 'Send to back',
    category: 'Edit',
    keys: ['Mod+Shift+['],
    editor: true,
    enabled: hasSpriteSelection,
    run: () => getViewportHandle()?.arrange('back'),
  },
  'sprite.sway': {
    label: 'Sway in the wind',
    category: 'Edit',
    editor: true,
    enabled: hasSpriteSelection,
    run: () => toggleSway(scene().selection),
  },
  'view.resetLayout': {
    label: 'Reset panel layout',
    category: 'View',
    editor: true,
    run: () => {
      clearWorldFocus()
      for (const id of PANEL_IDS) editor().setPanelVisible(id, DEFAULT_PANELS[id])
      layoutStore.getState().resetSize()
    },
  },
  /** The game palette: colors of the built-in tiles and 2D kit things in every scene (palette/PaletteDialog.tsx). */
  'view.artDirection': {
    label: 'Art direction',
    category: 'View',
    editor: true,
    run: openDirectionDialog,
  },
  'view.palette': {
    label: 'Game palette',
    category: 'View',
    editor: true,
    run: openPaletteDialog,
  },
  /** Hides every panel; again brings the same layout back (layout-store toggleWorldFocus). */
  'view.hidePanels': {
    label: 'Hide all panels',
    category: 'View',
    // F11 types nothing, so it works while a text field has focus; the second key is for keyboards whose F11 belongs to the system.
    keys: ['F11', 'Mod+Shift+F'],
    editor: true,
    global: true,
    run: toggleHidePanels,
  },

  // --- Play
  'play.toggle': {
    label: 'Play or stop',
    category: 'Play',
    keys: ['F5'],
    editor: true,
    // Function keys type nothing: they work while a text field has focus too.
    global: true,
    run: togglePlay,
  },
  'play.pause': {
    label: 'Pause or resume',
    category: 'Play',
    keys: ['F6'],
    editor: true,
    global: true,
    enabled: () => play().status === 'playing' || play().status === 'paused',
    run: togglePause,
  },
  'play.step': {
    label: 'Step one frame',
    category: 'Play',
    keys: ['F7'],
    editor: true,
    global: true,
    repeat: true,
    enabled: () => play().status === 'paused',
    run: () => play().step(),
  },
  'play.restart': {
    label: 'Restart',
    category: 'Play',
    keys: ['Shift+F5'],
    editor: true,
    global: true,
    enabled: () => play().status === 'playing' || play().status === 'paused',
    run: restartPlay,
  },
  'play.lookAround': {
    label: 'Look around or game view',
    category: 'Play',
    keys: ['C'],
    editor: true,
    enabled: pausedGameInFront,
    run: toggleLookAround,
  },
  'play.replay': {
    label: 'Gameplay replay…',
    category: 'Play',
    editor: true,
    enabled: notPlaying,
    run: () => shellStore.getState().setReplayOpen(true),
  },
  'play.checks': {
    label: 'Play checks…',
    category: 'Play',
    editor: true,
    enabled: notPlaying,
    run: () => shellStore.getState().setPlayChecksOpen(true),
  },
  'play.frameTime': {
    label: 'Frame time',
    category: 'Play',
    editor: true,
    enabled: () => play().status === 'playing',
    run: openFrameTime,
  },
  'play.walkable': {
    label: 'Show walkable area',
    category: 'Play',
    editor: true,
    // 3D: where enemies and companions can walk, drawn over the game (runtime/nav).
    run: () => {
      setGameNavmesh(!useWalkableView.getState().shown, 'user')
    },
  },
  'play.clearSave': {
    label: 'Clear saved progress',
    category: 'Play',
    editor: true,
    // Play in the editor keeps its own save per project (apart from exported games).
    enabled: () => savedProgressStore.getState().has,
    run: () => {
      clearSavedProgress()
      toast('Saved progress cleared', { id: 'play-save', description: 'Play starts a new game now.' })
    },
  },
  'play.lessShaking': {
    label: 'Less shaking and flashing',
    category: 'Play',
    editor: true,
    // The player's own setting (the game's Settings › Shaking and flashing), for Play of this project.
    run: () => setPlaySetting(SHAKING_SETTING, usePlayShaking.getState().level === 'full' ? 'less' : 'full'),
  },
  'play.clearConsole': {
    label: 'Clear console',
    category: 'Play',
    editor: true,
    enabled: () => play().console.length > 0,
    run: () => play().clearConsole(),
  },

  // --- Panels (order matches the title-bar toggles, left to right)
  'panel.hierarchy': {
    label: 'Objects',
    category: 'Panels',
    keys: ['Mod+1'],
    editor: true,
    global: true,
    run: () => togglePanel('hierarchy'),
  },
  'panel.bottom': {
    label: 'Assets',
    category: 'Panels',
    keys: ['Mod+2'],
    editor: true,
    global: true,
    run: () => toggleBottomTab('assets'),
  },
  'panel.inspector': {
    label: 'Inspector',
    category: 'Panels',
    keys: ['Mod+3'],
    editor: true,
    global: true,
    run: () => togglePanel('inspector'),
  },
  'panel.agent': {
    label: 'AI',
    category: 'Panels',
    keys: ['Mod+4'],
    editor: true,
    global: true,
    run: () => togglePanel('agent'),
  },
  'panel.console': {
    label: 'Console',
    category: 'Panels',
    keys: ['Mod+5'],
    editor: true,
    global: true,
    run: () => toggleBottomTab('console'),
  },
  // Full-size screens (see screens.tsx).
  'view.world': {
    label: 'World',
    category: 'Screens',
    editor: true,
    global: true,
    run: () => shellStore.getState().setScreen('world'),
  },
  // Everything a person can make (learn/MakeScreen.tsx); shows the world again when already in front.
  'view.make': {
    label: 'Make',
    category: 'Screens',
    editor: true,
    global: true,
    run: () => {
      const shell = shellStore.getState()
      shell.setScreen(shell.screen === 'make' ? 'world' : 'make')
    },
  },
  'view.plan': {
    label: 'Plan',
    category: 'Screens',
    keys: ['Mod+B'],
    editor: true,
    global: true,
    run: togglePlan,
  },
  'view.controls': {
    label: 'Controls',
    category: 'Screens',
    keys: ['Mod+6'],
    editor: true,
    global: true,
    run: toggleControls,
  },
  /** The Data screen: the game's tables (items, enemies, levels...) and inventories. */
  'view.data': {
    label: 'Data',
    category: 'Screens',
    keys: ['Mod+8'],
    editor: true,
    global: true,
    run: () => {
      const shell = shellStore.getState()
      shell.setScreen(shell.screen === 'data' ? 'world' : 'data')
    },
  },
  /** The Tuning panel: the project's own sliders, switches and buttons, floating over the world (shown with an empty state when there are none). */
  'view.sliders': {
    label: 'Tuning',
    category: 'View',
    keys: ['Mod+7'],
    editor: true,
    run: () => void import('@/sliders/describe').then((m) => m.toggleSlidersPanel()),
  },
  /** Opens the console without toggling (menus, status bar, "Show console" actions). */
  'panel.console.show': {
    label: 'Show console',
    category: 'Panels',
    editor: true,
    run: showConsole,
  },

  // --- Agent
  'agent.focus': {
    label: 'Ask the AI',
    category: 'Agent',
    keys: ['Mod+L'],
    editor: true,
    global: true,
    run: focusAgentInput,
  },
  'agent.point': {
    label: 'Point at something for the AI',
    category: 'Agent',
    keys: ['F8'],
    editor: true,
    // Also from the running game (it pauses at once) and while writing the message.
    global: true,
    run: () => window.dispatchEvent(new Event(POINT_EVENT)),
  },

  // --- World building (reusable objects, placing, arranging): world/commands.ts
  ...WORLD_COMMANDS,
  // --- Sound: sound/commands.ts
  ...SOUND_COMMANDS,
  // --- My effects: effects/my-effects-commands.ts
  ...MY_EFFECTS_COMMANDS,
  // --- 2D kit: kit2d/commands.ts
  ...KIT2D_COMMANDS,
  // --- Export game: export/commands.ts
  ...EXPORT_COMMANDS,
  // --- Experiments: experiments/commands.ts
  ...EXPERIMENT_COMMANDS,

  // --- Help
  'help.palette': {
    label: 'Find anything…',
    category: 'Help',
    keys: ['Mod+K'],
    global: true,
    run: () => shellStore.getState().setPaletteOpen(true),
  },
  'help.shortcuts': {
    label: 'Keyboard shortcuts',
    category: 'Help',
    keys: ['Mod+/'],
    global: true,
    run: () => shellStore.getState().setShortcutsOpen(true),
  },
  'app.updates': {
    label: 'Check for updates…',
    category: 'Help',
    run: checkForUpdates,
  },
} satisfies Record<string, Command>

export type CommandId = keyof typeof COMMANDS

export function getCommand(id: CommandId): Command {
  return COMMANDS[id]
}

/** Primary display shortcut of a command, if any. */
export function shortcutOf(id: CommandId): string | undefined {
  return getCommand(id).keys?.[0]
}

/** Commands that act on the scene in the viewport; unavailable while a full-size screen covers it. */
const SCENE_COMMANDS = new Set<CommandId>([
  'tool.select',
  'tool.move',
  'tool.rotate',
  'tool.scale',
  'tool.toggleSpace',
  'tool.toggleSnap',
  'view.frameSelection',
  'view.resetCamera',
  'view.toggleGrid',
  'view.playEffects',
  'view.screenFilters',
  'view.toggleProjection',
  'view.toggle2d',
  'view.zoomActualSize',
  'arrange.forward',
  'arrange.backward',
  'arrange.front',
  'arrange.back',
])

export function canRun(id: CommandId): boolean {
  const command = getCommand(id)
  if (command.editor && !hasEditor()) return false
  if (SCENE_COMMANDS.has(id) && worldCovered()) return false
  return command.enabled ? command.enabled() : true
}

/** Runs a command if it is currently available. Returns whether it ran. */
export function runCommand(id: CommandId): boolean {
  if (!canRun(id)) return false
  getCommand(id).run()
  return true
}

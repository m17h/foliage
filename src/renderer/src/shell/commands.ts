/**
 * Central command table. Menus, toolbar tooltips, the keyboard handler and
 * the "Keyboard shortcuts" dialog all read from here, so a shortcut is
 * defined (and displayed) in exactly one place.
 *
 * Shortcut strings use the `Kbd` format: `"Mod+Shift+Z"`, where `Mod` is
 * Ctrl on Windows/Linux and Cmd on macOS. The first entry of `keys` is the
 * one shown in menus and tooltips; the others are extra bindings.
 */
import { isMac, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { editorStore, type BottomTab, type PanelId, type TransformTool } from '@/store/editor'
import { playStore } from '@/store/play'
import type { PlayStartResult } from '@/store/play'
import { projectStore } from '@/store/project'
import { sceneStore, selectCanRedo, selectCanUndo } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { layoutStore } from './layout-store'
import { shellStore } from './shell-store'

export const FOCUS_AGENT_EVENT = 'age:focus-agent-input'

export type CommandCategory = 'File' | 'Edit' | 'Tools' | 'View' | 'Play' | 'Panels' | 'Agent' | 'Help'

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

function setTool(tool: TransformTool) {
  editor().setTool(tool)
}

function togglePanel(panel: PanelId) {
  editor().togglePanel(panel)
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
  getViewportHandle()?.focusSelection()
}

async function revealProject() {
  try {
    await bridge.invoke('project:reveal')
  } catch (err) {
    toast.error('Could not reveal the project folder', { description: String(err) })
  }
}

const DELETE_KEYS = isMac ? ['Backspace', 'Delete'] : ['Delete', 'Backspace']

export const COMMANDS = {
  // --- File
  'file.newProject': {
    label: 'New Project…',
    category: 'File',
    keys: ['Mod+N'],
    global: true,
    run: () => shellStore.getState().setNewProjectOpen(true),
  },
  'file.openProject': {
    label: 'Open Project…',
    category: 'File',
    keys: ['Mod+O'],
    global: true,
    run: () => void projectStore.getState().openWithPicker(),
  },
  'file.reveal': {
    label: 'Reveal Project Folder',
    category: 'File',
    editor: true,
    run: () => void revealProject(),
  },
  'file.closeProject': {
    label: 'Close Project',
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
    enabled: () => selectCanUndo(scene()),
    run: () => scene().undo(),
  },
  'edit.redo': {
    label: 'Redo',
    category: 'Edit',
    keys: ['Mod+Shift+Z', 'Mod+Y'],
    editor: true,
    repeat: true,
    enabled: () => selectCanRedo(scene()),
    run: () => scene().redo(),
  },
  'edit.duplicate': {
    label: 'Duplicate',
    category: 'Edit',
    keys: ['Mod+D'],
    editor: true,
    enabled: hasSelection,
    run: () => scene().duplicateSelection(),
  },
  'edit.delete': {
    label: 'Delete',
    category: 'Edit',
    keys: DELETE_KEYS,
    editor: true,
    enabled: hasSelection,
    run: () => scene().deleteSelection(),
  },
  'edit.deselect': {
    label: 'Deselect All',
    category: 'Edit',
    keys: ['Escape'],
    editor: true,
    enabled: hasSelection,
    run: () => scene().clearSelection(),
  },

  // --- Tools
  // Viewport tools have nothing to act on while the game covers the viewport.
  'tool.select': { label: 'Select', category: 'Tools', keys: ['Q'], editor: true, enabled: notPlaying, run: () => setTool('select') },
  'tool.move': { label: 'Move', category: 'Tools', keys: ['W'], editor: true, enabled: notPlaying, run: () => setTool('move') },
  'tool.rotate': { label: 'Rotate', category: 'Tools', keys: ['E'], editor: true, enabled: notPlaying, run: () => setTool('rotate') },
  'tool.scale': { label: 'Scale', category: 'Tools', keys: ['R'], editor: true, enabled: notPlaying, run: () => setTool('scale') },
  'tool.toggleSpace': {
    label: 'Toggle World / Local Space',
    category: 'Tools',
    keys: ['X'],
    editor: true,
    enabled: notPlaying,
    run: () => editor().toggleSpace(),
  },
  'tool.toggleSnap': {
    label: 'Toggle Snapping',
    category: 'Tools',
    editor: true,
    run: () => editor().setSnapEnabled(!editor().snapEnabled),
  },

  // --- View
  'view.frameSelection': {
    label: 'Frame Selection',
    category: 'View',
    keys: ['F'],
    editor: true,
    enabled: notPlaying,
    run: frameSelection,
  },
  'view.resetCamera': {
    label: 'Reset Camera',
    category: 'View',
    editor: true,
    enabled: notPlaying,
    run: () => getViewportHandle()?.resetView(),
  },
  'view.toggleGrid': {
    label: 'Show Grid',
    category: 'View',
    keys: ['G'],
    editor: true,
    enabled: notPlaying,
    run: () => editor().setShowGrid(!editor().showGrid),
  },
  'view.toggleProjection': {
    label: 'Toggle Perspective / Orthographic',
    category: 'View',
    editor: true,
    enabled: notPlaying,
    run: () => editor().setProjection(editor().projection === 'perspective' ? 'orthographic' : 'perspective'),
  },
  'view.resetLayout': {
    label: 'Reset Panel Layout',
    category: 'View',
    editor: true,
    run: () => {
      for (const id of ['hierarchy', 'inspector', 'bottom', 'agent'] as const) editor().setPanelVisible(id, true)
      layoutStore.getState().resetSize()
    },
  },

  // --- Play
  'play.toggle': {
    label: 'Play / Stop',
    category: 'Play',
    keys: ['F5'],
    editor: true,
    // Function keys type nothing: they work while a text field has focus too.
    global: true,
    run: togglePlay,
  },
  'play.pause': {
    label: 'Pause / Resume',
    category: 'Play',
    keys: ['F6'],
    editor: true,
    global: true,
    enabled: () => play().status === 'playing' || play().status === 'paused',
    run: togglePause,
  },
  'play.step': {
    label: 'Step One Frame',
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
  'play.clearConsole': {
    label: 'Clear Console',
    category: 'Play',
    editor: true,
    enabled: () => play().console.length > 0,
    run: () => play().clearConsole(),
  },

  // --- Panels (order matches the title-bar toggles, left to right)
  'panel.hierarchy': {
    label: 'Hierarchy',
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
    label: 'Agent',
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
  /** Opens the console without toggling (menus, status bar, "Show console" actions). */
  'panel.console.show': {
    label: 'Show Console',
    category: 'Panels',
    editor: true,
    run: showConsole,
  },

  // --- Agent
  'agent.focus': {
    label: 'Ask the Agent',
    category: 'Agent',
    keys: ['Mod+L'],
    editor: true,
    global: true,
    run: focusAgentInput,
  },

  // --- Help
  'help.shortcuts': {
    label: 'Keyboard Shortcuts',
    category: 'Help',
    keys: ['Mod+/'],
    global: true,
    run: () => shellStore.getState().setShortcutsOpen(true),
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

export function canRun(id: CommandId): boolean {
  const command = getCommand(id)
  if (command.editor && !hasEditor()) return false
  return command.enabled ? command.enabled() : true
}

/** Runs a command if it is currently available. Returns whether it ran. */
export function runCommand(id: CommandId): boolean {
  if (!canRun(id)) return false
  getCommand(id).run()
  return true
}

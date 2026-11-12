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
import { editorStore, type PanelId, type TransformTool } from '@/store/editor'
import { projectStore } from '@/store/project'
import { sceneStore, selectCanRedo, selectCanUndo } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { layoutStore } from './layout-store'
import { shellStore } from './shell-store'

export const FOCUS_AGENT_EVENT = 'age:focus-agent-input'

export type CommandCategory = 'File' | 'Edit' | 'Tools' | 'View' | 'Panels' | 'Agent' | 'Help'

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
  'tool.select': { label: 'Select', category: 'Tools', keys: ['Q'], editor: true, run: () => setTool('select') },
  'tool.move': { label: 'Move', category: 'Tools', keys: ['W'], editor: true, run: () => setTool('move') },
  'tool.rotate': { label: 'Rotate', category: 'Tools', keys: ['E'], editor: true, run: () => setTool('rotate') },
  'tool.scale': { label: 'Scale', category: 'Tools', keys: ['R'], editor: true, run: () => setTool('scale') },
  'tool.toggleSpace': {
    label: 'Toggle World / Local Space',
    category: 'Tools',
    keys: ['X'],
    editor: true,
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
    run: frameSelection,
  },
  'view.resetCamera': {
    label: 'Reset Camera',
    category: 'View',
    editor: true,
    run: () => getViewportHandle()?.resetView(),
  },
  'view.toggleGrid': {
    label: 'Show Grid',
    category: 'View',
    keys: ['G'],
    editor: true,
    run: () => editor().setShowGrid(!editor().showGrid),
  },
  'view.toggleProjection': {
    label: 'Toggle Perspective / Orthographic',
    category: 'View',
    editor: true,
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
    run: () => togglePanel('bottom'),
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

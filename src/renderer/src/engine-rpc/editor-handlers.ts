/**
 * The editor's own commands for the agent (`editor_command`) and where parts
 * of the interface are (`capture_editor`): the same list a person searches
 * with Find (Mod+K), run the same way, so every command (present and future)
 * is reachable. Commands that open a dialog for a person answer with what the
 * agent uses instead; what stays the user's (projects, settings, connections,
 * quitting) is refused with a plain reason.
 */
import type { BuiltinComponentKey } from '@shared/scene'
import { BUILTIN_COMPONENT_KEYS, SCENE_FILE_SUFFIX } from '@shared/scene'
import type { EntityPreset } from '@shared/scene-ops'
import { editorRpcSchemas, type EditorCommandRow, type EditorMade, type EditorRpcMethods, type EditorStateSummary } from '@shared/editor-rpc'
import { rankPalette } from '@/shell/palette'
import { COMMANDS, canRun, getCommand, runCommand, type CommandId } from '@/shell/commands'
import { allAddItems, type AddAction } from '@/shell/add-items'
import { addPresetByHand, chooseAdd, runAddAction } from '@/shell/AddMenu'
import { addPlayable2DByHand } from '@/characters2d/actions'
import { setGridSize } from '@/shell/tool-options'
import { shellStore } from '@/shell/shell-store'
import { motionSettled } from '@/components/ui/motion'
import { BUILTIN_META, addComponent } from '@/panels/inspector/section-kit'
import { worldPaletteRows } from '@/world/palette'
import { assetsStore } from '@/panels/assets/assets-store'
import { canDuplicateAsset, copyAsset } from '@/duplicate/assets'
import { DUPLICATE_ARGS } from '@/duplicate/commands'
import { makeUnique } from '@/duplicate/world'
import { repeatStore } from '@/world/repeat-store'
import { saveAsReusable, editOriginal } from '@/world/actions'
import { sceneStore } from '@/store/scene'
import { playStore } from '@/store/play'
import { clearSavedProgress } from '@/play/controller'
import { projectStore, whySceneDidNotOpen } from '@/store/project'
import { worldUndoTarget } from '@/terrain/store'
import { isAiStamp } from '@/store/history-stamp'
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { openCharacterEditor } from '@/panels/character/character-store'
import { openSpriteEditor } from '@/panels/sprites/editor-store'
import { openBakeScreen } from '@/panels/bake/session'
import { isBakeRecipePath } from '@shared/bake'
import { isObjectPath } from '@shared/objects/format'
import { isBoardPath } from '@shared/board'
import { isRigPath } from '@shared/rig/format'
import { isImagePath, isSpriteSheetPath } from '@shared/sprite'
import { boardHandlers } from './board-handlers'
import { loadMyEffectRows, myEffectRows, saveMineFor, SAVE_MINE_ARGS } from '@/effects/my-effects-commands'

type Handlers = { [M in keyof EditorRpcMethods as M extends 'editor.capture' ? never : M]: (params: EditorRpcMethods[M]['params']) => EditorRpcMethods[M]['result'] | Promise<EditorRpcMethods[M]['result']> }

/** Commands that open something only a person can use; what the agent does instead. */
const INSTEAD: Record<string, string> = {
  'file.newProject': 'Creating, opening and closing projects is the user\'s: ask them.',
  'file.openProject': 'Creating, opening and closing projects is the user\'s: ask them.',
  'file.closeProject': 'Creating, opening and closing projects is the user\'s: ask them.',
  'app.settings': 'Settings (connections, tokens, programs) are the user\'s: ask them.',
  'app.updates': 'Updating Foliage is the user\'s choice: they find it in Settings › Updates.',
  'file.import': 'Import copies files from outside the project: ask the user to use Import…, or write the files into the project yourself.',
  'add:import': 'Import copies files from outside the project: ask the user to use Import…, or write the files into the project yourself.',
  'file.newPixelArt': 'Use pixel_create, then editor_command("file.open", {path}) to show it in Pixel Studio.',
  'add:pixel-art': 'Use pixel_create, then editor_command("file.open", {path}) to show it in Pixel Studio.',
  'file.history': 'Project history is available to the person in the File menu.',
  'file.packages': 'Use install_packages.',
  'file.newCharacter': 'Use create_character (or character_from_image), then file.open to show it in the character editor.',
  'add:layered-character': 'Use create_character (or character_from_image), then file.open to show it in the character editor.',
  'add:terrain': 'Use terrain_create.',
  'add:tilemap': 'Use tilemap_create.',
  'add:effect': 'Add an object with an "effect" component (create_entity; built-ins and files: engine_reference("effects")) and check it with view_effect.',
  'help.palette': 'Find is for people; list commands with editor_command() instead.',
  'help.shortcuts': 'That window is for people; every command and its shortcut is in editor_command().',
  'world.brush': 'The place brush follows the user\'s mouse; place many things with place_objects.',
  'game.export': 'Use export_game.',
}

/** Screens whose undo history is not the world's (shell/commands.ts undoTarget): the AI cannot tell its steps there from the user's. */
const OWN_UNDO_SCREENS = new Set(['plan', 'controls', 'data', 'sprites', 'pixel', 'character', 'bake'])

/**
 * Undo and redo are shared with the user: the AI may take back (or redo) only
 * its own last step, never the user's. Throws with what to do instead.
 */
function checkAiUndo(undo: boolean): void {
  const verb = undo ? 'undo' : 'redo'
  if (OWN_UNDO_SCREENS.has(shellStore.getState().screen)) {
    throw new Error(`Not done: ${verb} on this screen would act on the user's own steps. Fix it forward with your tools, or ask the user to ${verb}.`)
  }
  const target = worldUndoTarget()
  const stamp = undo ? target.undoStamp : target.redoStamp
  if (stamp === null) throw new Error(`Nothing to ${verb}.`)
  if (!isAiStamp(stamp)) {
    const label = undo ? target.undoLabel : target.redoLabel
    throw new Error(`Not done: the step to ${verb}${label ? ` ("${label}")` : ''} is the user's, not yours. Fix it forward with your tools (describe_scene, update_entity...), or ask the user to ${verb} it.`)
  }
}

/** Commands taking arguments, and what they are. */
const ARGS: Record<string, string> = {
  'file.open': '{ path }: a scene, board, .pixel.json, .rig.json, sprite sheet or image, .bake.json, .object.json',
  'world.repeat': '{ kind?: "line"|"grid"|"circle", count?, spacing? (m), heading? (deg) }',
  'world.saveReusable': '{ name?, path? }',
  'world.editOriginal': '{ path? } (default: the selected copy\'s original)',
  'tool.gridSize': '{ size, unit?: "px"|"m" } (2D view: the grid, in image pixels or world units; 3D: the move snapping step, m)',
  'effects.saveMine': SAVE_MINE_ARGS,
  ...DUPLICATE_ARGS,
}

const scene = () => sceneStore.getState()

function sceneKind(): '2d' | '3d' {
  return scene().doc?.mode === '2d' ? '2d' : '3d'
}

interface Row extends EditorCommandRow { keywords?: string; run(args: Record<string, unknown>): void | Promise<void> }

/** Commands that exist but cannot run now (wrong selection, screen or scene kind): found by words only. */
function unavailable(): EditorCommandRow[] {
  return (Object.keys(COMMANDS) as CommandId[]).filter((id) => id !== 'panel.console.show' && !canRun(id)).map((id) => {
    const command = getCommand(id)
    return { id, label: `${command.label} (not now: needs a selection, scene or screen)`, where: `${command.category} menu`, keywords: (command as { keywords?: string }).keywords } as EditorCommandRow & { keywords?: string }
  })
}

function str(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`"${field}" must be a non-empty string.`)
  return value.trim()
}
function num(value: unknown, field: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`"${field}" must be a number from ${min} to ${max}.`)
  return value
}

/** A project path as given, in the project's own spelling. */
const projectPath = (value: unknown) => str(value, 'path').replaceAll('\\', '/').replace(/^\.\//, '')

/** Opens a project file where a person would (double-click in Assets). */
async function openFile(args: Record<string, unknown>): Promise<void> {
  const path = projectPath(args.path)
  const lower = path.toLowerCase()
  if (lower.endsWith(SCENE_FILE_SUFFIX)) {
    if (!(await projectStore.getState().openScene(path))) throw new Error(whySceneDidNotOpen())
  } else if (isBoardPath(lower)) await boardHandlers['board.show']({ board: path })
  else if (isBakeRecipePath(lower)) await openBakeScreen({ recipePath: path })
  else if (lower.endsWith('.pixel.json')) openPixelStudio(path)
  else if (isRigPath(lower)) openCharacterEditor(path)
  else if (isSpriteSheetPath(lower) || isImagePath(lower)) openSpriteEditor(path)
  else if (isObjectPath(lower)) await editOriginal(path)
  else throw new Error(`Nothing opens "${path}" in the editor. Open: scenes, boards, .pixel.json, .rig.json, sprite sheets and images, .bake.json, .object.json.`)
}

function rows(): Row[] {
  const out: Row[] = []
  const hasScene = !!scene().doc
  const kind = sceneKind()
  out.push({ id: 'file.open', label: 'Open a file where it is edited', where: 'Assets (double-click)', args: ARGS['file.open'], keywords: 'open show edit screen studio', run: openFile })
  if (hasScene) {
    for (const item of allAddItems(kind)) {
      out.push({
        id: `add:${item.id}`,
        label: item.preset ? `Add ${item.label.charAt(0).toLowerCase()}${item.label.slice(1)}` : item.label,
        where: 'Add menu',
        ...(item.id === 'playable-character' && kind === '2d' ? { args: '{ as?: "platformer"|"top-down" } (default: by the scene gravity)' } : {}),
        keywords: `add new create ${item.keywords}`,
        run: (args) => {
          if (item.preset) addPresetByHand(item.id as EntityPreset, typeof args.parent === 'string' ? { parent: args.parent } : {})
          // 2D: { as: "platformer" | "top-down" } overrides what the scene's gravity picks.
          else if (item.id === 'playable-character' && kind === '2d') addPlayable2DByHand(args.as === 'platformer' || args.as === 'top-down' ? args.as : undefined)
          else runAddAction(item.id as AddAction)
        },
      })
    }
    if (kind === '3d') for (const row of worldPaletteRows()) out.push({ id: row.id, label: row.label, where: row.where, keywords: row.keywords, run: () => chooseAdd(`object:${row.id.slice(4)}`) })
    const selection = scene().selection
    const last = selection[selection.length - 1]
    const components = last ? scene().doc?.entities.find((e) => e.id === last)?.components : undefined
    if (components) {
      for (const key of BUILTIN_COMPONENT_KEYS) {
        if (components[key]) continue
        const meta = BUILTIN_META[key as BuiltinComponentKey]
        out.push({ id: `component:${key}`, label: `Add ${meta.noun} to the selection`, where: 'Inspector, Add', keywords: `${key} component ${meta.description}`, run: () => addComponent(key as BuiltinComponentKey, scene().selection) })
      }
    }
  }
  // The person's saved effects: `mine:<id>` copies one into the project.
  if (projectStore.getState().project) out.push(...myEffectRows())
  for (const id of Object.keys(COMMANDS) as CommandId[]) {
    if (id === 'panel.console.show' || !canRun(id)) continue
    const command = getCommand(id)
    out.push({ id, label: command.label, where: `${command.category} menu`, shortcut: command.keys?.[0], keywords: (command as { keywords?: string }).keywords, ...(ARGS[id] ? { args: ARGS[id] } : {}), run: () => void runCommand(id) })
  }
  return out
}

function stateSummary(): EditorStateSummary {
  const screen = shellStore.getState().screen
  return {
    screen,
    playing: playStore.getState().status,
    selection: scene().selection.slice(0, 50),
    undo: screen === 'world' ? worldUndoTarget().undoLabel : null,
  }
}

const toastTexts = () => [...document.querySelectorAll('section[aria-label="Notifications"] > *')].map((el) => (el.textContent ?? '').trim()).filter(Boolean)
/** A few frames for what a command started to show; no frames come while the window is hidden, so at most 300 ms. */
const frames = (n: number) => new Promise<void>((resolve) => {
  const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
  step(n)
  setTimeout(resolve, 300)
})

/** Special forms of commands that open a dialog for a person. */
async function runWithArgs(id: string, args: Record<string, unknown>): Promise<boolean | EditorMade> {
  // Awaited, and answered with what was made: "an icy bat like this one" is this call and then tweaks.
  if (id === 'edit.duplicateUnique') {
    return makeUnique({ ...(args.id !== undefined ? { ids: [str(args.id, 'id')] } : {}), ...(args.name !== undefined ? { name: str(args.name, 'name') } : {}) })
  }
  if (id === 'assets.duplicate') {
    const path = args.path === undefined ? assetsStore.getState().selected : projectPath(args.path)
    if (!path) throw new Error('Give the file to duplicate: { path: "art/bat.pixel.json" }.')
    await projectStore.getState().refreshFiles()
    if (!canDuplicateAsset(path)) throw new Error(`"${path}" is not a file of the game that can be duplicated (folders, built-in kits and project settings cannot).`)
    const copy = await copyAsset(path, args.name !== undefined ? { name: str(args.name, 'name') } : {})
    // The copy of the file asked for comes first.
    return { objects: [], files: [copy.path, ...copy.files.filter((f) => f !== copy.path)] }
  }
  if (id === 'world.repeat') {
    if (!canRun('world.repeat')) return false
    const repeat = repeatStore.getState()
    repeat.open()
    if (!repeatStore.getState().shown) throw new Error('Repeat needs a selected object in a 3D scene, with the world in front.')
    const kind = args.kind
    if (kind !== undefined && kind !== 'line' && kind !== 'grid' && kind !== 'circle') throw new Error('"kind" is "line", "grid" or "circle".')
    repeatStore.getState().change({
      ...(kind ? { kind } : {}),
      ...(args.count !== undefined ? { count: num(args.count, 'count', 1, 200) } : {}),
      ...(args.spacing !== undefined ? { spacing: num(args.spacing, 'spacing', 0.01, 1000) } : {}),
      ...(args.heading !== undefined ? { heading: num(args.heading, 'heading', -360, 360) } : {}),
    })
    repeatStore.getState().finish(true)
    return true
  }
  if (id === 'world.saveReusable' && (args.name !== undefined || args.path !== undefined)) {
    const target = scene().selection[scene().selection.length - 1]
    if (!target) throw new Error('Select the object to save first (select_entities).')
    const saved = await saveAsReusable(target, { ...(args.name !== undefined ? { name: str(args.name, 'name') } : {}), ...(args.path !== undefined ? { path: str(args.path, 'path') } : {}) })
    if (!saved) throw new Error('It could not be saved (a part of a copy? save the whole copy or unlink it).')
    return true
  }
  if (id === 'tool.gridSize' && args.size !== undefined) {
    const unit = args.unit
    if (unit !== undefined && unit !== 'px' && unit !== 'm') throw new Error('"unit" is "px" or "m".')
    setGridSize(num(args.size, 'size', 0.001, 10000)!, unit)
    return true
  }
  // My effects (effects/my-effects-commands.ts): Claude's save never opens the person's question.
  if (id === 'effects.saveMine') {
    await saveMineFor(args)
    return true
  }
  if (id === 'world.editOriginal' && args.path !== undefined) {
    await editOriginal(str(args.path, 'path'))
    return true
  }
  return false
}

export const editorHandlers: Handlers = {
  async 'editor.commands'({ find }) {
    await loadMyEffectRows()
    const all: (EditorCommandRow & { keywords?: string })[] = rows()
    const ranked = find?.trim() ? rankPalette([...all, ...unavailable()], find) : all
    const limit = find?.trim() ? 40 : 400
    const commands = ranked.slice(0, limit).map(({ id, label, where, shortcut, args }) => ({ id, label, where, ...(shortcut ? { shortcut } : {}), ...(args ? { args } : {}) }))
    return { ...stateSummary(), commands, more: Math.max(0, ranked.length - limit) }
  },

  async 'editor.run'({ id, args = {} }) {
    if (Object.hasOwn(INSTEAD, id)) throw new Error(INSTEAD[id]!)
    if (id === 'edit.undo' || id === 'edit.redo') checkAiUndo(id === 'edit.undo')
    const before = new Set(toastTexts())
    if (id.startsWith('mine:')) await loadMyEffectRows()
    // The menu item follows the person's own progress. Claude's tests keep progress of their own, and asking for a
    // fresh start is clear also when there is nothing to forget.
    if (id === 'play.clearSave' && !canRun(id) && projectStore.getState().project) {
      clearSavedProgress()
      return { ...stateSummary(), ran: id, said: ['Saved progress cleared: play_game starts a new game now.'] }
    }
    const ran = await runWithArgs(id, args)
    if (!ran) {
      const row = rows().find((r) => r.id === id)
      if (!row) {
        const known = id in COMMANDS || id.startsWith('add:') || id.startsWith('component:') || id.startsWith('mine:')
        if (known) throw new Error(`"${id}" cannot run right now${id in COMMANDS ? ` (${getCommand(id as CommandId).label}: it needs ${(getCommand(id as CommandId) as { editor?: boolean }).editor ? 'an open scene, ' : ''}the right selection or screen)` : ''}. editor_command() lists what can run.`)
        const close = rankPalette(rows(), id.replace(/[._:-]+/g, ' ')).slice(0, 5).map((r) => r.id)
        throw new Error(`No command "${id}".${close.length ? ` Close: ${close.join(', ')}.` : ''} editor_command() lists them.`)
      }
      await row.run(args)
    }
    await frames(2)
    const said = toastTexts().filter((t) => !before.has(t))
    return { ...stateSummary(), ran: id, ...(typeof ran === 'object' ? { made: ran } : {}), ...(said.length ? { said: said.slice(0, 5) } : {}) }
  },

  async 'editor.region'({ area = 'window', find }) {
    // Nothing half open: where things are, and the picture taken of them, is how they end up.
    await motionSettled()
    let root: Element | null = document.body
    const panel = (id: string) => document.querySelector(`[data-panel][id="${id}"]`)
    if (area === 'screen') root = [...document.querySelectorAll('[data-screen]')].filter((el) => el.getBoundingClientRect().width > 1).pop() ?? panel('center')
    else if (area === 'viewport') root = panel('viewport')
    else if (area === 'objects') root = panel('hierarchy')
    else if (area === 'inspector') root = panel('inspector')
    else if (area === 'assets') root = panel('bottom')
    else if (area === 'ai') root = panel('agent')
    else if (area === 'sliders') root = document.querySelector('[aria-label="Tuning"]:not(button)')
    else if (area === 'layers') root = document.querySelector('[role="listbox"][aria-label="Layers"]')?.closest('[role="dialog"], [data-radix-popper-content-wrapper]') ?? document.querySelector('[role="listbox"][aria-label="Layers"]')
    else if (area === 'dialog') {
      const open = [...document.querySelectorAll('[role="dialog"], [role="menu"], [role="alertdialog"], [data-radix-popper-content-wrapper]')].filter((el) => el.getBoundingClientRect().width > 0)
      root = open[open.length - 1] ?? null
    }
    if (!root) throw new Error(`The ${area === 'ai' ? 'AI panel' : area === 'objects' ? 'Objects panel' : area} is not showing right now.${area === 'sliders' ? ' editor_command("view.sliders") shows or hides it.' : area === 'layers' ? ' editor_command("view.layers") opens it (2D scenes).' : area === 'dialog' ? '' : ' editor_command() can show panels and screens.'}`)
    let target: Element = root
    let label: string = area
    if (find) {
      const needle = find.trim().toLowerCase()
      const candidates = [...root.querySelectorAll('h1, h2, h3, h4, button, label, span, div, p, [aria-label]')]
      const own = (el: Element) => [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? '').join('').trim().toLowerCase()
      const hit = candidates.find((el) => own(el) === needle || el.getAttribute('aria-label')?.toLowerCase() === needle)
        ?? candidates.find((el) => own(el).startsWith(needle))
      if (!hit) throw new Error(`Nothing labelled "${find}" is showing in the ${area}.`)
      // The part it heads: an inspector section, a dialog, a card, a panel.
      target = hit.closest('[class~="group/section"], [role="dialog"], [role="menu"], [data-screen], section, [data-panel]') ?? hit
      label = find
      target.scrollIntoView({ block: 'nearest' })
    }
    const rect = target.getBoundingClientRect()
    const x = Math.max(0, rect.left)
    const y = Math.max(0, rect.top)
    const width = Math.min(window.innerWidth, rect.right) - x
    const height = Math.min(window.innerHeight, rect.bottom) - y
    if (width < 2 || height < 2) throw new Error(`The ${label} has no size on screen right now (collapsed or hidden).`)
    return { x, y, width, height, label }
  },
}

export const editorSchemas = editorRpcSchemas

/**
 * "Make this screen my own" by hand (the paused game's offer and cards,
 * Preview screens): writes a UI document equal to a built-in GameRules card
 * or the Hud's hearts and counters (`ownScreen`), and points GameRules' (or
 * Hud's) file setting at it, as one undo step of the scene that also holds
 * the file (undo takes both back: the setting, and the file to the trash).
 * The game shows the new document at once (`set-ui-doc`, then the setting).
 */
import { isUiDocPath, serializeUiDoc, type UiDoc } from '@shared/ui-doc/format'
import { OWN_FILES, ownNodeFor, ownScreen, type OwnScreen } from '@shared/ui-doc/own'
import type { Entity } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { holders } from '@/screens-preview/model'
import { sceneStore } from '@/store/scene'
import { commitWithFile } from '@/world/file-undo'
import { adoptUiDoc, getUiDoc } from './store'
import { sceneInputs } from './ui-edit'

/** "ui/title.ui.json", or "ui/title-2.ui.json" when that one is taken (never written over). */
async function freePath(base: string): Promise<string> {
  const stem = base.replace(/\.ui\.json$/i, '')
  for (let i = 1; i < 100; i++) {
    const path = i === 1 ? base : `${stem}-${i}.ui.json`
    if (getUiDoc(path)) continue
    if ((await readProjectText(path)) === null) return path
  }
  return `${stem}-${Date.now()}.ui.json`
}

/** Whether the scene has what shows this screen (GameRules for the cards, a Hud for the HUD). */
export function canMakeOwn(kind: OwnScreen): boolean {
  const h = holders(sceneStore.getState().doc)
  return OWN_FILES[kind].behavior === 'GameRules' ? !!h.rules : !!h.hud
}

/** The file the screen uses now, when it is already the project's own (GameRules' or Hud's setting). */
export function ownFileOf(kind: OwnScreen): string | null {
  const own = OWN_FILES[kind]
  const h = holders(sceneStore.getState().doc)
  const holder = own.behavior === 'GameRules' ? h.rules : h.hud
  const value = holder ? ((holder.components.behaviors as Record<string, Record<string, unknown>> | undefined)?.[own.behavior]?.[own.param]) : undefined
  return typeof value === 'string' && value.trim() && isUiDocPath(value.trim()) ? value.trim() : null
}

/**
 * Makes a built-in screen the project's own. `piece`: what was selected on it, to find its node in the
 * new document. Returns the file and that node (null when it could not be done; the person is told why).
 */
export async function makeScreenOwn(kind: OwnScreen, piece: { part?: string; param?: string } = {}): Promise<{ path: string; node: string | null; doc: UiDoc; step: number | null } | null> {
  const own = OWN_FILES[kind]
  const scene = sceneStore.getState()
  const h = holders(scene.doc)
  const holder = own.behavior === 'GameRules' ? h.rules : h.hud
  if (!scene.doc || !holder) {
    toast.error(`The scene has no ${own.behavior === 'GameRules' ? 'Game rules' : 'HUD'} to show it.`)
    return null
  }
  const inputs = sceneInputs(scene.doc)
  const doc = ownScreen(kind, { rules: inputs.rules, hud: inputs.hud, style: inputs.style, projectName: inputs.projectName })
  const path = await freePath(own.file)
  const text = serializeUiDoc(doc)
  const wrote = await bridge.invoke('project:writeFile', path, text)
  if (!wrote.ok) {
    toast.error(`Couldn’t write ${path}`, { description: wrote.error })
    return null
  }
  // In the editor (and the game) before the setting names it.
  adoptUiDoc(path, doc)
  const step = commitWithFile(
    `Make the ${own.label.charAt(0).toLowerCase()}${own.label.slice(1)} my own`,
    (d) => {
      const entity = d.entities.find((e) => e.id === holder.id)
      if (!entity) return d
      const behaviors = (entity.components.behaviors ?? {}) as Record<string, Record<string, unknown>>
      return updateEntity(d, holder.id, { components: { behaviors: { ...behaviors, [own.behavior]: { ...behaviors[own.behavior], [own.param]: path } } } as Entity['components'] })
    },
    { path, before: null, after: text },
  )
  return { path, node: ownNodeFor(doc, piece.part === 'hud' ? { part: 'hud' } : piece), doc, step }
}

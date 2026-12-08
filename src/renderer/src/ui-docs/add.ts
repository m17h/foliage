/**
 * Add › More › Screens: a new UI document from a template (a menu, a shop,
 * a HUD panel, settings, a dialog) and an object with the Screen behavior
 * that shows it, in one step. The file goes in `ui/`; the user changes it by
 * hand (Preview screens, the paused game) or asks Claude.
 */
import { createEntity, addEntity } from '@shared/scene-ops'
import type { Entity } from '@shared/scene'
import type { FileNode } from '@shared/project'
import { serializeUiDoc } from '@shared/ui-doc/format'
import { newScreenPath, UI_TEMPLATE_INFO, UI_TEMPLATE_LABELS, uiTemplate, type UiTemplate } from '@shared/ui-doc/templates'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { useProjectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'

export const SCREEN_ADD_IDS = ['screen-menu', 'screen-shop', 'screen-hud-panel', 'screen-settings', 'screen-dialog'] as const
export type ScreenAddId = (typeof SCREEN_ADD_IDS)[number]

export function isScreenAdd(id: string): id is ScreenAddId {
  return (SCREEN_ADD_IDS as readonly string[]).includes(id)
}

/** When each one shows at first (its Screen card changes it). */
const SHOWS: Record<UiTemplate, string> = { menu: 'start', shop: 'links', 'hud-panel': 'always', settings: 'links', dialog: 'links' }

/** Every file path in the project. */
export function projectPaths(nodes: readonly FileNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.kind === 'file') out.add(n.path)
    if (n.children) projectPaths(n.children, out)
  }
  return out
}

/** Writes the document and adds the object that shows it (selected). */
export async function addScreenByHand(id: ScreenAddId): Promise<string | null> {
  const kind = id.slice('screen-'.length) as UiTemplate
  const label = UI_TEMPLATE_LABELS[kind]
  if (!sceneStore.getState().doc) return null
  const path = newScreenPath(label, projectPaths(useProjectStore.getState().files))
  const wrote = await bridge.invoke('project:writeFile', path, serializeUiDoc(uiTemplate(kind)))
  if (!wrote.ok) {
    toast.error('Could not make the screen', { description: wrote.error })
    return null
  }
  let made: Entity | null = null
  sceneStore.getState().commit(`Add ${label.toLowerCase()} screen`, (doc) => {
    made = createEntity('empty', { name: kind === 'hud-panel' ? label : `${label} screen`, components: { behaviors: { UiScreen: { file: path, shows: SHOWS[kind] } } } as Entity['components'] })
    return addEntity(doc, made)
  })
  const entity = made as Entity | null
  if (!entity) return null
  sceneStore.getState().select(entity.id)
  const when = SHOWS[kind] === 'start' ? 'It shows when the game starts' : SHOWS[kind] === 'always' ? 'It shows while playing' : 'It opens when a link or code opens it (a Switch’s link “Open” on this object)'
  toast(`${label} screen added`, { description: `${UI_TEMPLATE_INFO[kind]} ${when}; change that on its Screen card. ${path} holds it: "Preview screens" on its Screen card shows it, or ask the AI to change it.` })
  return entity.id
}

/**
 * "Make an inventory screen": writes a UI document for an inventory
 * (shared/game-data/screen.ts), adds an object with the Screen behavior that
 * opens and closes it on a button, and gives the controls an "Inventory"
 * action (I, a controller's Back) when they have none. The scene change is one
 * undo step; the files stay the user's to change by hand.
 */
import type { Entity } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { serializeUiDoc } from '@shared/ui-doc/format'
import { newScreenPath } from '@shared/ui-doc/templates'
import { inventoryScreen } from '@shared/game-data/screen'
import type { InventoryKind } from '@shared/game-data/format'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { controlsStore } from '@/store/controls'
import { useProjectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { projectPaths } from '@/ui-docs/add'
import { gameDataStore, tablesById } from './store'

const ACTION = 'inventory'

/** Makes the screen; returns its path (null: it could not be made). */
export async function makeInventoryScreen(id: string, inv: InventoryKind): Promise<string | null> {
  const files = gameDataStore.getState().files
  const kinds: Record<string, InventoryKind> = {}
  for (const e of Object.values(files)) if (e.kind === 'inventory' && e.doc) kinds[e.id] = e.doc as InventoryKind
  kinds[id] = inv
  const doc = inventoryScreen(id, kinds, tablesById(files))
  const path = newScreenPath(inv.name || id, projectPaths(useProjectStore.getState().files))
  const wrote = await bridge.invoke('project:writeFile', path, serializeUiDoc(doc))
  if (!wrote.ok) {
    toast.error('Could not make the screen', { description: wrote.error })
    return null
  }
  // A button for it in the controls (when there is none yet).
  const controls = controlsStore.getState()
  if (!controls.doc.actions.some((a) => a.id === ACTION)) {
    controls.setDoc({ ...controls.doc, actions: [...controls.doc.actions, { kind: 'button', id: ACTION, label: 'Inventory', description: 'Open and close the inventory.', bindings: ['KeyI', 'GamepadBack'] }] }, 'Add the Inventory action')
  }
  if (sceneStore.getState().doc) {
    let made: Entity | null = null
    sceneStore.getState().commit(`Add ${inv.name || id} screen`, (scene) => {
      made = createEntity('empty', { name: `${inv.name || 'Inventory'} screen`, components: { behaviors: { UiScreen: { file: path, shows: 'button', button: ACTION } } } as Entity['components'] })
      return addEntity(scene, made)
    })
  }
  return path
}

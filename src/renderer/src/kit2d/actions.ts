/**
 * The 2D kit in the editor: which look and view the open scene takes, kit
 * object paths for it, placing an item, and "Make my own from this…" (the
 * item's sheet and normal map copied into the project and opened in Pixel
 * Studio).
 */
import { create } from 'zustand'
import { installKitSheetMaker } from './sheet-maker'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { bytesToBase64 } from '@shared/pixel/base64'
import { encodePng } from '@shared/pixel/png'
import { serializeSpriteSheet } from '@shared/sprite'
import { commitEntities, describeEntities } from '@/panels/inspector/edit'
import { patchComponent } from '@shared/scene-ops'
import { getTilemap } from '@/tilemap/store'
import { applyKitScenePlan, kit2dItem, kitObjectPath, kitScenePlan, kitSheetAsync, kitSpriteValue, lookOfScene, parseKitSprite, sceneTilemapLook, setKit2dDefaults, setKit2dDefaultsSource, setKitTilemapLook, viewForGravity, type KitLookId, type KitRef, type KitView } from '@shared/kit2d/catalog'
import { KIT_LOOKS } from '@shared/kit2d/looks'
import { getFileIndex } from '@/panels/assets/file-index'
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { useProjectStore } from '@/store/project'
import { sceneStore, useSceneStore } from '@/store/scene'
import { placeObject } from '@/world/actions'

const KEY = 'foliage.kit2d.look'

interface KitLookState {
  /** The look chosen in the picker (null: the scene's own, else rich). */
  chosen: KitLookId | null
  choose(look: KitLookId): void
}

export const useKitLook = create<KitLookState>((set) => ({
  chosen: (() => {
    try {
      const v = localStorage.getItem(KEY)
      return v === 'classic' || v === 'rich' ? v : null
    } catch {
      return null
    }
  })(),
  choose(look) {
    set({ chosen: look })
    try {
      localStorage.setItem(KEY, look)
    } catch {
      /* storage unavailable */
    }
  },
}))

/** The look and view kit items take in the open scene. */
export function sceneKit(): { look: KitLookId; view: KitView } {
  const doc = sceneStore.getState().doc
  const used = doc ? lookOfScene(doc.entities as never) : 'rich'
  const anyKit = doc?.entities.some((e) => {
    const sprite = (e.components as { sprite?: { image?: string } }).sprite
    const copy = (e.components as { copyOf?: { file?: string } }).copyOf
    return (sprite?.image && parseKitSprite(sprite.image)) || copy?.file?.includes('kit2d')
  })
  // A tilemap decides (its tiles' resolution), then kit things already placed, then the look last chosen.
  const tiles = doc ? sceneTilemapLook(doc.entities as never) : null
  return { look: tiles ?? (anyKit ? used : (useKitLook.getState().chosen ?? used)), view: doc ? viewForGravity(doc.gravity) : 'top' }
}

/** Same, as a hook (re-renders when the scene's gravity or the chosen look changes). */
export function useSceneKit(): { look: KitLookId; view: KitView } {
  useSceneStore((s) => s.doc?.gravity.join(','))
  useSceneStore((s) => s.doc?.entities.length)
  useKitLook((s) => s.chosen)
  return sceneKit()
}

/** The kit object path of an item for the open scene. */
export function kitPathFor(id: string, kit = sceneKit()): string {
  return kitObjectPath({ ...kit, id })
}

/**
 * Top-down scenes sort kit items by where they stand (`sort2d: "feet"`);
 * kit objects never use z. Turned on, as its own undo step, the first time
 * kit items go into a top-down scene that still sorts by depth.
 */
export function ensureFeetSort(look: KitLookId = sceneKit().look): void {
  const store = sceneStore.getState()
  const doc = store.doc
  if (!doc || doc.mode !== '2d') return
  const plan = kitScenePlan(doc as never, look)
  if (!plan.sort && !plan.camera) return
  store.commit(plan.camera ? `Set the view for ${KIT_LOOKS[look].label.toLowerCase()} art` : 'Sort by where things stand', (d) => applyKitScenePlan(d as never, plan) as never)
  if (plan.sort) toast.info('This scene now sorts by where things stand', { description: 'Things lower on screen draw in front, so characters walk behind trees and houses. Scene settings can turn it off.', duration: 6000 })
}

/**
 * Folds the scene's preparation for kit art (sorting by feet, the camera's
 * pixels per unit) into the step that was just made (placing kit items), so
 * it undoes with it. Nothing happens when the scene is already set.
 */
export function amendKitScene(look: KitLookId = sceneKit().look): void {
  const state = sceneStore.getState()
  const doc = state.doc
  if (!doc || doc.mode !== '2d' || state.gestureBase) return
  const plan = kitScenePlan(doc as never, look)
  if (!plan.sort && !plan.camera) return
  sceneStore.setState({ doc: applyKitScenePlan(doc as never, plan) as never })
  if (plan.sort) toast.info('This scene now sorts by where things stand', { description: 'Things lower on screen draw in front, so characters walk behind trees and houses. Scene settings can turn it off.', duration: 6000 })
}

/** Puts a kit item in the middle of the view (copied into the project's 2D kit folder on first use). */
export async function placeKitItem(id: string, kit: { look: KitLookId; view: KitView; directions?: 4 | 8 } = sceneKit()): Promise<string | null> {
  const placed = await placeObject(kitPathFor(id, kit))
  if (placed) amendKitScene(kit.look)
  if (placed && kit.directions === 8) drawInEightDirections(placed, { look: kit.look, view: kit.view, id })
  return placed
}

/**
 * Draws a placed kit character in eight directions (diagonals too) instead
 * of four: its sprite asks for `?directions=8`. Folded into the last undo
 * step (the placing). The sheet takes about 1.8x as long to build, once.
 */
export function drawInEightDirections(entityId: string, ref: KitRef): void {
  const state = sceneStore.getState()
  const doc = state.doc
  if (!doc || !kit2dItem(ref.id)?.facings) return
  sceneStore.setState({ doc: patchComponent(doc, entityId, 'sprite', { image: kitSpriteValue({ ...ref, directions: 8 }) }) as never })
}

/** A free project path like `assets/sprites/kit/oak 2.png`. */
function freePath(folder: string, name: string): string {
  const files = new Set(getFileIndex(useProjectStore.getState().files).all.map((n) => n.path.toLowerCase()))
  for (let i = 1; ; i++) {
    const base = i === 1 ? name : `${name} ${i}`
    if (!files.has(`${folder}/${base}.png`.toLowerCase()) && !files.has(`${folder}/${base}.sprite.json`.toLowerCase())) return `${folder}/${base}`
  }
}

/**
 * Copies a kit item's sheet (image, normal map, sprite sheet with its
 * animations and facings) into the project, puts it on the selected
 * objects that show that item, and opens the image in Pixel Studio.
 */
export async function makeOwnFromKit(ref: KitRef): Promise<string | null> {
  const def = kit2dItem(ref.id)
  if (!def) return null
  const sheet = await kitSheetAsync(ref)
  const base = freePath('assets/sprites/kit', ref.id)
  const png = `${base}.png`
  const normal = `${base}.normal.png`
  const sheetPath = `${base}.sprite.json`
  const name = base.slice(base.lastIndexOf('/') + 1)
  const wrote = [
    await bridge.invoke('project:writeBytes', png, bytesToBase64(encodePng(sheet.image as never))),
    await bridge.invoke('project:writeBytes', normal, bytesToBase64(encodePng(sheet.normal as never))),
    await bridge.invoke('project:writeFile', sheetPath, serializeSpriteSheet({ ...sheet.sheet, image: `${name}.png`, normalMap: `${name}.normal.png` })),
  ]
  const failed = wrote.find((w) => !w.ok)
  if (failed && !failed.ok) {
    toast.error(`${def.name} could not be copied`, { description: failed.error })
    return null
  }
  // Objects showing this item (selected ones, or their copies' sprites) switch to the copy.
  const doc = sceneStore.getState().doc
  const value = kitSpriteValue(ref)
  const ids = (doc?.entities ?? []).filter((e) => sceneStore.getState().selection.includes(e.id) && (e.components as { sprite?: { image?: string } }).sprite?.image === value).map((e) => e.id)
  if (ids.length) {
    commitEntities(
      () => `Use ${name} on ${describeEntities(ids)}`,
      ids,
      (entity) => (entity.components.sprite ? { components: { sprite: { ...entity.components.sprite, image: sheetPath } } } : null),
    )
  }
  openPixelStudio(png)
  toast.info(`${def.name} is yours to redraw`, { description: `Saved as ${sheetPath} with its frames, animations and normal map. Save in Pixel Studio and the art updates.`, duration: 8000 })
  return sheetPath
}

// Short kit paths ("2D kit/oak") resolve with the open scene's look and view.
sceneStore.subscribe((s, prev) => {
  if (s.doc === prev.doc || s.doc?.mode !== '2d') return
  setKit2dDefaults(sceneKit())
})
useKitLook.subscribe(() => {
  if (sceneStore.getState().doc?.mode === '2d') setKit2dDefaults(sceneKit())
})
// Read when asked, so a tilemap opened after the scene still counts.
setKit2dDefaultsSource(() => (sceneStore.getState().doc?.mode === '2d' ? sceneKit() : null))
setKitTilemapLook((file) => getTilemap(file)?.doc.look ?? null)

// Kit sheets are built in a worker in the editor (and kept across sessions).
installKitSheetMaker()

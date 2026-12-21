/** Tags of the world: objects of a scene, and spots ("put it here"). */
import { Box as BoxIcon, MapPin } from 'lucide-react'
import type { Entity, SceneDoc, Vec3 } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { getFileIndex } from '@/panels/assets/file-index'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { shellStore } from '@/shell/shell-store'
import { getViewportHandle } from '@/viewport/handle'
import { playStore } from '@/store/play'
import { worldPosition } from '@/world/transforms'
import { compact, point } from '../facts'
import { registerTagKind, type TagLook, type TagState } from '../registry'
import { objectBox, spotBox } from '../surfaces'

export type ObjectRef = { id: string; scene: string }
export type PlaceRef = { at: Vec3 | null; scene: string | null; /** Fractions of the view, when there is no place in the world to name. */ onScreen?: [number, number] }

const onlyWhen = <T extends object>(when: unknown, value: T): T | Record<string, never> => (when ? value : {})
const plain = (v: readonly number[], usual: number) => v.every((n) => n === usual)

/** What the agent is told about an object of a scene. */
export function objectFacts(doc: SceneDoc, scene: string, entity: Entity): Record<string, unknown> {
  const parent = entity.parent ? findEntity(doc, entity.parent) : undefined
  const inside = doc.entities.filter((e) => e.parent === entity.id)
  const { position, rotation, scale } = entity.transform
  return {
    is: 'an object in the scene', name: entity.name, id: entity.id, scene,
    position: point(position),
    ...onlyWhen(parent, { positionInWorld: point(worldPosition(doc, entity.id).toArray()), partOf: parent && { id: parent.id, name: parent.name } }),
    ...onlyWhen(!plain(rotation, 0), { rotation: point(rotation) }),
    ...onlyWhen(!plain(scale, 1), { scale: point(scale) }),
    ...onlyWhen(entity.enabled === false, { hidden: true }),
    ...onlyWhen(inside.length, { contains: inside.slice(0, 8).map((e) => `${e.name} (${e.id})`), ...onlyWhen(inside.length > 8, { containsMore: inside.length - 8 }) }),
    components: compact(entity.components),
  }
}

/** The scenes' files as last read, only to tell whether an object of another scene still exists. */
async function sceneDoc(path: string): Promise<SceneDoc | null | 'missing'> {
  const open = sceneStore.getState()
  if (open.path === path && open.doc) return open.doc
  const text = await readProjectText(path)
  if (text === null) return getFileIndex(projectStore.getState().files).byPath.has(path) ? null : 'missing'
  try {
    const doc = JSON.parse(text) as SceneDoc
    return Array.isArray(doc.entities) ? doc : null
  } catch {
    return null
  }
}

const deleted: TagLook & TagState = { now: 'gone', why: 'It was deleted from the scene.' }

registerTagKind<ObjectRef>({
  kind: 'object',
  word: 'Object',
  icon: BoxIcon,
  async look({ id, scene }): Promise<TagLook> {
    const doc = await sceneDoc(scene)
    if (doc === 'missing') return { now: 'gone', why: `Its scene (${scene}) no longer exists.` }
    if (!doc) return { now: 'unknown' }
    const entity = doc.entities.find((e) => e.id === id)
    if (!entity) return deleted
    return { now: 'here', name: entity.name, facts: objectFacts(doc, scene, entity) }
  },
  state({ id, scene }): TagState {
    const { doc, path } = sceneStore.getState()
    if (!doc || path !== scene) return { now: 'unknown' }
    const entity = findEntity(doc, id)
    return entity ? { now: 'here', name: entity.name } : { now: 'gone', why: 'This object was deleted' }
  },
  watch: (changed) => sceneStore.subscribe((s, p) => { if (s.doc !== p.doc || s.path !== p.path) changed() }),
  where: ({ id, scene }) => (sceneStore.getState().path === scene ? objectBox(id) : null),
  open({ id, scene }) {
    void inScene(scene, () => {
      const { doc, select } = sceneStore.getState()
      if (!doc || !findEntity(doc, id)) return
      select(id, 'replace')
      if (playStore.getState().status === 'stopped') getViewportHandle()?.focusSelection()
    })
  },
})

/** Shows the world with a scene open, then does something there. */
async function inScene(scene: string | null, then: () => void): Promise<void> {
  shellStore.getState().setScreen('world')
  if (scene && sceneStore.getState().path !== scene && !(await projectStore.getState().openScene(scene))) return
  requestAnimationFrame(then)
}

registerTagKind<PlaceRef>({
  kind: 'place',
  word: 'Spot',
  icon: MapPin,
  spot: true,
  where: ({ at, scene }) => (at && sceneStore.getState().path === scene ? spotBox(at) : null),
  open({ at, scene }) {
    if (at) void inScene(scene, () => { if (playStore.getState().status === 'stopped') getViewportHandle()?.showSpot?.(at, 0.6) })
  },
})

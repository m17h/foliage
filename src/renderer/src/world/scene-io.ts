/**
 * Reading and writing what the scene store edits: scene files (copies of
 * reusable objects expanded on read and written back as their changes) and
 * reusable object files opened on their own ("Edit original": the object
 * alone in the viewport, saved to its `.object.json`).
 */
import { createEmptyScene, serializeScene, type Entity, type SceneDoc } from '@shared/scene'
import type { SceneReadResult } from '@shared/project'
import { isObjectPath, objectRoot, parseObject, serializeObject, type ObjectDoc } from '@shared/objects/format'
import { linkedFiles } from '@shared/objects/link'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { adoptObject, ensureObjects, linkContext, objectLibrary } from './library'
import { sceneStore } from '@/store/scene'

/** Entities the editing view adds around an object (light): never saved. */
export const STUDIO_PREFIX = '__studio'

export function isStudioEntity(id: string): boolean {
  return id.startsWith(STUDIO_PREFIX)
}

let lastEnvironment: SceneDoc['environment'] | null = null
/** The sun of that scene (the sky and the light follow it): its rotation and light. */
let lastSun: Pick<Entity, 'transform' | 'components'> | null = null

function sunOf(doc: SceneDoc): Pick<Entity, 'transform' | 'components'> | null {
  const preferred = doc.environment.sky?.sun
  const suns = doc.entities.filter((e) => e.enabled && e.components.light?.kind === 'directional')
  const sun = suns.find((e) => e.id === preferred) ?? suns[0]
  return sun ? { transform: sun.transform, components: { light: sun.components.light } as Entity['components'] } : null
}

/**
 * The look of the last 3D scene that was open: the editing view of a
 * reusable object shows it (the scene is unloaded before the object is read).
 */
export function trackSceneLook(): () => void {
  const remember = (doc: SceneDoc | null, path: string | null) => {
    if (doc && path && !isObjectPath(path) && doc.mode === '3d') {
      lastEnvironment = doc.environment
      lastSun = sunOf(doc)
    }
  }
  remember(sceneStore.getState().doc, sceneStore.getState().path)
  return sceneStore.subscribe((s, p) => {
    if (s.doc !== p.doc || s.path !== p.path) remember(s.doc, s.path)
  })
}

/** What an object file keeps besides its entities, by path, while it is open. */
const objectMeta = new Map<string, Pick<ObjectDoc, 'id' | 'name' | 'description'>>()

const STUDIO_LIGHT = `${STUDIO_PREFIX}-light`
/** The object's description rides on the studio light while it is open, so undo and redo restore it with the rest. */
export const ABOUT_KEY = 'objectAbout'

function studioEntities(description: string, sun: Pick<Entity, 'transform' | 'components'> | null): Entity[] {
  // The sun of the scene it was opened from (the sky follows it, so the look matches), else a neutral key light.
  const light = sun?.components.light ?? { kind: 'directional', color: '#ffffff', intensity: 2.2, range: 10, angle: 45, castShadow: true }
  return [
    {
      id: STUDIO_LIGHT,
      name: 'Light (while editing)',
      parent: null,
      enabled: true,
      transform: { position: [4, 8, 4], rotation: sun?.transform.rotation ?? [-50, 35, 0], scale: [1, 1, 1] },
      components: { light, [ABOUT_KEY]: description } as Entity['components'],
    },
  ]
}

/** The description of the object open on its own, as the document has it now. */
export function aboutOf(doc: SceneDoc | null): string | undefined {
  const value = (doc?.entities.find((e) => e.id === STUDIO_LIGHT)?.components as Record<string, unknown> | undefined)?.[ABOUT_KEY]
  return typeof value === 'string' ? value : undefined
}

/** Name and description of the object open on its own: saved with its next write (one step, like any edit). */
export function setObjectMeta(path: string, patch: Partial<Pick<ObjectDoc, 'name' | 'description'>>): void {
  const meta = objectMeta.get(path)
  if (!meta) return
  objectMeta.set(path, { ...meta, ...patch })
  // A real change of the document makes it save, and undo restores the name and description with it.
  const store = sceneStore.getState()
  if (store.path !== path) return
  if (patch.name) store.commit('Rename object', (d) => ({ ...d, name: patch.name! }))
  if ('description' in patch && (patch.description ?? '') !== (aboutOf(store.doc) ?? '')) {
    store.commit('Change description', (d) => ({
      ...d,
      entities: d.entities.map((e) => (e.id === STUDIO_LIGHT ? { ...e, components: { ...e.components, [ABOUT_KEY]: patch.description ?? '' } as Entity['components'] } : e)),
    }))
  }
}

/** A reusable object as a document the scene editor can open: its entities (copies expanded), a light, and the look of the world it was opened from. */
export function objectAsScene(path: string, doc: ObjectDoc, environment?: SceneDoc['environment'], sun: Pick<Entity, 'transform' | 'components'> | null = environment ? lastSun : null): SceneDoc {
  objectMeta.set(path, { id: doc.id, name: doc.name, description: doc.description })
  const root = objectRoot(doc)
  const entities = doc.entities.map((e) => (e.id === root.id ? { ...e, transform: { ...e.transform, position: [0, 0, 0] as [number, number, number] } } : e))
  const expanded = linkContext().expand(entities).entities
  const scene = createEmptyScene(doc.name || 'Object', '3d')
  return { ...scene, environment: environment ?? { ...scene.environment, ambientIntensity: 0.55 }, entities: [...expanded, ...studioEntities(doc.description ?? '', sun)] }
}

/** The object file content of an editing document: nested copies compacted, extra top-level objects under the root. */
export function sceneAsObject(path: string, doc: SceneDoc): ObjectDoc {
  const meta: Partial<Pick<ObjectDoc, 'id' | 'name' | 'description'>> = objectMeta.get(path) ?? {}
  const entities = linkContext().compact(doc.entities.filter((e) => !isStudioEntity(e.id)))
  const roots = entities.filter((e) => e.parent === null)
  const root = roots[0]
  if (!root) throw new Error('The object has nothing in it.')
  const fixed = entities.map((e) => (e.parent === null && e !== root ? { ...e, parent: root.id } : e))
  const about = aboutOf(doc)
  const description = about === undefined ? meta.description : about.trim() || undefined
  return { format: 'foliage.object', version: 1, id: meta.id, name: doc.name || meta.name || 'Object', description, entities: fixed } as ObjectDoc
}

export type EditorReadResult = SceneReadResult

/** Reads a scene or object file for the editor, with every copy expanded. */
export async function readForEditor(path: string): Promise<EditorReadResult> {
  if (isObjectPath(path)) {
    const text = await readProjectText(path)
    if (text === null) return { ok: false, error: `Could not read ${path}.`, text: null }
    const parsed = parseObject(text)
    if (!parsed.ok) return { ok: false, error: parsed.error, text }
    await ensureObjects(linkedFiles(parsed.doc.entities))
    // Shown in the look of the world it was opened from (sky, light), so it looks as it will there.
    const current = sceneStore.getState()
    const environment = current.doc && current.path && !isObjectPath(current.path) && current.doc.mode === '3d' ? current.doc.environment : lastEnvironment
    if (environment) lastEnvironment = environment
    return { ok: true, doc: objectAsScene(path, parsed.doc, environment ?? undefined), text }
  }
  const result = await bridge.invoke('project:readScene', path)
  if (!result.ok) return result
  const files = linkedFiles(result.doc.entities)
  if (!files.length) return result
  await ensureObjects(files)
  const { entities, problems } = linkContext().expand(result.doc.entities)
  objectLibrary.setState({ problems })
  return { ok: true, doc: { ...result.doc, entities }, text: result.text }
}

/** Text to write for the document open at `path` (throws when it cannot be saved). */
export function serializeForDisk(path: string, doc: SceneDoc): string {
  if (isObjectPath(path)) {
    const object = sceneAsObject(path, doc)
    const text = serializeObject(object)
    const reparsed = parseObject(text)
    // Copies elsewhere follow right away (the watcher would only confirm it).
    if (reparsed.ok) adoptObject(path, reparsed.doc)
    return text
  }
  if (!doc.entities.some((e) => (e.components as Record<string, unknown>).copyOf)) return serializeScene(doc)
  return serializeScene({ ...doc, entities: linkContext().compact(doc.entities) })
}

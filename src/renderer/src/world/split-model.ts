/**
 * "Split into pieces": an object that shows one model becomes objects a
 * person can grab, one per part of the model, in one undo step. A model
 * whose file has named parts keeps its file (every piece shows its part of
 * it). A model joined into one mesh is written again beside the original
 * with its separate things as parts; undo takes that file away again.
 */
import type { SceneDoc, Vec3 } from '@shared/scene'
import { childrenOf, findEntity } from '@shared/scene-ops'
import type { SurfaceComponent } from '@shared/surface/component'
import { bytesToBase64 } from '@shared/pixel/base64'
import { countParts, modelParts } from '@runtime/render/models'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'
import { projectFileUrl } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { copyInfo } from './actions'
import { commitWithMadeFiles } from './file-undo'
import { splitEntities } from './split-entities'
import { splitLooseModel } from './split-pieces'
import { worldMatrix } from './transforms'

/** More separate objects than this are no easier to work with than one. */
const MOST = 1000

export interface SplitResult {
  id: string
  name: string
  /** The new file, when the model had to be written again as parts. */
  file: string | null
  /** The new objects (groups left out), with their place in the world and their size. */
  pieces: { id: string; name: string; position: Vec3; size: Vec3 }[]
}

/** Why an object's model cannot be split, in plain words, or null (what only its file can tell comes later). */
export function splitProblem(doc: SceneDoc | null, id: string | null | undefined): string | null {
  const entity = doc && id ? findEntity(doc, id) : undefined
  const model = entity?.components.model
  if (!doc || !id) return 'Select an object that shows a 3D model.'
  if (!entity) return `There is no object "${id}" in the open scene (yet): make it first, then split it.`
  if (!model?.file) return `"${entity.name}" shows no 3D model, so there is nothing to split.`
  if (copyInfo(doc, entity.id)) return 'It is a copy of a reusable object: open the original to split it, or unlink the copy.'
  if (model.file.startsWith('builtin:')) return 'The built-in hero moves as one body.'
  if ((entity.components.surface as SurfaceComponent | undefined)?.paint) return 'It has marks painted by hand, which belong to the whole model.'
  const template = editorModelAssets().peek(model.file)?.data
  if (template?.skinned) return 'It is a character: its parts move with its bones.'
  if (template?.ownClipInfo.length) return 'Its animations move its parts, so it has to stay one model.'
  return null
}

function freePath(path: string): string {
  const taken = new Set<string>()
  const walk = (nodes: readonly { path: string; children?: readonly unknown[] }[]) => {
    for (const n of nodes) {
      taken.add(n.path.toLowerCase())
      if (n.children) walk(n.children as { path: string }[])
    }
  }
  walk(projectStore.getState().files)
  const stem = path.replace(/\.(glb|gltf)$/i, '')
  for (let n = 1; ; n++) {
    const next = `${stem}-pieces${n === 1 ? '' : `-${n}`}.glb`
    if (!taken.has(next.toLowerCase())) return next
  }
}

/** Splits one object's model. Throws a plain reason when it cannot. */
export async function splitModel(id: string): Promise<SplitResult> {
  const doc = sceneStore.getState().doc
  const path = sceneStore.getState().path
  const early = splitProblem(doc, id)
  if (early) throw new Error(early)
  const model = findEntity(doc!, id)!.components.model!
  const assets = editorModelAssets()
  await assets.whenSettled([model.file])
  const asset = assets.get(model.file)
  const whole = asset.data
  const shown = whole?.part(model.part ?? '')
  if (!whole || !shown) throw new Error(asset.error ?? `"${model.file}" has no part "${model.part}".`)
  const late = splitProblem(doc, id)
  if (late) throw new Error(late)

  let file = model.file
  let parts = modelParts(whole.scene, model.part ?? '')
  let made: { files: string[]; folders: string[] } = { files: [], folders: [] }
  if (parts.length < 2) {
    const response = await fetch(projectFileUrl(model.file, Date.now()), { cache: 'no-store' })
    if (!response.ok) throw new Error(`"${model.file}" could not be read.`)
    const split = await splitLooseModel(new Uint8Array(await response.arrayBuffer()), model.part ?? '').catch((error: unknown) => {
      throw new Error(`This model can’t be split: ${error instanceof Error ? error.message : String(error)}.`)
    })
    if (!split) throw new Error('Everything in this model touches, so there is nothing to take apart.')
    await projectStore.getState().refreshFiles()
    const target = freePath(model.file)
    const result = await bridge.invoke('project:makeFiles', [{ path: target, base64: bytesToBase64(split.bytes) }])
    if (!result.ok) throw new Error(`Could not save the pieces: ${result.error}`)
    made = result.value
    file = target
    try {
      await projectStore.getState().refreshFiles()
      // Asked for before under this name (a split that was undone), it still says "file not found".
      assets.invalidate(file)
      await assets.whenSettled([file])
      const written = assets.get(file)
      if (!written.data) throw new Error(written.error ?? 'The pieces could not be read back.')
      parts = modelParts(written.data.scene)
    } catch (error) {
      await bridge.invoke('project:removeFiles', made.files, made.folders)
      throw error
    }
  }
  const count = countParts(parts)
  const now = sceneStore.getState()
  const entity = now.doc && now.path === path ? findEntity(now.doc, id) : undefined
  const stale = !entity || entity.components.model?.file !== model.file || entity.components.model.part !== model.part
  if (count > MOST || stale) {
    if (made.files.length) await bridge.invoke('project:removeFiles', made.files, made.folders)
    throw new Error(stale ? 'The object changed while its model was being split. Try again.' : `This model has ${count} parts: too many to be separate objects. Join the small ones that belong together in the model first.`)
  }
  const entities = splitEntities(entity, parts, shown.bounds, file, undefined, childrenOf(now.doc!, id).map((e) => e.name))
  commitWithMadeFiles(
    `Split ${entity.name} into ${count} objects`,
    (d) => {
      const at = d.entities.findIndex((e) => e.id === id)
      return { ...d, entities: [...d.entities.slice(0, at), ...entities, ...d.entities.slice(at + 1)] }
    },
    made,
  )
  const after = sceneStore.getState().doc!
  const byId = new Map(after.entities.map((e) => [e.id, e]))
  const template = assets.get(file).data
  const pieces = entities.slice(1).flatMap((e) => {
    const box = template?.part(e.components.model?.part ?? '')?.bounds
    if (!e.components.model || !box) return []
    const m = worldMatrix(after, e.id, byId).elements
    const r = (v: number) => Math.round(v * 100) / 100
    const s = [0, 4, 8].map((k) => Math.hypot(m[k]!, m[k + 1]!, m[k + 2]!))
    return [{ id: e.id, name: e.name, position: [r(m[12]!), r(m[13]!), r(m[14]!)] as Vec3, size: [r((box.max.x - box.min.x) * s[0]!), r((box.max.y - box.min.y) * s[1]!), r((box.max.z - box.min.z) * s[2]!)] as Vec3 }]
  })
  return { id, name: entity.name, file: made.files[0] ?? null, pieces }
}

/** By hand: splits it, selects the pieces' group and says what happened. */
export async function splitModelByHand(id: string): Promise<boolean> {
  try {
    const result = await splitModel(id)
    sceneStore.getState().select(id)
    toast.success(`${result.name} is now ${result.pieces.length} objects`, { description: 'Click any of them to move, turn, resize or remove it. Undo puts it back together.' })
    return true
  } catch (error) {
    toast.info('Not split', { description: error instanceof Error ? error.message : String(error) })
    return false
  }
}

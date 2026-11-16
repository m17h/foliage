/**
 * Split off: the selected part of a splat becomes an object of its own, on
 * the same file: the original gets a delete of the selection, the new object
 * an edits file of its own that keeps only the selection (after the
 * original's earlier edits). One undo step for both objects.
 */
import { addEntity, findEntity } from '@shared/scene-ops'
import { normalizeSplat } from '@shared/splat/component'
import { serializeEdits, type EditShape } from '@shared/splat/edit-ops'
import type { Entity } from '@shared/scene'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { changeEdits, readEdits } from '../world/level'

async function freePath(base: string): Promise<string> {
  for (let i = 1; i < 500; i++) {
    const path = `${base}${i === 1 ? '' : `-${i}`}.edits.json`
    if ((await readProjectText(path)) === null) return path
  }
  throw new Error('No free file name for the new part.')
}

export async function splitSplat(id: string, shapes: EditShape[]): Promise<string | null> {
  const doc = sceneStore.getState().doc
  const e = doc ? findEntity(doc, id) : undefined
  const c = e ? normalizeSplat((e.components as { splat?: unknown }).splat) : null
  if (!e || !c) return null
  const { edits } = await readEdits(c)
  const part = structuredClone(edits)
  part.ops.push({ op: 'keep', shapes, label: 'This part' })
  const path = await freePath(c.file.replace(/\.[^./]+$/, '') + '-part')
  const r = await bridge.invoke('project:writeFile', path, serializeEdits(part))
  if (!r.ok) throw new Error(r.error)
  const newId = `${id}-part-${Math.random().toString(36).slice(2, 7)}`
  const piece: Entity = {
    ...e,
    id: newId,
    name: `${e.name} part`,
    components: { ...e.components, splat: { ...((e.components as { splat: object }).splat), edits: path } } as Entity['components'],
  }
  await changeEdits(id, 'Split off part of the splat', (ed) => {
    ed.ops.push({ op: 'delete', shapes, label: 'Split off' })
    return ed
  }, (d) => addEntity(d, piece))
  sceneStore.getState().select(newId)
  toast.success('Split off', { description: `“${piece.name}” is its own object now: move it, copy it or delete it.` })
  return newId
}

/**
 * Which settings the project's sliders drive, so a setting can say so where
 * it lives ("Driven by the slider 'Grass density'"). Keys are
 * `<kind>|<object id, file or layer>|<dotted field>`; the index is rebuilt
 * when the sliders or the open scene's membership (tags, behaviors, parts)
 * change, and read with a selector that returns a plain string.
 */
import { entityFieldSegments, isEveryScene, isSceneTarget, matchEntities, parseOn, sceneTerrainPath, splitField } from '@shared/sliders/address'
import type { SceneDoc } from '@shared/scene'
import type { SlidersDoc } from '@shared/sliders/format'
import { useSceneStore } from '@/store/scene'
import { useSlidersStore } from './store'

function envSegs(field: string): string[] {
  const segs = splitField(field)
  return segs.length === 1 && segs[0] === 'timeOfDay' ? ['sky', 'timeOfDay'] : segs
}

/** Keys of one address (`on` as in sliders.json plus a field). */
export function addressKeys(on: string, field: string, doc: SceneDoc | null): string[] {
  const parsed = parseOn(on)
  if (!parsed.ok) return []
  const p = parsed.on
  switch (p.type) {
    case 'environment':
      return [`environment||${envSegs(field).join('.')}`]
    case 'layer':
      return [`layer|${p.id}|${splitField(field).join('.')}`]
    case 'terrain': {
      const path = p.path ?? sceneTerrainPath(doc)
      return path ? [`terrain|${path}|${splitField(field).join('.')}`] : []
    }
    case 'material':
      return [`material|${p.path}|${splitField(field).join('.')}`]
    case 'code':
      // A value in the code: its anchor, whole (anchors have dots of their own).
      return [`code|${p.file}|${field}`]
    default: {
      const segs = entityFieldSegments(p, field).join('.')
      if (p.type === 'object') return [`entity|${p.id}|${segs}`]
      return doc ? matchEntities(doc, p).map((e) => `entity|${e.id}|${segs}`) : []
    }
  }
}

let memo: { sliders: SlidersDoc; doc: SceneDoc | null; path: string | null; index: Map<string, string[]> } | null = null

/** key -> ids of the sliders driving it. */
export function drivenIndex(sliders: SlidersDoc, doc: SceneDoc | null, path: string | null): Map<string, string[]> {
  if (memo && memo.sliders === sliders && memo.doc === doc && memo.path === path) return memo.index
  const index = new Map<string, string[]>()
  for (const s of sliders.sliders) {
    for (const t of s.targets) {
      const parsed = parseOn(t.on)
      if (!parsed.ok) continue
      // A target pinned to another scene drives nothing here; an every-scene one ("*") drives every scene.
      if (isSceneTarget(parsed.on) && t.scene && !isEveryScene(t) && t.scene !== path) continue
      for (const key of addressKeys(t.on, t.field, doc)) {
        const list = index.get(key) ?? []
        if (!list.includes(s.id)) list.push(s.id)
        index.set(key, list)
      }
    }
  }
  memo = { sliders, doc, path, index }
  return index
}

/** Sliders driving a setting (several objects: any of them), as ids joined by "\n" (a stable selector value). */
export function useDrivenBy(address: { on: readonly string[]; field: string } | null): string[] {
  const doc = useSceneStore((s) => s.doc)
  const path = useSceneStore((s) => s.path)
  const joined = useSlidersStore((s) => {
    if (!address || !s.doc.sliders.length) return ''
    const index = drivenIndex(s.doc, doc, path)
    const ids = new Set<string>()
    for (const on of address.on) {
      for (const key of addressKeys(on, address.field, doc)) {
        for (const [k, list] of index) if (k === key || k.startsWith(key + '.')) list.forEach((id) => ids.add(id))
      }
    }
    return [...ids].join('\n')
  })
  return joined ? joined.split('\n') : []
}

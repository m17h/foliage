/**
 * What people do with effects by hand: add one at the view centre (on the
 * ground under it), playing; copy a built-in into the project to make their
 * own ("Make my own from this…"); play everything in the view.
 */
import { stringifyPretty, type Vec3 } from '@shared/scene'
import { EFFECT_FILE_SUFFIX, EffectComponentSchema, isBuiltinEffect } from '@shared/effects/format'
import { builtinEffect, builtinEffectSource } from '@shared/effects/library'
import { bridge } from '@/lib/bridge'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { toast } from '@/components/ui'

export const EFFECTS_DIR = 'effects'

/** Adds an object playing `ref` at the view centre, selected, as one undo step. Returns its id. */
export function addEffect(ref: string, name?: string): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  const doc = isBuiltinEffect(ref) ? builtinEffect(ref.slice(8)) : null
  const at = getViewportHandle()?.groundAtViewCenter() ?? [0, 0, 0]
  const position: Vec3 = [round(at[0]), round(at[1]), round(at[2])]
  const component = EffectComponentSchema.parse({ effect: ref })
  return store.createFromPreset('empty', { name: name ?? doc?.name ?? 'Effect', position, components: { effect: component }, select: true })
}

const round = (v: number) => Math.round(v * 100) / 100

async function exists(path: string): Promise<boolean> {
  try {
    const response = await fetch(projectFileUrl(path), { cache: 'no-store' })
    return response.ok
  } catch {
    return false
  }
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'effect'
}

/** A free `effects/<name>.effect.json` path. */
export async function freeEffectPath(name: string): Promise<string> {
  const base = `${EFFECTS_DIR}/${slug(name)}`
  for (let i = 1; i < 1000; i++) {
    const path = `${base}${i === 1 ? '' : `-${i}`}${EFFECT_FILE_SUFFIX}`
    if (!(await exists(path))) return path
  }
  throw new Error('Too many effect files with this name.')
}

/**
 * Copies a built-in into the project and points the objects at the copy
 * (one undo step), so it can be edited by hand or by the AI.
 */
export async function makeOwnEffect(ids: readonly string[], ref: string): Promise<string | null> {
  if (!isBuiltinEffect(ref)) return null
  const id = ref.slice(8)
  const source = builtinEffectSource(id)
  if (!source) return null
  const name = `My ${String(source.name ?? id).toLowerCase()}`
  const path = await freeEffectPath(name)
  const result = await bridge.invoke('project:writeFile', path, stringifyPretty({ ...source, name }))
  if (!result.ok) {
    toast.error('Could not copy the effect', { description: result.error })
    return null
  }
  sceneStore.getState().commit('Use my own effect', (doc) => ({
    ...doc,
    entities: doc.entities.map((e) => (ids.includes(e.id) && e.components.effect ? { ...e, components: { ...e.components, effect: { ...e.components.effect, effect: path } } } : e)),
  }))
  toast.success('Your own copy is in the project', { description: `${path}: edit it, or ask the AI to change it.` })
  return path
}

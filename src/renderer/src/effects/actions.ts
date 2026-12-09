/**
 * What people do with effects by hand: add one at the view centre (on the
 * ground under it), playing; copy a built-in into the project to make their
 * own ("Make my own from this", which opens the copy in the workbench to
 * change it there); play everything in the view.
 */
import type { Vec3 } from '@shared/scene'
import { EffectComponentSchema, isBuiltinEffect } from '@shared/effects/format'
import { builtinEffect } from '@shared/effects/library'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { toast } from '@/components/ui'
import { flushEffectSaves, ownCopy } from './effect-files'
import { openEffectWorkbench } from './workbench/store'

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

/**
 * "Make my own from this": copies a built-in into the project and points the
 * objects at the copy (one undo step), then opens the copy in the effect
 * workbench, where every part of it can be changed (`open: false` only
 * copies: scripts). The same route as the first hand change of a built-in
 * (effect-files.ts `ownCopy`). Resolves when the copy is on disk.
 */
export async function makeOwnEffect(ids: readonly string[], ref: string, options: { open?: boolean } = {}): Promise<string | null> {
  if (!isBuiltinEffect(ref)) return null
  const path = ownCopy(ids, ref)
  if (!path) {
    toast.error('Could not copy the effect')
    return null
  }
  await flushEffectSaves(path)
  if (options.open !== false) openOwnCopy(path, ids)
  return path
}

/** Opens the project's new copy of an effect in the workbench, saying where it lives (it is changed there, by hand or by Claude). */
export function openOwnCopy(path: string, ids: readonly string[] = []): void {
  openEffectWorkbench(path, { ids })
  toast.success('Your own copy is in the project', { id: 'effect-own-copy', description: `${path}. Change it here, or ask Claude to.` })
}

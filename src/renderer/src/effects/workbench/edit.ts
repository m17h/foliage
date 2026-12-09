/**
 * How the workbench changes its effect: every change goes through the effect
 * files (effect-files.ts), so it is live in the editor and a running game,
 * one step in the world's undo, and the fields set by hand are marked for
 * Claude. A built-in becomes the project's own copy at the first change: used
 * on the objects the workbench was opened for (as the inspector does), or
 * kept in the project for the person to use where they want (the workbench
 * then offers it to the scene's objects that play the built-in).
 */
import { isBuiltinEffect, type EffectDoc } from '@shared/effects/format'
import { builtinEffect, builtinEffectSource } from '@shared/effects/library'
import type { EffectRaw, FieldOp } from '@shared/effects/edit'
import { changeEffect, copyBuiltin, effectFile, ownCopy, replaceEffect, useEffectFile } from '../effect-files'
import { useWorkbench, workbenchStore } from './store'

/** The file the workbench changes now (a built-in is copied first). Null when there is nothing to change. */
export function workbenchPath(): string | null {
  const target = workbenchStore.getState().target
  if (!target) return null
  if (!isBuiltinEffect(target.ref)) return target.ref
  const copy = target.ids.length ? ownCopy(target.ids, target.ref) : copyBuiltin(target.ref)
  if (copy) workbenchStore.getState().retarget(copy, target.ref)
  return copy
}

/** Replaces the effect's JSON as one undo step (parts added, removed, renamed, moved). */
export function changeWorkbenchEffect(label: string, change: (raw: EffectRaw) => EffectRaw | null): boolean {
  const path = workbenchPath()
  const raw = path ? effectFile(path)?.raw : null
  if (!path || !raw) return false
  const next = change(raw)
  return !!next && replaceEffect(path, label, next)
}

/** Changes fields as one undo step (bursts, chains): marked as set by hand. */
export function changeWorkbenchFields(label: string, ops: (raw: EffectRaw) => FieldOp[] | null): boolean {
  const path = workbenchPath()
  const raw = path ? effectFile(path)?.raw : null
  if (!path || !raw) return false
  const list = ops(raw)
  return !!list && list.length > 0 && changeEffect(path, label, list)
}

export interface WorkbenchEffect {
  ref: string
  builtin: boolean
  doc: EffectDoc | null
  raw: EffectRaw | null
  error: string | null
  loading: boolean
}

/** Built-ins' own JSON, one object each (read only: the workbench's takes compare it as it is). */
const builtinRaws = new Map<string, EffectRaw | null>()
function builtinRaw(id: string): EffectRaw | null {
  if (!builtinRaws.has(id)) builtinRaws.set(id, builtinEffectSource(id))
  return builtinRaws.get(id)!
}

/** The effect the workbench shows (a built-in's own definition until it is copied). */
export function useWorkbenchEffect(): WorkbenchEffect | null {
  const ref = useWorkbench((s) => s.target?.ref ?? null)
  const builtin = !!ref && isBuiltinEffect(ref)
  const file = useEffectFile(ref && !builtin ? ref : null)
  if (!ref) return null
  if (builtin) {
    const id = ref.slice(8)
    const doc = builtinEffect(id)
    return { ref, builtin, doc, raw: builtinRaw(id), error: doc ? null : `There is no built-in effect “${id}”.`, loading: false }
  }
  return { ref, builtin, doc: file?.doc ?? null, raw: file?.raw ?? null, error: file?.error ?? null, loading: file?.loading !== false }
}

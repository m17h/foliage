/**
 * Where the project's sounds are used: read from its files by the main process, with the sounds of
 * behaviors filled in from their parameters (defaults included). Read again after files change, but
 * only while something shows it.
 */
import { create } from 'zustand'
import { resolveParams, type BehaviorInfo } from '@shared/behavior'
import { effectSound, namedSound, type SoundUse, type SoundUses, type UnclearSound } from '@shared/sound/usage'
import { BUILTIN_BEHAVIOR_USES, namesEffect } from '@runtime/warm'
import { bridge } from '@/lib/bridge'
import { humanizeBehaviorName, humanizeParamKey } from '@/panels/inspector/behavior-model'
import { playStore } from '@/store/play'

interface UsesState {
  /** By what the game asks for; null: not read yet. */
  uses: Record<string, SoundUse[]> | null
  unclear: UnclearSound[]
}
export const useSoundUses = create<UsesState>(() => ({ uses: null, unclear: [] }))

let raw: SoundUses | null = null
let watchers = 0
let stale = true
let timer: ReturnType<typeof setTimeout> | undefined
let reading = 0

/** The sounds a behavior on an object plays: its sound parameters, its effects' sounds, and those it always plays. */
export function behaviorSounds(name: string, params: Record<string, unknown>, info: BehaviorInfo | undefined): { ref: string; label: string }[] {
  const out: { ref: string; label: string }[] = []
  const add = (ref: string | null, label: string): void => {
    if (ref && !out.some((o) => o.ref === ref && o.label === label)) out.push({ ref, label })
  }
  const own = BUILTIN_BEHAVIOR_USES[name]
  for (const s of own?.sounds ?? []) add(namedSound(s), humanizeBehaviorName(name))
  for (const e of own?.effects ?? []) add(effectSound(e), humanizeBehaviorName(name))
  const values: Record<string, unknown> = info ? resolveParams(info, params) : params
  const take = (type: string | undefined, value: unknown, label: string): void => {
    if (type === 'sound') add(namedSound(value), label)
    else if (type === undefined || type === 'string' || type === 'effect') {
      if (namesEffect(value)) add(effectSound(value), label)
      else if (type === undefined || (typeof value === 'string' && /[./]/.test(value))) add(namedSound(value), label)
    }
  }
  for (const [key, value] of Object.entries(values)) {
    const spec = info?.params[key]
    const label = spec?.label ?? humanizeParamKey(key)
    if (Array.isArray(value)) {
      const list = spec?.type === 'list' ? spec : null
      for (const row of value) {
        if (row && typeof row === 'object') for (const [field, cell] of Object.entries(row)) take(list?.fields?.[field]?.type, cell, label)
        else take(list?.item?.type, row, label)
      }
    } else take(spec?.type, value, label)
  }
  return out
}

function combine(): void {
  if (!raw) return
  const uses: Record<string, SoundUse[]> = {}
  const add = (use: SoundUse): void => void (uses[use.ref] ??= []).push(use)
  for (const use of raw.uses) add(use)
  const { behaviors } = playStore.getState()
  for (const b of raw.behaviors) {
    const info = behaviors.find((x) => x.name === b.behavior)
    for (const { ref, label } of behaviorSounds(b.behavior, b.params, info)) add({ ref, kind: 'behavior', where: `${b.object}: ${label}`, file: b.file, entity: b.entity })
  }
  useSoundUses.setState({ uses, unclear: raw.unclear })
}

async function read(): Promise<void> {
  const mine = ++reading
  stale = false
  const found = await bridge.invoke('project:soundUses').catch(() => null)
  if (mine !== reading || !found) return
  raw = found
  combine()
}

/** A project file changed: read again soon, if anyone looks. */
export function usesMayHaveChanged(): void {
  stale = true
  if (!watchers) return
  clearTimeout(timer)
  timer = setTimeout(() => void read(), 400)
}

/** Keeps the list fresh while something shows it. Returns what stops that. */
export function watchSoundUses(): () => void {
  watchers++
  if (stale) void read()
  const off = playStore.subscribe((state, before) => {
    if (state.behaviors !== before.behaviors) combine()
  })
  return () => {
    watchers--
    off()
  }
}

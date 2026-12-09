/**
 * The particle budget of a scene: how many particles its placed effects
 * (objects with an `effect` component) can reach together, against the
 * project's budget (the effect style). Each effect is played once off
 * screen to find its peak (effect-check.ts `measureEffect`), remembered
 * until its file changes; the scene's total is the sum of its objects'
 * peaks times their amount (a safe upper bound: peaks rarely meet).
 *
 * Effects started by game code are not counted: they come and go.
 */
import { useEffect, useState } from 'react'
import { EffectComponentSchema, isBuiltinEffect, validateEffect, type EffectDoc } from '@shared/effects/format'
import { builtinEffect } from '@shared/effects/library'
import type { SceneDoc } from '@shared/scene'
import { readProjectText } from '@/lib/project-files'
import { useSceneStore } from '@/store/scene'
import { measureEffect } from './effect-check'
import { useEffectFiles } from './effect-files'
import { useProjectEffectStyle } from './effect-style'

/** Peaks by effect: the text they were measured from (project files) and the peak. */
const peaks = new Map<string, { key: string; peak: number }>()

/** An effect's peak (particles alive at once at amount 1), or null when it cannot be read. */
export async function effectPeak(ref: string, doc?: EffectDoc | null): Promise<number | null> {
  if (isBuiltinEffect(ref)) {
    const cached = peaks.get(ref)
    if (cached) return cached.peak
    const builtin = builtinEffect(ref.slice(8))
    if (!builtin) return null
    const peak = measureEffect(builtin).peak
    peaks.set(ref, { key: ref, peak })
    return peak
  }
  let parsed = doc ?? null
  let key = ''
  if (!parsed) {
    const text = await readProjectText(ref)
    if (text === null) return null
    key = text
    const cached = peaks.get(ref)
    if (cached && cached.key === key) return cached.peak
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return null
    }
    const checked = validateEffect(raw)
    if (!checked.ok) return null
    parsed = checked.doc
  } else key = JSON.stringify(parsed)
  const cached = peaks.get(ref)
  if (cached && cached.key === key) return cached.peak
  const peak = measureEffect(parsed).peak
  peaks.set(ref, { key, peak })
  return peak
}

export interface ScenePlacedEffect {
  id: string
  ref: string
  amount: number
}

/** The scene's placed effects (enabled objects with an effect component that plays). */
export function placedEffects(doc: Pick<SceneDoc, 'entities'> | null | undefined): ScenePlacedEffect[] {
  if (!doc) return []
  const out: ScenePlacedEffect[] = []
  for (const e of doc.entities) {
    if (!e.components.effect || (e as { enabled?: boolean }).enabled === false) continue
    const parsed = EffectComponentSchema.safeParse(e.components.effect)
    if (!parsed.success || parsed.data.amount <= 0) continue
    out.push({ id: e.id, ref: parsed.data.effect, amount: parsed.data.amount })
  }
  return out
}

/** Particles the scene's placed effects can reach together. */
export async function sceneParticles(doc: Pick<SceneDoc, 'entities'> | null | undefined, docs: (ref: string) => EffectDoc | null = () => null): Promise<number> {
  let total = 0
  for (const placed of placedEffects(doc)) {
    const peak = await effectPeak(placed.ref, docs(placed.ref))
    if (peak) total += peak * placed.amount
  }
  return Math.round(total)
}

export interface SceneBudget {
  /** Particles the placed effects can reach together. */
  total: number
  budget: number
  over: boolean
}

/** The open scene's particles against the project's budget (null while it is measured). Updates as the scene and its effect files change. */
export function useSceneParticleBudget(): SceneBudget | null {
  const doc = useSceneStore((s) => s.doc)
  const files = useEffectFiles((s) => s.files)
  const budget = useProjectEffectStyle().style.budget
  const [total, setTotal] = useState<number | null>(null)
  // Only what counts: which effects play where, and how many.
  const key = JSON.stringify(placedEffects(doc).map((p) => [p.ref, p.amount]))
  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      void sceneParticles(doc, (ref) => files[ref]?.doc ?? null).then((n) => {
        if (alive) setTotal(n)
      })
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, files])
  return total === null ? null : { total, budget, over: total > budget }
}

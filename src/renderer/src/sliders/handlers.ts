/**
 * Engine RPC handlers for sliders (the agent's `sliders` tool): make,
 * replace, move and remove the project's sliders in the live editor, as one
 * undo step, and report what every target drives now (or why it matches
 * nothing, so the agent can fix the address).
 */
import { slidersRpcSchemas, type SliderInput, type SliderReport, type SlidersRpcMethods } from '@shared/sliders/rpc'
import { coerceSliderValue, normalizeHex, SLIDERS_FILE, type Slider, type SliderValue, type SlidersDoc } from '@shared/sliders/format'
import { describeResolution, resolveTarget, type SliderContext } from '@shared/sliders/apply'
import { baseOf } from '@shared/sliders/address'
import { invertTargetValue } from '@shared/sliders/mapping'
import { getTerrain } from '@/terrain/store'
import { findBehavior, playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { qualityLimitNote } from './describe'
import { knownMaterial, commitSliders, fillScenes, prepareTargets, revealSliders, slidersStore } from './store'
import { readProjectText } from '@/lib/project-files'
import { parseMaterialFile, type MaterialFields } from '@shared/material'

export const slidersSchemas = slidersRpcSchemas

/** The context for reports (materials read fresh). */
async function reportContext(doc: SlidersDoc): Promise<SliderContext> {
  const materials = new Map<string, MaterialFields | null>()
  for (const s of doc.sliders) {
    for (const t of s.targets) {
      if (!t.on.startsWith('material:')) continue
      const path = t.on.slice('material:'.length).trim()
      if (materials.has(path)) continue
      // What the sliders just wrote (the file write may still be on its way).
      const known = knownMaterial(path)
      if (known !== undefined) {
        materials.set(path, known)
        continue
      }
      const text = await readProjectText(path)
      const parsed = text ? parseMaterialFile(text) : null
      materials.set(path, parsed?.ok ? parsed.fields : null)
    }
  }
  const scene = sceneStore.getState()
  const play = playStore.getState()
  return {
    scenePath: scene.path,
    doc: scene.doc,
    terrain: (path) => getTerrain(path)?.doc ?? null,
    material: (path) => materials.get(path) ?? null,
    paramSpec: (behavior, param) => {
      if (!play.behaviorsLoaded) return undefined
      const info = findBehavior(play.behaviors, behavior)
      return info ? (info.params[param] ?? null) : undefined
    },
  }
}

function kindDefault(s: Pick<Slider, 'kind' | 'min' | 'max' | 'options'>): SliderValue {
  switch (s.kind) {
    case 'switch':
      return false
    case 'color':
      return '#ffffff'
    case 'choice':
      return s.options?.[0] ?? ''
    default:
      return s.min ?? 0
  }
}

function sameTarget(a: Slider['targets'][number], b: Slider['targets'][number]): boolean {
  return a.on === b.on && a.field === b.field && (a.scene ?? null) === (b.scene ?? null)
}

function describeSlider(s: Slider): string {
  const range = s.kind === 'number' ? ` ${s.min ?? 0}–${s.max ?? 1}${s.unit ? ' ' + s.unit : ''}` : s.kind === 'choice' ? ` (${s.options?.join(' | ')})` : ''
  return `${s.id} "${s.label}"${s.group ? ` [${s.group}]` : ''} ${s.kind}${range} = ${JSON.stringify(s.value)}`
}

async function report(doc: SlidersDoc, notes: string[]): Promise<SlidersRpcMethods['sliders.edit']['result']> {
  const ctx = await reportContext(doc)
  const sliders: SliderReport[] = []
  const lines: string[] = []
  for (const s of doc.sliders) {
    const targets = s.targets.map((t, i) => describeResolution(resolveTarget(t, i, ctx), t))
    sliders.push({ id: s.id, label: s.label, group: s.group ?? null, kind: s.kind, value: s.value, targets })
    const limit = qualityLimitNote(s, ctx)
    lines.push(describeSlider(s) + (limit ? ` (${limit}; the scene's Quality decides)` : ''), ...(targets.length ? targets.map((t) => `  - ${t}`) : ['  - no targets: game code reads it with game.sliders.get("' + s.id + '")']))
  }
  const state = slidersStore.getState()
  const head = state.error ? `${SLIDERS_FILE} is not valid (${state.error}); making sliders replaces it.` : `${doc.sliders.length} slider${doc.sliders.length === 1 ? '' : 's'} in ${SLIDERS_FILE}.`
  return { summary: [...notes, head, ...lines].join('\n'), sliders }
}

export const slidersHandlers = {
  async 'sliders.edit'(params: SlidersRpcMethods['sliders.edit']['params']): Promise<SlidersRpcMethods['sliders.edit']['result']> {
    const state = slidersStore.getState()
    if (!state.connected) throw new Error('No project is open.')
    if (state.loading) throw new Error('The sliders are still loading; try again in a moment.')
    const nothing = !params.make?.length && !params.values && !params.remove?.length
    if (nothing) return report(state.doc, [])

    const notes: string[] = []
    let sliders = state.doc.sliders.slice()
    const quiet: string[] = []
    const made: string[] = []
    const created: string[] = []

    // Remove first (a make with the same id then adds it back).
    const removed: string[] = []
    for (const id of params.remove ?? []) {
      if (!sliders.some((s) => s.id === id)) throw new Error(`There is no slider "${id}". Sliders: ${sliders.map((s) => s.id).join(', ') || 'none'}.`)
      sliders = sliders.filter((s) => s.id !== id)
      removed.push(id)
    }

    for (const input of params.make ?? []) {
      const existing = sliders.find((s) => s.id === input.id)
      const targets = input.targets.map((t) => {
        const kept = existing?.targets.find((e) => sameTarget(e, t))
        return kept && t.base === undefined && kept.base !== undefined ? { ...t, base: kept.base } : t
      })
      const draft: Slider = { ...(input as SliderInput), targets, value: input.value ?? existing?.value ?? kindDefault(input) } as Slider
      await prepareTargets(draft)
      let value: SliderValue | null = input.value !== undefined ? coerceSliderValue(draft, input.value) : existing ? existing.value : null
      if (input.value !== undefined && value === null) throw new Error(`Slider "${input.id}": ${JSON.stringify(input.value)} is not a value for a ${draft.kind} slider${draft.kind === 'number' ? ` from ${draft.min ?? 0} to ${draft.max ?? 1}` : ''}.`)
      if (value === null) {
        // Start where the targets are, when the first one can say.
        const ctx = await reportContext({ ...state.doc, sliders: [draft] })
        const first = draft.targets[0]
        const r = first ? resolveTarget(first, 0, ctx) : null
        const match = r?.matches[0]
        if (first && r?.on && match) {
          const stored = baseOf(first, r.on, match.key)
          const at = invertTargetValue(draft, first, stored.has && stored.value !== null ? stored.value : match.value, match.value)
          value = at === null ? null : coerceSliderValue(draft, at)
        }
        if (value === null) {
          value = coerceSliderValue(draft, draft.default ?? kindDefault(draft)) ?? kindDefault(draft)
          // Nothing moves until it is moved: its position does not say what the targets are now.
          quiet.push(draft.id)
        }
      }
      if (draft.kind === 'color' && typeof value === 'string') value = normalizeHex(value)
      const slider: Slider = { ...draft, value, default: input.default ?? existing?.default ?? value }
      if (existing) sliders = sliders.map((s) => (s.id === slider.id ? slider : s))
      else {
        sliders.push(slider)
        created.push(slider.id)
      }
      made.push(slider.id)
    }

    for (const [id, raw] of Object.entries(params.values ?? {})) {
      const slider = sliders.find((s) => s.id === id)
      if (!slider) throw new Error(`There is no slider "${id}". Sliders: ${sliders.map((s) => s.id).join(', ') || 'none'}.`)
      await prepareTargets(slider)
      const value = coerceSliderValue(slider, raw)
      if (value === null) throw new Error(`Slider "${id}": ${JSON.stringify(raw)} is not a value for this ${slider.kind} slider${slider.kind === 'number' ? ` (${slider.min ?? 0} to ${slider.max ?? 1})` : slider.kind === 'choice' ? ` (${slider.options?.join(', ')})` : ''}.`)
      if (typeof raw === 'number' && value !== raw) notes.push(`${id}: ${raw} became ${value} (range and step).`)
      sliders = sliders.map((s) => (s.id === id ? { ...s, value } : s))
      const wasQuiet = quiet.indexOf(id)
      if (wasQuiet >= 0) quiet.splice(wasQuiet, 1)
      made.push(id)
    }

    // Addresses that point at nothing are refused (nothing changes); "matches nothing yet" is allowed.
    const next: SlidersDoc = fillScenes({ ...state.doc, sliders })
    const ctx = await reportContext(next)
    const errors: string[] = []
    for (const s of next.sliders) {
      if (!params.make?.some((m) => m.id === s.id)) continue
      s.targets.forEach((t, i) => {
        const r = resolveTarget(t, i, ctx)
        if (r.error && !r.soft) errors.push(`${s.id}, target ${i + 1} (${t.on} ${t.field}): ${r.error}`)
        else if (r.error) notes.push(`${s.id}, target ${i + 1}: matches nothing yet (${r.error})`)
      })
    }
    if (errors.length) throw new Error(`Nothing was changed.\n${errors.join('\n')}`)

    const onlyMoved = !params.make?.length && !removed.length
    const label = onlyMoved
      ? made.length === 1
        ? `Move ${next.sliders.find((s) => s.id === made[0])?.label ?? made[0]}`
        : 'Move sliders'
      : created.length === 1 && made.length === 1
        ? `Make slider ${next.sliders.find((s) => s.id === created[0])!.label}`
        : removed.length && !made.length
          ? `Remove ${removed.length === 1 ? 'slider' : `${removed.length} sliders`}`
          : made.length === 1
            ? `Change slider ${next.sliders.find((s) => s.id === made[0])?.label ?? made[0]}`
            : 'Change sliders'
    const stored = commitSliders(label, next, { putBack: params.putBack ? removed : [], putBackOnUndo: created, quiet })
    if (!stored) throw new Error('The sliders could not be changed right now.')
    if (made.length) revealSliders([...new Set(made)])
    if (quiet.length) notes.push(`${quiet.join(', ')}: started at ${quiet.map((id) => JSON.stringify(stored.sliders.find((s) => s.id === id)?.value)).join(', ')} without moving anything (the targets' state does not map to a position); it drives them once moved.`)
    if (removed.length) notes.push(`Removed ${removed.join(', ')}${params.putBack ? '; what they drove went back to how it was.' : '; what they drove stays as it looks.'}`)
    const problems = Object.entries(slidersStore.getState().problems).filter(([id, list]) => made.includes(id) && list.length)
    for (const [id, list] of problems) notes.push(`${id}: ${list.join('; ')}`)
    return report(stored, notes)
  },
}

/**
 * Engine RPC handlers for the Tuning panel (the agent's `sliders` tool): make,
 * replace, move and remove the project's sliders, switches, choices, colors
 * and buttons in the live editor, as one undo step, and report what every
 * target drives now (or why it matches nothing, so the agent can fix the
 * address). Also the project's screen filters (compiled before they are
 * written: errors come back with line numbers) and pressing buttons in the
 * running game.
 */
import { slidersRpcSchemas, type FilterInput, type SliderInput, type SliderReport, type SlidersRpcMethods } from '@shared/sliders/rpc'
import { coerceSliderValue, normalizeHex, SLIDERS_FILE, type Slider, type SliderTarget, type SliderValue, type SlidersDoc } from '@shared/sliders/format'
import { describeResolution, resolveTarget, type SliderContext, type TargetResolution } from '@shared/sliders/apply'
import { baseOf, entityFieldSegments, isEveryScene, isSceneTarget, matchEntities, parseOn } from '@shared/sliders/address'
import { invertTargetValue } from '@shared/sliders/mapping'
import { FILTER_ID_PATTERN, filterPath, validateFilter } from '@shared/filters/format'
import { getTerrain } from '@/terrain/store'
import { findBehavior, playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { qualityLimitNote } from './describe'
import { knownMaterial, commitSliders, fillScenes, prepareTargets, revealSliders, slidersStore } from './store'
import { readProjectText } from '@/lib/project-files'
import { parseMaterialFile, type MaterialFields } from '@shared/material'
import { compileErrorOf, deleteFilter, filterDoc, filterIds, filtersStore, saveFilter } from '@/filters/store'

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
    behaviorParams: (behavior) => (play.behaviorsLoaded ? findBehavior(play.behaviors, behavior)?.params : undefined),
    filter: (id) => filterDoc(id),
    filterIds,
  }
}

function kindDefault(s: Pick<Slider, 'kind' | 'min' | 'max' | 'options'>): SliderValue {
  switch (s.kind) {
    case 'switch':
    case 'button':
      return false
    case 'color':
      return '#ffffff'
    case 'choice':
      return s.options?.[0] ?? ''
    default:
      return s.min ?? 0
  }
}

/** The same setting (a target given without a scene matches the one kept, whatever its scene). */
function sameTarget(kept: SliderTarget, input: SliderTarget): boolean {
  return kept.on === input.on && kept.field === input.field && (input.scene === undefined || (kept.scene ?? null) === input.scene)
}

function describeSlider(s: Slider): string {
  const range = s.kind === 'number' ? ` ${s.min ?? 0}–${s.max ?? 1}${s.unit ? ' ' + s.unit : ''}` : s.kind === 'choice' ? ` (${s.options?.join(' | ')})` : ''
  const value = s.kind === 'button' ? '' : ` = ${JSON.stringify(s.value)}`
  const toggle = s.toggle ? ` (switch ${s.toggle.on ? 'on' : `off: targets get ${s.toggle.offValue ?? s.min ?? 0}`})` : ''
  return `${s.id} "${s.label}"${s.group ? ` [${s.group}]` : ''} ${s.kind}${range}${value}${toggle}${s.inPlay ? ' ★ shown while playing' : ''}`
}

/** Targets that set where an object is while something else moves it in Play (physics, a movement behavior): the slider will be fought. */
function transformWarnings(s: Slider, resolutions: TargetResolution[]): string[] {
  const doc = sceneStore.getState().doc
  if (!doc) return []
  const out: string[] = []
  s.targets.forEach((t, i) => {
    const r = resolutions[i]
    if (!r?.on || r.error || !isSceneTarget(r.on) || r.kind !== 'entity') return
    const segs = entityFieldSegments(r.on, t.field)
    if (segs[0] !== 'transform' || segs[1] === 'scale') return
    for (const e of matchEntities(doc, r.on).slice(0, 4)) {
      const body = (e.components as { body?: { kind?: string } }).body
      const behaviors = Object.keys((e.components.behaviors as Record<string, unknown> | undefined) ?? {})
      if (body && body.kind !== 'static') out.push(`${s.id}: ${e.name || e.id} has a ${body.kind ?? 'dynamic'} body; in Play its physics moves it, so a slider on its ${segs.slice(1).join('.')} is fought. Drive its behavior's parameters (speed, jump height) instead.`)
      else if (behaviors.length) out.push(`${s.id}: ${e.name || e.id} is moved by ${behaviors.join(', ')} in Play; a slider on its ${segs.slice(1).join('.')} may be fought. Prefer the behavior's parameters.`)
    }
  })
  return out
}

function filterLines(): string[] {
  const filters = filtersStore.getState().filters
  if (!filters.length) return []
  return [
    `Screen filters (${filters.length}, drawn in this order):`,
    ...filters.map((f) => {
      if (!f.doc) return `  - ${f.id}: NOT VALID (${f.error}); fix ${f.path}`
      const uniforms = Object.entries(f.doc.uniforms).map(([n, u]) => `${n}=${JSON.stringify(u.value)}`).join(', ')
      return `  - ${f.id} "${f.doc.label ?? f.id}" ${f.doc.enabled ? 'on' : 'off'}, order ${f.doc.order}${uniforms ? `, ${uniforms}` : ''}${f.compileError ? `: DOES NOT COMPILE (skipped):\n${f.compileError.split('\n').slice(1).map((l) => `      ${l}`).join('\n')}` : ''}`
    }),
  ]
}

async function report(doc: SlidersDoc, notes: string[], made: readonly string[] = []): Promise<SlidersRpcMethods['sliders.edit']['result']> {
  const ctx = await reportContext(doc)
  const state = slidersStore.getState()
  const sliders: SliderReport[] = []
  const lines: string[] = []
  const warnings: string[] = []
  for (const s of doc.sliders) {
    const resolutions = s.targets.map((t, i) => resolveTarget(t, i, ctx))
    const targets = resolutions.map((r, i) => describeResolution(r, s.targets[i]!))
    sliders.push({ id: s.id, label: s.label, group: s.group ?? null, kind: s.kind, value: s.value, targets })
    const limit = qualityLimitNote(s, ctx)
    const game = state.gameValues[s.id]
    lines.push(
      describeSlider(s) + (limit ? ` (${limit}; the scene's Quality decides)` : '') + (game !== undefined ? ` (game code set it to ${JSON.stringify(game)} this run)` : ''),
      ...(s.kind === 'button'
        ? [`  - a button: game code runs game.sliders.onPress("${s.id}", () => ...); press it with press`]
        : targets.length ? targets.map((t) => `  - ${t}`) : ['  - no targets: game code reads it with game.sliders.get("' + s.id + '")']),
      ...(state.fights[s.id] ?? []).map((f) => `  - IN PLAY: ${f}`),
    )
    if (made.includes(s.id)) warnings.push(...transformWarnings(s, resolutions))
  }
  const head = state.error ? `${SLIDERS_FILE} is not valid (${state.error}); making sliders replaces it.` : `${doc.sliders.length} control${doc.sliders.length === 1 ? '' : 's'} in the Tuning panel (${SLIDERS_FILE}).`
  return { summary: [...notes, ...warnings, head, ...lines, ...filterLines()].join('\n'), sliders }
}

/** Writes the agent's screen filters, compiled first: one that does not compile is not written (nothing changes). */
async function writeFilters(inputs: readonly FilterInput[], removals: readonly string[], notes: string[]): Promise<string[]> {
  const written: string[] = []
  const prepared: { id: string; doc: NonNullable<ReturnType<typeof filterDoc>> }[] = []
  const errors: string[] = []
  for (const input of inputs) {
    const { id, ...rest } = input
    if (!FILTER_ID_PATTERN.test(id)) {
      errors.push(`Filter id "${id}": lowercase letters, digits and dashes, starting with a letter.`)
      continue
    }
    const checked = validateFilter({ format: 'foliage.filter', version: 1, ...rest })
    if (!checked.ok) {
      errors.push(`Filter "${id}": ${checked.error}`)
      continue
    }
    const compile = compileErrorOf(id, checked.doc)
    if (compile) {
      errors.push(compile)
      continue
    }
    prepared.push({ id, doc: checked.doc })
  }
  if (errors.length) throw new Error(`Nothing was changed.\n${errors.join('\n')}`)
  for (const id of removals) {
    if (!filterDoc(id) && !filtersStore.getState().filters.some((f) => f.id === id)) throw new Error(`There is no screen filter "${id}". Filters: ${filterIds().join(', ') || 'none'}.`)
  }
  for (const id of removals) {
    const result = await deleteFilter(id)
    if (!result.ok) throw new Error(`Could not remove ${filterPath(id)}: ${result.error}`)
    notes.push(`Removed the screen filter ${id} (to the system trash).`)
  }
  for (const { id, doc } of prepared) {
    const result = await saveFilter(id, doc)
    if (!result.ok) throw new Error(`Could not write ${filterPath(id)}: ${result.error}`)
    written.push(id)
  }
  if (written.length) notes.push(`Wrote ${written.map(filterPath).join(', ')}: compiled, drawn over the picture in the editor and in Play. A slider drives it with a target {"on": "filter:<id>", "field": "<uniform>"} (or "enabled").`)
  return written
}

/** A behavior parameter whose 0 means "Automatic" (a TopDown walk speed): a slider made from 0 starts at a real value instead. */
function automaticZero(target: SliderTarget, ctx: SliderContext, value: number): string | null {
  if (value !== 0) return null
  const parsed = parseOn(target.on)
  if (!parsed.ok) return null
  const segs = entityFieldSegments(parsed.on, target.field)
  if (segs[0] !== 'behaviors' || segs.length !== 3) return null
  const spec = ctx.paramSpec?.(segs[1]!, segs[2]!)
  return spec && spec.type === 'number' && spec.zero ? spec.zero : null
}

export const slidersHandlers = {
  async 'sliders.edit'(params: SlidersRpcMethods['sliders.edit']['params']): Promise<SlidersRpcMethods['sliders.edit']['result']> {
    const state = slidersStore.getState()
    if (!state.connected) throw new Error('No project is open.')
    if (state.loading) throw new Error('The sliders are still loading; try again in a moment.')
    const notes: string[] = []

    // Screen filters first: sliders made in the same call can drive them.
    if (params.filters?.length || params.removeFilters?.length) await writeFilters(params.filters ?? [], params.removeFilters ?? [], notes)

    if (params.press?.length) {
      const { pressSliderButton } = await import('@/play/controller')
      for (const id of params.press) {
        const slider = slidersStore.getState().doc.sliders.find((s) => s.id === id)
        if (!slider) throw new Error(`There is no control "${id}". Controls: ${slidersStore.getState().doc.sliders.map((s) => s.id).join(', ') || 'none'}.`)
        if (slider.kind !== 'button') throw new Error(`"${id}" is a ${slider.kind}, not a button; move it with values.`)
        if (!pressSliderButton(id)) throw new Error('Buttons work in the running game: start it with play_game, then press.')
        notes.push(`Pressed ${id} in the running game (its game.sliders.onPress handlers ran; a picture shows what they did).`)
      }
    }

    const nothing = !params.make?.length && !params.values && !params.remove?.length
    if (nothing) return report(slidersStore.getState().doc, notes)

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
      // A target kept from the slider being replaced keeps its scene and the bases it recorded.
      const targets = input.targets.map((t) => {
        const kept = existing?.targets.find((e) => sameTarget(e, t))
        if (!kept) return t
        return { ...t, ...(t.scene === undefined && kept.scene !== undefined ? { scene: kept.scene } : {}), ...(t.base === undefined && kept.base !== undefined ? { base: kept.base } : {}), ...(t.origin === undefined && kept.origin !== undefined ? { origin: kept.origin } : {}) }
      })
      const draft: Slider = { ...(input as SliderInput), targets, value: input.value ?? existing?.value ?? kindDefault(input) } as Slider
      await prepareTargets(draft)
      let value: SliderValue | null = input.value !== undefined ? coerceSliderValue(draft, input.value) : existing ? existing.value : null
      if (input.value !== undefined && value === null) throw new Error(`Slider "${input.id}": ${JSON.stringify(input.value)} is not a value for a ${draft.kind} slider${draft.kind === 'number' ? ` from ${draft.min ?? 0} to ${draft.max ?? 1}` : ''}.`)
      if (draft.kind === 'button') value = false
      if (value === null) {
        // Start where the targets are, when the first one can say.
        const ctx = await reportContext({ ...state.doc, sliders: [draft] })
        const first = draft.targets[0]
        const r = first ? resolveTarget(first, 0, ctx) : null
        const match = r?.matches[0]
        if (first && r?.on && match) {
          const stored = baseOf(first, r.on, match.baseKey)
          const at = invertTargetValue(draft, first, stored.has && stored.value !== null ? stored.value : match.value, match.value)
          value = at === null ? null : coerceSliderValue(draft, at)
          // A switch, color or choice that sets a setting starts at what the setting is now.
          if (value === null && draft.kind !== 'number' && first.map === 'set' && !first.to) value = coerceSliderValue(draft, match.value)
          // 0 meaning "Automatic" is no position on a speed slider: start at a real value in the middle of the range.
          const zero = typeof value === 'number' ? automaticZero(first, ctx, match.value as number) : null
          if (zero && draft.kind === 'number') {
            const lo = draft.min ?? 0
            const hi = draft.max ?? 1
            value = coerceSliderValue(draft, lo + (hi - lo) / 2)
            notes.push(`${draft.id}: ${first.field} was 0 (${zero}); the slider starts at ${JSON.stringify(value)}, a real value, which it now sets. Give "value" to start elsewhere.`)
          }
        }
        if (value === null) {
          value = coerceSliderValue(draft, draft.default ?? kindDefault(draft)) ?? kindDefault(draft)
          // Nothing moves until it is moved: its position does not say what the targets are now.
          quiet.push(draft.id)
        }
      }
      if (draft.kind === 'color' && typeof value === 'string') value = normalizeHex(value)
      const slider: Slider = { ...draft, value, ...(draft.kind === 'button' ? {} : { default: input.default ?? existing?.default ?? value }) }
      if (draft.kind === 'button') delete slider.default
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
      if (slider.kind === 'button') throw new Error(`"${id}" is a button: press it with press (in the running game).`)
      await prepareTargets(slider)
      // A number slider with a switch: true/false turns it on or off; a number moves it (and turns it on).
      if (slider.toggle && typeof raw === 'boolean') {
        sliders = sliders.map((s) => (s.id === id ? { ...s, toggle: { ...slider.toggle!, on: raw } } : s))
        made.push(id)
        continue
      }
      const value = coerceSliderValue(slider, raw)
      if (value === null) throw new Error(`Slider "${id}": ${JSON.stringify(raw)} is not a value for this ${slider.kind} slider${slider.kind === 'number' ? ` (${slider.min ?? 0} to ${slider.max ?? 1})` : slider.kind === 'choice' ? ` (${slider.options?.join(', ')})` : ''}.`)
      if (typeof raw === 'number' && value !== raw) notes.push(`${id}: ${raw} became ${value} (range and step).`)
      sliders = sliders.map((s) => (s.id === id ? { ...s, value, ...(s.toggle && !s.toggle.on ? { toggle: { ...s.toggle, on: true } } : {}) } : s))
      const wasQuiet = quiet.indexOf(id)
      if (wasQuiet >= 0) quiet.splice(wasQuiet, 1)
      made.push(id)
    }

    // Addresses that point at nothing are refused (nothing changes); "matches nothing yet" is allowed.
    // Game-wide targets of sliders made here apply in every scene (a target with "scene" stays where it says).
    const next: SlidersDoc = fillScenes({ ...state.doc, sliders }, (params.make ?? []).map((m) => m.id))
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
    const wide = stored.sliders.filter((s) => created.includes(s.id) && s.targets.some((t) => isEveryScene(t))).map((s) => s.id)
    if (wide.length) notes.push(`${wide.join(', ')}: game-wide targets apply in every scene (other scene files were updated).`)
    if (params.make?.length) notes.push('Check each new control works: move it to both ends with values, look (capture_viewport, or play_game capture while playing) for a visible change, then move it back.')
    return report(stored, notes, made)
  },
}

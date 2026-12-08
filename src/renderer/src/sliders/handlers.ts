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
import { BEHAVIOR_NOT_KNOWN_YET, describeResolution, resolveTarget, unmixedTarget, type SliderContext, type TargetResolution } from '@shared/sliders/apply'
import { baseOf, entityFieldSegments, isEveryScene, isSceneTarget, matchEntities, parseOn } from '@shared/sliders/address'
import { invertTargetValue } from '@shared/sliders/mapping'
import { sliderPlace } from '@shared/sliders/views'
import { FILTER_ID_PATTERN, filterPath, validateFilter, type FilterDoc } from '@shared/filters/format'
import { getTerrain } from '@/terrain/store'
import { findBehavior, playStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { qualityLimitNote } from './describe'
import { knownMaterial, commitSliders, fillScenes, followControls, prepareTargets, projectScenes, revealSliders, slidersStore } from './store'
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
    case 'text':
      return ''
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
  const mixed = s.targets.some((t) => t.from) ? ' (MIXED: hand edits made what it sets differ, so each moves from its own value; a value given with values sets them all)' : ''
  return `${s.id} "${s.label}"${s.group ? ` [${s.group}]` : ''} ${s.kind}${range}${value}${toggle}${mixed}${s.inPlay ? ' ★ shown while playing' : ''}`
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

/**
 * The answer: notes, then the controls (only those this call changed, when it changed some: the
 * whole list again after every move is noise), then the screen filters when asked for or changed.
 */
async function report(doc: SlidersDoc, notes: string[], made: readonly string[] = [], options: { only?: readonly string[]; filters?: boolean } = {}): Promise<SlidersRpcMethods['sliders.edit']['result']> {
  const ctx = await reportContext(doc)
  const state = slidersStore.getState()
  const sliders: SliderReport[] = []
  const lines: string[] = []
  const warnings: string[] = []
  const only = options.only ? new Set(options.only) : null
  for (const s of doc.sliders) {
    if (only && !only.has(s.id)) continue
    const resolutions = s.targets.map((t, i) => resolveTarget(t, i, ctx))
    const targets = resolutions.map((r, i) => describeResolution(r, s.targets[i]!))
    sliders.push({ id: s.id, label: s.label, group: s.group ?? null, kind: s.kind, value: s.value, targets })
    const limit = qualityLimitNote(s, ctx)
    const game = state.gameValues[s.id]
    const place = sliderPlace(s, { scenePath: sceneStore.getState().path, doc: sceneStore.getState().doc })
    lines.push(
      describeSlider(s) + (place.view === 'game' ? ' · Game view' : place.view === 'here' ? ' · Here view (this scene)' : ` · Here view of ${place.scenes.join(', ')}`) + (limit ? ` (${limit}; the scene's Quality decides)` : '') + (game !== undefined ? ` (game code set it to ${JSON.stringify(game)} this run)` : ''),
      ...(s.kind === 'button'
        ? [`  - a button: game code runs game.sliders.onPress("${s.id}", () => ...); press it with press`]
        : targets.length ? targets.map((t) => `  - ${t}`) : ['  - no targets: game code reads it with game.sliders.get("' + s.id + '")']),
      ...(state.fights[s.id] ?? []).map((f) => `  - IN PLAY: ${f}`),
    )
    if (made.includes(s.id)) warnings.push(...transformWarnings(s, resolutions))
  }
  const count = `${doc.sliders.length} control${doc.sliders.length === 1 ? '' : 's'} in the Tuning panel (${SLIDERS_FILE})`
  const others = only ? doc.sliders.length - sliders.length : 0
  const head = state.error ? `${SLIDERS_FILE} is not valid (${state.error}); making sliders replaces it.` : only?.size ? `${count}; changed here:` : `${count}.`
  const tail = others > 0 ? [only?.size ? `(${others} other${others === 1 ? '' : 's'} unchanged; the tool with no input lists them all.)` : '(The tool with no input lists them.)'] : []
  return { summary: [...notes, ...warnings, head, ...lines, ...tail, ...(options.filters !== false ? filterLines() : [])].join('\n'), sliders }
}

/**
 * The filter as the agent's entry makes it: a new one from the entry; an existing one keeps what the
 * entry leaves out (with a fragment, the uniforms are the entry's; without, only those named change).
 * A uniform named again keeps its range and label unless the entry gives them.
 */
function filterFrom(existing: FilterDoc | null, given: Omit<FilterInput, 'id'>): Record<string, unknown> {
  const defined = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined))
  if (!existing) return { enabled: true, order: 0, uniforms: {}, ...defined }
  const merged = Object.fromEntries(Object.entries(given.uniforms ?? {}).map(([name, u]) => {
    const was = existing.uniforms[name]
    return [name, was && (u.type === undefined || u.type === was.type) ? { ...was, ...u } : u]
  }))
  const uniforms = given.fragment === undefined ? { ...existing.uniforms, ...merged } : given.uniforms ? merged : existing.uniforms
  return { ...existing, ...defined, uniforms }
}

/** Writes the agent's screen filters, compiled first: one that does not compile is not written (nothing changes). */
async function writeFilters(inputs: readonly FilterInput[], removals: readonly string[], notes: string[]): Promise<string[]> {
  const written: string[] = []
  const prepared: { id: string; doc: NonNullable<ReturnType<typeof filterDoc>> }[] = []
  const errors: string[] = []
  for (const input of inputs) {
    const { id, ...given } = input
    if (!FILTER_ID_PATTERN.test(id)) {
      errors.push(`Filter id "${id}": lowercase letters, digits and dashes, starting with a letter.`)
      continue
    }
    const existing = filterDoc(id)
    if (given.fragment === undefined && !existing) {
      errors.push(`Filter "${id}" does not exist yet: give its fragment (GLSL, engine_reference("filters")). Without fragment, an entry changes an existing filter (${filterIds().join(', ') || 'none yet'}).`)
      continue
    }
    const checked = validateFilter({ format: 'foliage.filter', version: 1, ...filterFrom(existing, given) })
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
    // Settings a control drives keep following it (the control stays as it is; its value goes in the file).
    const { doc: followed, follows } = followControls(id, doc)
    const result = await saveFilter(id, followed)
    if (!result.ok) throw new Error(`Could not write ${filterPath(id)}: ${result.error}`)
    written.push(id)
    if (follows.length) notes.push(`${id}: ${follows.join('; ')}, so the file has the control's value. Move the control with values to change it.`)
  }
  if (written.length) notes.push(`Wrote ${written.map(filterPath).join(', ')}: compiled, drawn over the picture in Play and the paused game (the editing view shows filters only with View › Show screen filters: check with play_game capture). A slider drives it with a target {"on": "filter:<id>", "field": "<uniform>"} (or "enabled").`)
  return written
}

/** Behaviors whose parameters the new controls drive ("behaviors.<Name>.<param>"). */
function behaviorsNamed(make: readonly SliderInput[] | undefined): string[] {
  const names = new Set<string>()
  for (const s of make ?? []) {
    for (const t of s.targets) {
      const parsed = parseOn(t.on)
      if (!parsed.ok || !isSceneTarget(parsed.on)) continue
      const segs = entityFieldSegments(parsed.on, t.field)
      if (segs[0] === 'behaviors' && segs[1]) names.add(segs[1])
    }
  }
  return [...names]
}

/** The Console's word on a behavior whose code did not load ("behaviors/Hover.ts failed to load: ..."), if any. */
function loadFailure(name: string): string | null {
  const lines = playStore.getState().console
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 200; i--) {
    const text = lines[i]!.text
    if (text.includes(`behaviors/${name}.`) && /failed to load|error/i.test(text)) return text.slice(0, 400)
  }
  return null
}

/**
 * Waits (a while) until the project's behaviors are read from the newest build and include these
 * names: a slider for a behavior the AI has just written, or right after the project opens, would
 * otherwise not know its settings ("moveSpeed is not in behaviors.PlayerController").
 */
async function behaviorsReady(names: readonly string[]): Promise<void> {
  if (!names.length) return
  const { behaviorsSettled } = await import('@/play/controller')
  await behaviorsSettled(15_000)
  // (A Console line saying it did not load may be about an older version, so it never ends the wait.)
  const known = () => {
    const play = playStore.getState()
    return play.behaviorsLoaded && names.every((n) => findBehavior(play.behaviors, n))
  }
  if (known()) return
  // One the open scene uses but the last build did not have: its new code is on its way.
  const uses = (n: string) => sceneStore.getState().doc?.entities.some((e) => (e.components.behaviors as Record<string, unknown> | undefined)?.[n] !== undefined)
  if (!names.some(uses)) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(done, 6_000)
    const unsubscribe = playStore.subscribe(() => {
      if (known()) done()
    })
    function done() {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
  })
  await behaviorsSettled(15_000)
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
    // Settings of project behaviors are read from their code: wait for a build on its way.
    await behaviorsReady(behaviorsNamed(params.make))
    const state = slidersStore.getState()
    if (!state.connected) throw new Error('No project is open.')
    if (state.loading) throw new Error('The sliders are still loading; try again in a moment.')
    const notes: string[] = []
    const pressed: string[] = []

    // Screen filters first: sliders made in the same call can drive them.
    if (params.filters?.length || params.removeFilters?.length) await writeFilters(params.filters ?? [], params.removeFilters ?? [], notes)

    if (params.press?.length) {
      const { pressSliderButton } = await import('@/play/controller')
      for (const id of params.press) {
        const slider = slidersStore.getState().doc.sliders.find((s) => s.id === id)
        if (!slider) throw new Error(`There is no control "${id}". Controls: ${slidersStore.getState().doc.sliders.map((s) => s.id).join(', ') || 'none'}.`)
        if (slider.kind !== 'button') throw new Error(`"${id}" is a ${slider.kind}, not a button; move it with values.`)
        const press = pressSliderButton(id)
        if (!press) throw new Error('Buttons work in the running game: start it with play_game, then press.')
        const { handlers, failed } = await press
        if (handlers === null) notes.push(`Pressed ${id} in the running game, but it did not say what ran (is it frozen or still starting?).`)
        else if (handlers === 0) notes.push(`Pressed ${id}, but NOTHING in the game listens: add game.sliders.onPress("${id}", () => { ... }) to game code (game.ts or a behavior), then restart the game.`)
        else {
          notes.push(`Pressed ${id}: ${handlers} game.sliders.onPress handler${handlers === 1 ? '' : 's'} ran${failed.length ? `, ${failed.length} FAILED: ${failed.join(' | ')}` : ''}.`)
          pressed.push(id)
        }
      }
    }

    const nothing = !params.make?.length && !params.values && !params.remove?.length
    const filtersChanged = !!(params.filters?.length || params.removeFilters?.length)
    if (nothing) {
      const listing = !params.press?.length && !filtersChanged
      return { ...(await report(slidersStore.getState().doc, notes, [], listing ? {} : { only: params.press ?? [], filters: filtersChanged })), pressed }
    }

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
      // A mixed slider (hand edits made what it sets differ): a value sets them all to it, as typing one does.
      const mixed = slider.targets.some((t) => t.from)
      if (mixed) notes.push(`${id} was mixed (some of what it sets had been changed by hand); now they all follow ${JSON.stringify(value)} again.`)
      sliders = sliders.map((s) => (s.id === id ? { ...s, value, ...(mixed ? { targets: s.targets.map(unmixedTarget) } : {}), ...(s.toggle && !s.toggle.on ? { toggle: { ...s.toggle, on: true } } : {}) } : s))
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
        if (r.error && !r.soft) {
          // A behavior whose code did not load: say why (its own error), instead of "not known yet".
          const name = r.error.includes(BEHAVIOR_NOT_KNOWN_YET) ? /"([^"]+)"'s settings/.exec(r.error)?.[1] : undefined
          const failure = name ? loadFailure(name) : null
          errors.push(`${s.id}, target ${i + 1} (${t.on} ${t.field}): ${failure ? `the behavior "${name}" did not load: ${failure} Fix its code (check_game_code), then make the control again.` : r.error}`)
        }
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
    const scenes = projectScenes().length
    if (wide.length) notes.push(`${wide.join(', ')}: game-wide targets apply in every scene${scenes > 1 ? ` (the other ${scenes - 1} scene file${scenes === 2 ? ' was' : 's were'} updated too)` : ' (this one now, and scenes made later)'}.`)
    if (params.make?.length) notes.push('Check each new control works: move it to both ends with values and compare, then move it back. Looks: capture_viewport (screen filters: play_game capture). Speeds and timing: play_game with the same input at each end, compare distances or times.')
    return { ...(await report(stored, notes, made, { only: [...made, ...(params.press ?? [])], filters: filtersChanged })), pressed }
  },
}

/**
 * What people do to sliders by hand: make one from a setting, add a setting
 * to one, rename, re-range, regroup, reorder, reset and remove. Each is one
 * undo step (see store.ts `commitSliders`).
 */
import { toast } from '@/components/ui'
import { coerceSliderValue, sliderDefault, sliderIdFor, sliderRange, type Slider, type SliderTarget, type SlidersDoc, type TargetValue } from '@shared/sliders/format'
import { resolveTarget, unmixedTarget } from '@shared/sliders/apply'
import type { fieldInfo } from '@shared/sliders/address'
import { commitSliders, findSlider, prepareTargets, revealSliders, setValue, sliderContext, slidersStore } from './store'
import { sceneStore } from '@/store/scene'
import { fieldWords } from './describe'
import { endsAround } from '@shared/sliders/mapping'
import { narrowTargets, widenSubject, widenTargets, type ViewContext, type WidenChoice } from '@shared/sliders/views'

function doc(): SlidersDoc {
  return slidersStore.getState().doc
}

function replace(id: string, update: (s: Slider) => Slider, label: string): void {
  const current = doc()
  const slider = current.sliders.find((s) => s.id === id)
  if (!slider) return
  const next = update(slider)
  if (next === slider) return
  try {
    commitSliders(label, { ...current, sliders: current.sliders.map((s) => (s.id === id ? next : s)) })
  } catch (error) {
    toast.error('That change does not fit this slider', { description: error instanceof Error ? error.message : String(error) })
  }
}

export function renameSlider(id: string, label: string): void {
  const text = label.trim().slice(0, 60)
  if (!text) return
  replace(id, (s) => (s.label === text ? s : { ...s, label: text }), 'Rename slider')
}

export function setSliderGroup(id: string, group: string): void {
  const text = group.trim().slice(0, 40)
  replace(id, (s) => ((s.group ?? '') === text ? s : { ...s, group: text || undefined }), 'Change slider group')
}

export function setSliderDescription(id: string, description: string): void {
  const text = description.trim().slice(0, 300)
  replace(id, (s) => ((s.description ?? '') === text ? s : { ...s, description: text || undefined }), 'Change slider description')
}

/** New range (number sliders): the value moves inside it when it falls outside. */
export function setSliderRange(id: string, range: { min?: number; max?: number; step?: number | null; unit?: string }): void {
  replace(
    id,
    (s) => {
      const next: Slider = { ...s, ...('min' in range ? { min: range.min } : {}), ...('max' in range ? { max: range.max } : {}) }
      if ('step' in range) next.step = range.step && range.step > 0 ? range.step : undefined
      if ('unit' in range) next.unit = range.unit?.trim() ? range.unit.trim().slice(0, 12) : undefined
      if (next.min !== undefined && next.max !== undefined && !(next.max > next.min)) return s
      const value = coerceSliderValue(next, next.value)
      if (value !== null) next.value = value
      if (next.default !== undefined) next.default = coerceSliderValue(next, next.default) ?? undefined
      return next
    },
    'Change slider range',
  )
}

export function moveSlider(id: string, direction: -1 | 1): void {
  const current = doc()
  const i = current.sliders.findIndex((s) => s.id === id)
  const j = i + direction
  if (i < 0 || j < 0 || j >= current.sliders.length) return
  const sliders = current.sliders.slice()
  ;[sliders[i], sliders[j]] = [sliders[j]!, sliders[i]!]
  commitSliders('Reorder sliders', { ...current, sliders })
}

export function resetSlider(id: string): void {
  const slider = findSlider(id)
  if (!slider) return
  const value = sliderDefault(slider)
  const mixed = slider.targets.some((t) => t.from)
  if (value === slider.value && !mixed) return
  // A mixed slider (hand edits made what it sets differ): Reset sets them all again.
  void prepareTargets(slider).then(() => replace(id, (s) => ({ ...s, value, ...(mixed ? { targets: s.targets.map(unmixedTarget) } : {}) }), `Reset ${slider.label}`))
}

/** Removes a slider. `putBack`: what it drove goes back to how it was; otherwise the game keeps looking as it does now. */
export function removeSlider(id: string, putBack = false): void {
  const current = doc()
  const slider = current.sliders.find((s) => s.id === id)
  if (!slider) return
  void prepareTargets(slider).then(() => {
    commitSliders(putBack ? `Remove ${slider.label} and put back how it was` : `Remove ${slider.label}`, { ...current, sliders: doc().sliders.filter((s) => s.id !== id) }, { putBack: putBack ? [id] : [] })
  })
}

export function removeTarget(id: string, index: number): void {
  replace(id, (s) => ({ ...s, targets: s.targets.filter((_, i) => i !== index) }), 'Remove from slider')
}

// --- from a setting ------------------------------------------------------------------------

/** A setting the inspector or scene settings can make a slider for. */
export interface SettingAddress {
  /** What it is on: "environment", "object:<id>", "terrain:<file>", "material:<file>". Several objects: one target each. */
  on: string[]
  field: string
  /** Plain name of the setting ("Intensity", "Fog"); the slider's label starts as it. */
  label: string
  /** The setting's own range when it has one (sliders start inside it). */
  min?: number
  max?: number
  step?: number
  unit?: string
}

function targetsFor(address: SettingAddress, map: SliderTarget['map']): SliderTarget[] {
  return address.on.map((on) => ({ on, field: address.field, map }))
}

/** A range around the current value for settings without one (twice the value, or 0-1). */
function rangeFor(info: ReturnType<typeof fieldInfo>, address: SettingAddress, value: number): { min: number; max: number; step?: number } {
  const min = address.min ?? info?.min ?? (value < 0 ? value * 2 : 0)
  let max = address.max ?? info?.max ?? (value > 0 ? value * 2 : 1)
  if (!Number.isFinite(max) || max > min + 1e6) max = Math.max(min + 1, value * 2)
  if (!(max > min)) max = min + 1
  const span = max - min
  const step = address.step ?? (span <= 2 ? 0.01 : span <= 20 ? 0.1 : 1)
  return { min, max, step }
}

function kindOf(type: string | undefined): Slider['kind'] | null {
  if (type === 'number') return 'number'
  if (type === 'boolean') return 'switch'
  if (type === 'color') return 'color'
  if (type === 'string') return 'choice'
  if (type === 'text') return 'text'
  return null
}

/**
 * The name a slider made from one object's setting starts with: the object's name and the setting
 * ("Crate color", not "Mesh color hue"); the component word the setting's label starts with goes
 * ("Mesh color" on mesh.color is "color"). Several objects, the scene's look, files: the setting's label.
 */
export function sliderLabelFor(address: Pick<SettingAddress, 'on' | 'field' | 'label'>, name: (id: string) => string | null): string {
  const one = address.on.length === 1 && address.on[0]!.startsWith('object:') ? name(address.on[0]!.slice('object:'.length)) : null
  if (!one) return address.label
  const component = address.field.split('.')[0] ?? ''
  const words = address.label.trim()
  const setting = words.toLowerCase().startsWith(component.toLowerCase() + ' ') ? words.slice(component.length + 1) : words
  if (setting.toLowerCase().includes(one.toLowerCase())) return setting.charAt(0).toUpperCase() + setting.slice(1)
  return `${one} ${setting.charAt(0).toLowerCase()}${setting.slice(1)}`.slice(0, 60)
}

/**
 * "Make a slider for this": a new slider that starts exactly where the
 * setting is (nothing moves), set to drive it. Numbers get a range around
 * the value, colors a hue slider (or, asked, a color control or a brightness
 * slider), on/off a switch, lists a choice.
 */
export async function makeSliderFor(address: SettingAddress, options: { hue?: boolean; brightness?: boolean } = {}): Promise<string | null> {
  const state = slidersStore.getState()
  if (!state.connected) return null
  const draftTargets = targetsFor(address, 'set')
  const probe: Slider = { id: 'probe', label: address.label, kind: 'number', value: 0, targets: draftTargets }
  await prepareTargets(probe)
  const resolution = resolveTarget(draftTargets[0]!, 0, sliderContext())
  const match = resolution.matches[0]
  if (resolution.error || !match) {
    toast.error('Cannot make a slider for this setting', { description: resolution.error ?? 'It was not found.' })
    return null
  }
  const info = resolution.info
  const current: TargetValue = match.value
  let slider: Slider
  /** A hue slider starts at the color's hue but would tint a near-gray color: nothing moves until it does. */
  let quiet = false
  const entities = sceneStore.getState().doc?.entities ?? []
  const label = sliderLabelFor(address, (eid) => entities.find((e) => e.id === eid)?.name || null)
  const id = sliderIdFor(label, state.doc.sliders.map((s) => s.id))
  if (info?.type === 'color' && typeof current === 'string') {
    if (options.brightness) {
      slider = { id, label: `${label} brightness`, kind: 'number', min: 0, max: 2, step: 0.01, unit: '×', value: 1, default: 1, targets: targetsFor(address, 'brightness') }
    } else if (options.hue === false) {
      slider = { id, label, kind: 'color', value: current, default: current, targets: targetsFor(address, 'set') }
    } else {
      // Colors: a hue slider that starts at the color's own hue (gray colors take on color as it moves).
      const { rgbToHsv, hexToRgb } = await import('@shared/sliders/mapping')
      const [h, s] = rgbToHsv(hexToRgb(current))
      slider = { id, label, kind: 'number', min: 0, max: 360, step: 1, unit: '°', value: Math.round(h), default: Math.round(h), targets: targetsFor(address, 'hue').map((t) => ({ ...t, amount: s > 0.05 ? undefined : 0.45 })) }
      quiet = true
    }
  } else if (info?.type === 'vector' && Array.isArray(current)) {
    // A whole vector (an object's size): one number multiplies it.
    slider = { id, label, kind: 'number', min: address.min ?? 0, max: address.max ?? 3, step: address.step ?? 0.01, unit: address.unit ?? '×', value: 1, default: 1, targets: targetsFor(address, 'multiply') }
  } else {
    // Custom data has no schema: what is there says what it is.
    const type = info?.type === 'other' ? (typeof current === 'number' ? 'number' : typeof current === 'boolean' ? 'boolean' : isHex(current) ? 'color' : typeof current === 'string' ? 'text' : undefined) : info?.type
    const kind = kindOf(type)
    if (!kind) {
      toast.error('Cannot make a slider for this setting', { description: 'Sliders drive numbers, colors, on/off settings and lists.' })
      return null
    }
    if (kind === 'number' && typeof current === 'number') {
      const range = rangeFor(info, address, current)
      slider = { id, label, kind, ...range, ...(address.unit ? { unit: address.unit } : {}), value: current, default: current, targets: targetsFor(address, 'set') }
    } else if (kind === 'switch' && typeof current === 'boolean') {
      slider = { id, label, kind, value: current, default: current, targets: targetsFor(address, 'set') }
    } else if (kind === 'choice' && typeof current === 'string' && info?.options && info.options.length >= 2) {
      slider = { id, label, kind, options: info.options.slice(0, 12), value: current, default: current, targets: targetsFor(address, 'set') }
    } else if ((kind === 'text' || (kind === 'choice' && !info?.options?.length)) && typeof current === 'string') {
      // Words with no list to pick from (a title, a message): a text control.
      slider = { id, label, kind: 'text', value: current.slice(0, 200), default: current.slice(0, 200), targets: targetsFor(address, 'set') }
    } else {
      toast.error('Cannot make a slider for this setting', { description: 'Controls drive numbers, colors, on/off settings, lists and words.' })
      return null
    }
  }
  try {
    const next = { ...state.doc, sliders: [...slidersStore.getState().doc.sliders, slider] }
    commitSliders(`Make slider ${slider.label}`, next, { putBackOnUndo: [slider.id], quiet: quiet ? [slider.id] : [] })
  } catch (error) {
    toast.error('Cannot make a slider for this setting', { description: error instanceof Error ? error.message : String(error) })
    return null
  }
  revealSliders([slider.id])
  return slider.id
}

/**
 * "Add to slider ▸ X": the setting follows that slider too, without
 * jumping: numbers are multiplied by how far the slider is from where it is
 * now (none at its minimum), colors take its hue (a number slider) or its
 * color, on/off settings follow a switch.
 */
export async function addSettingToSlider(sliderId: string, address: SettingAddress): Promise<void> {
  const slider = findSlider(sliderId)
  if (!slider) return
  const probe: Slider = { ...slider, targets: targetsFor(address, 'set') }
  await prepareTargets(probe)
  const r = resolveTarget(probe.targets[0]!, 0, sliderContext())
  if (r.error || !r.info) {
    toast.error('Cannot add this setting', { description: r.error ?? 'It was not found.' })
    return
  }
  let targets: SliderTarget[]
  const type = r.info.type
  if (type === 'number' && slider.kind === 'number' && typeof slider.value === 'number') {
    const [min, max] = sliderRange(slider)
    const t = Math.min(1, Math.max(0, (slider.value - min) / (max - min)))
    const now = typeof r.matches[0]?.value === 'number' ? (r.matches[0].value as number) : 0
    const ends = endsAround(now, t, r.info)
    targets =
      address.on.length === 1
        ? // One setting: from one value to another, with the setting's value now where the slider is.
          targetsFor(address, 'blend').map((target) => ({ ...target, to: ends }))
        : // Several objects: each moves by the same amount from its own value.
          targetsFor(address, 'add').map((target) => ({ ...target, to: [tidy(ends[0] - now), tidy(ends[1] - now)] as [number, number] }))
  } else if (type === 'color' && (slider.kind === 'number' || slider.kind === 'color')) {
    targets = targetsFor(address, slider.kind === 'number' ? 'hue' : 'set').map((target) => (slider.kind === 'number' ? { ...target, amount: 0.45 } : target))
  } else if (type === 'boolean' && slider.kind === 'switch') {
    targets = targetsFor(address, 'set')
  } else if (type === 'string' && (slider.kind === 'choice' || slider.kind === 'text')) {
    targets = targetsFor(address, 'set')
  } else {
    toast.error('Cannot add this setting to that slider', { description: `A ${slider.kind} slider cannot drive ${type === 'boolean' ? 'an on/off setting' : type === 'color' ? 'a color' : 'this setting'}.` })
    return
  }
  const current = slidersStore.getState().doc
  try {
    // Quiet: the new setting's base is recorded and nothing moves until the slider does.
    commitSliders(`Add ${fieldWords(probe.targets[0]!)} to ${slider.label}`, {
      ...current,
      sliders: current.sliders.map((s) => (s.id === sliderId ? { ...s, targets: [...s.targets, ...targets].slice(0, 24) } : s)),
    }, { quiet: [sliderId] })
  } catch (error) {
    toast.error('Cannot add this setting', { description: error instanceof Error ? error.message : String(error) })
    return
  }
  revealSliders([sliderId])
}

const isHex = (v: unknown): boolean => typeof v === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)

const tidy = (n: number) => Number(n.toPrecision(6))

/** The two ends of a target that follows the slider between two numbers (the editor's "From … to …"). */
export function setTargetEnds(id: string, index: number, ends: [number, number]): void {
  replace(id, (s) => ({ ...s, targets: s.targets.map((t, i) => (i === index ? { ...t, to: [tidy(ends[0]), tidy(ends[1])] as [number, number] } : t)) }), 'Change what a slider drives')
}

// --- toggles, buttons, kinds -------------------------------------------------------------------

/** A number slider's switch (toggle + strength): off gives its targets the off value. */
export function setSliderOn(id: string, on: boolean): void {
  const slider = findSlider(id)
  if (!slider || slider.kind !== 'number') return
  void prepareTargets(slider).then(() => replace(id, (s) => (s.toggle?.on === on ? s : { ...s, toggle: { ...(s.toggle ?? {}), on } }), `${on ? 'Turn on' : 'Turn off'} ${slider.label}`))
}

/** Gives a number slider a switch on its row (or takes it away; the slider is then on). */
export function setSliderHasSwitch(id: string, has: boolean): void {
  replace(id, (s) => {
    if (s.kind !== 'number' || !!s.toggle === has) return s
    if (has) return { ...s, toggle: { on: true } }
    const next = { ...s }
    delete next.toggle
    return next
  }, has ? 'Add a switch to slider' : 'Remove switch from slider')
}

/** "Show while playing": in Play, when some controls have it, only those show. */
export function setSliderInPlay(id: string, inPlay: boolean): void {
  replace(id, (s) => {
    if (!!s.inPlay === inPlay) return s
    const next = { ...s }
    if (inPlay) next.inPlay = true
    else delete next.inPlay
    return next
  }, inPlay ? 'Show slider while playing' : 'Hide slider while playing')
}

/** Presses a button in the running game. False when no game runs (buttons work in Play). */
export async function pressButton(id: string): Promise<boolean> {
  const { pressSliderButton } = await import('@/play/controller')
  return pressSliderButton(id) !== null
}

/** The options of a choice (2 to 12, different); the value stays when it is still an option. */
export function setChoiceOptions(id: string, options: string[]): void {
  const clean = [...new Set(options.map((o) => o.trim().slice(0, 40)).filter(Boolean))].slice(0, 12)
  if (clean.length < 2) {
    toast.error('A choice needs at least two options')
    return
  }
  replace(id, (s) => {
    if (s.kind !== 'choice' || JSON.stringify(s.options) === JSON.stringify(clean)) return s
    const value = clean.includes(String(s.value)) ? s.value : clean[0]!
    const def = s.default !== undefined && clean.includes(String(s.default)) ? s.default : undefined
    // Targets with a value per option keep the options that are still there.
    const targets = s.targets.map((t) => (t.to && !Array.isArray(t.to) ? { ...t, to: Object.fromEntries(Object.entries(t.to).filter(([k]) => clean.includes(k))) } : t))
    const next: Slider = { ...s, options: clean, value, targets }
    if (def === undefined) delete next.default
    else next.default = def
    return next
  }, 'Change choice options')
}

/** How a target follows the slider (set, multiply, add...). */
export function setTargetMap(id: string, index: number, map: SliderTarget['map']): void {
  replace(id, (s) => ({ ...s, targets: s.targets.map((t, i) => (i === index && t.map !== map ? { ...t, map, ...(map === 'blend' && !t.to ? { to: blendEnds(s, t) } : {}) } : t)) }), 'Change how a slider drives')
}

/** The shape of the slider's travel for a target (linear, smooth, ease in/out). */
export function setTargetCurve(id: string, index: number, curve: NonNullable<SliderTarget['curve']>): void {
  replace(id, (s) => ({ ...s, targets: s.targets.map((t, i) => {
    if (i !== index || (t.curve ?? 'linear') === curve) return t
    const next: SliderTarget = { ...t, curve }
    if (curve === 'linear') delete next.curve
    return next
  }) }), 'Change slider curve')
}

/** Ends for a target that starts to blend: from the setting's base at the slider's min to the slider's range at its max. */
function blendEnds(slider: Slider, target: SliderTarget): [TargetValue, TargetValue] {
  const [min, max] = sliderRange(slider)
  const base = typeof target.base === 'number' ? target.base : null
  return base !== null ? [tidy(base * 0.5), tidy(base * 1.5)] : [min, max]
}

/**
 * A different kind of control. What fits is kept (a number's targets as a
 * switch drive between its min and max...); targets that cannot follow the
 * new kind are dropped, with a note.
 */
export function setSliderKind(id: string, kind: Slider['kind']): void {
  const slider = findSlider(id)
  if (!slider || slider.kind === kind) return
  let dropped = 0
  replace(id, (s) => {
    const next: Slider = { ...s, kind }
    delete next.default
    delete next.toggle
    if (kind !== 'number') {
      delete next.min
      delete next.max
      delete next.step
      delete next.unit
    }
    if (kind !== 'choice') delete next.options
    const keep = (t: SliderTarget): boolean => {
      if (kind === 'button') return false
      if (kind === 'number') return !t.to || Array.isArray(t.to)
      if (kind === 'switch') return t.map === 'set' || t.map === 'blend'
      if (kind === 'color') return t.map === 'set' || t.map === 'multiply'
      if (kind === 'text') return t.map === 'set' && !t.to
      return !!t.to && !Array.isArray(t.to)
    }
    next.targets = s.targets.filter(keep)
    dropped = s.targets.length - next.targets.length
    switch (kind) {
      case 'number': {
        next.min = 0
        next.max = 1
        next.step = 0.01
        next.value = typeof s.value === 'number' ? Math.min(1, Math.max(0, s.value)) : s.value === true ? 1 : 0
        break
      }
      case 'switch':
        next.value = typeof s.value === 'number' ? s.value > (s.min ?? 0) : s.value === true
        break
      case 'color':
        next.value = typeof s.value === 'string' && s.value.startsWith('#') ? s.value : '#ffffff'
        break
      case 'choice':
        next.options = s.options ?? ['Low', 'Medium', 'High']
        next.value = next.options.includes(String(s.value)) ? s.value : next.options[0]!
        break
      case 'text':
        next.value = typeof s.value === 'string' ? s.value : String(s.value)
        break
      case 'button':
        next.value = false
        break
    }
    return next
  }, `Make ${slider.label} a ${kind === 'button' ? 'button' : kind === 'choice' ? 'choice' : kind === 'text' ? 'text control' : kind}`)
  if (dropped) toast.info(`${dropped} setting${dropped === 1 ? '' : 's'} it drove cannot follow a ${kind} and ${dropped === 1 ? 'was' : 'were'} let go`)
}

/** A new control the user adds by hand: a code-only slider, switch or button (game code reads it). */
export function addControl(kind: 'number' | 'switch' | 'button', label: string): string | null {
  const state = slidersStore.getState()
  if (!state.connected) return null
  const id = sliderIdFor(label, state.doc.sliders.map((s) => s.id))
  const slider: Slider =
    kind === 'number' ? { id, label, kind, min: 0, max: 1, step: 0.01, value: 0.5, default: 0.5, targets: [] }
    : kind === 'switch' ? { id, label, kind, value: false, default: false, targets: [] }
    : { id, label, kind: 'button', value: false, targets: [] }
  try {
    commitSliders(`Add ${label}`, { ...state.doc, sliders: [...state.doc.sliders, slider] }, { putBackOnUndo: [id] })
  } catch (error) {
    toast.error('Cannot add this control', { description: error instanceof Error ? error.message : String(error) })
    return null
  }
  revealSliders([id])
  return id
}

/** What a number slider's targets get while its switch is off. */
export function setToggleOffValue(id: string, offValue: number): void {
  replace(id, (s) => (s.kind !== 'number' || !s.toggle || s.toggle.offValue === offValue ? s : { ...s, toggle: { ...s.toggle, offValue } }), 'Change value when off')
}

// --- typed values ------------------------------------------------------------------------------

/**
 * A number typed into a row ("7", "7 m/s", "1,5"): null when there is none in it. A leading
 * sign and a decimal comma are understood; the unit is ignored.
 */
export function parseTyped(text: string): number | null {
  const match = /[-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[-+]?\d+)?/i.exec(text.trim())
  if (!match) return null
  const n = Number(match[0].replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/**
 * The range a number slider needs to hold `value`, keeping what every position means now: ends
 * of targets that follow it between two numbers (`to`) are carried on in a straight line.
 * Null when the range cannot grow without changing them (colors, curves), or when it already fits.
 */
export function widenedFor(slider: Slider, value: number): Pick<Slider, 'min' | 'max' | 'targets' | 'toggle'> | null {
  if (slider.kind !== 'number') return null
  const [min, max] = sliderRange(slider)
  if (value >= min && value <= max) return null
  const lo = Math.min(min, value)
  const hi = Math.max(max, value)
  const span = max - min
  let ok = true
  const targets = slider.targets.map((t) => {
    if (!t.to || !Array.isArray(t.to)) return t
    const [a, b] = t.to
    if (typeof a !== 'number' || typeof b !== 'number' || (t.curve && t.curve !== 'linear')) {
      ok = false
      return t
    }
    const at = (x: number) => tidy(a + ((b - a) * (x - min)) / span)
    return { ...t, to: [at(lo), at(hi)] as [number, number] }
  })
  if (!ok) return null
  // A switched-off slider keeps giving what it gave (its off value was the old minimum).
  const toggle = slider.toggle && slider.toggle.offValue === undefined && lo < min ? { ...slider.toggle, offValue: min } : slider.toggle
  return { min: tidy(lo), max: tidy(hi), targets, ...(toggle ? { toggle } : {}) }
}

/**
 * A value typed into a number row: one undo step. Outside the range the range grows to hold it
 * (when it can: see `widenedFor`); the answer says what happened, for the row's quiet note.
 */
export function typeValue(id: string, value: number): { widened: [number, number] | null; clamped: boolean } {
  const slider = findSlider(id)
  if (!slider || slider.kind !== 'number') return { widened: null, clamped: false }
  const wider = widenedFor(slider, value)
  if (!wider) {
    const [min, max] = sliderRange(slider)
    setValue(id, value)
    return { widened: null, clamped: value < min || value > max }
  }
  void prepareTargets(slider).then(() => {
    const current = findSlider(id)
    if (!current) return
    const next = { ...current, ...wider, value: 0 }
    const coerced = coerceSliderValue(next, value)
    replace(id, () => ({ ...next, value: coerced ?? value, ...(current.targets.some((t) => t.from) ? { targets: next.targets.map(unmixedTarget) } : {}) }), `Set ${current.label}`)
  })
  return { widened: [wider.min!, wider.max!], clamped: false }
}

/** Words typed into a text control: one undo step. */
export function typeText(id: string, text: string): void {
  setValue(id, text)
}

// --- Game and Here ----------------------------------------------------------------------------

/** Where the views are worked out from now (the open scene). */
export function viewContext(): ViewContext {
  const scene = sceneStore.getState()
  return { scenePath: scene.path, doc: scene.doc }
}

/**
 * "Use across the game": the control's targets reach the chosen group in every scene (other scene
 * files are written; what the old targets drove goes back first). The value stays. One undo step.
 */
export function widenToGame(id: string, choice: WidenChoice): boolean {
  const slider = findSlider(id)
  if (!slider) return false
  const ctx = viewContext()
  const targets = widenTargets(slider, choice, ctx)
  if (!targets) return false
  // Named after the one object it drove ("Hero run speed"): now it is just "Run speed".
  const subject = widenSubject(slider, ctx)
  const name = subject?.name?.trim()
  const label = name && choice.kind !== 'scenes' && slider.label.toLowerCase().startsWith(name.toLowerCase() + ' ') ? slider.label.slice(name.length + 1).replace(/^./, (c) => c.toUpperCase()) : slider.label
  return rescope(slider, targets, `Use ${label} across the game`, label)
}

/**
 * "Only here": the control drives only the selected objects it drove (or, with nothing selected,
 * its targets in the open scene); elsewhere things go back to how they were. One undo step.
 */
export function narrowToHere(id: string, selection: readonly string[]): boolean {
  const slider = findSlider(id)
  if (!slider) return false
  const targets = narrowTargets(slider, selection, viewContext())
  if (!targets) return false
  return rescope(slider, targets, `Use ${slider.label} only here`)
}

function rescope(slider: Slider, targets: SliderTarget[], label: string, name = slider.label): boolean {
  void prepareTargets({ targets: [...slider.targets, ...targets] }).then(() => {
    const current = slidersStore.getState().doc
    try {
      commitSliders(label, { ...current, sliders: current.sliders.map((s) => (s.id === slider.id ? { ...s, targets, label: name } : s)) }, { rescoped: [slider.id] })
      revealSliders([slider.id])
    } catch (error) {
      toast.error('That control cannot move there', { description: error instanceof Error ? error.message : String(error) })
    }
  })
  return true
}

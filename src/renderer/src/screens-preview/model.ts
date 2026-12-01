/**
 * Preview screens: what the editor's preview of the built-in screens and HUD
 * reads from the scene (the GameRules, Hud and ScreenStyle settings) and
 * how its edits are written back. Edits are ScreenStyle's behavior settings
 * on an object of the scene, so they are undoable, saved with the scene,
 * shown on the card, protected from the AI's later edits like any setting
 * the user changed by hand, and go with exported games.
 *
 * Pure (no stores), so it is tested directly.
 */
import { BehaviorInfoSchema, resolveParams, type BehaviorInfo, type ParamSpec } from '@shared/behavior'
import type { Entity, SceneDoc } from '@shared/scene'
import { addEntity, createEntity, findEntity, updateEntity } from '@shared/scene-ops'
import { SCREEN_STYLE_PARAMS, PART_HOMES, cardPlaceForRect, hudHome, placeForRect, placeParams, statusHome, styleFromParams, anchorOf, type Home, type PartPlace, type PlaceContext, type UiPart } from '@runtime/gameplay/ui-style'
import { previewHudSettings, previewLook, type PreviewInputs } from '@runtime/gameplay/ui-preview'

export const SCREEN_STYLE = 'ScreenStyle'
/** ScreenStyle's card, as the runtime reports it (the same settings, known before the game's code has loaded). */
export const STYLE_INFO: BehaviorInfo = BehaviorInfoSchema.parse({ name: SCREEN_STYLE, params: SCREEN_STYLE_PARAMS, source: 'engine:ScreenStyle.ts', category: 'HUD' })

type Behaviors = Record<string, Record<string, unknown>>
const behaviorsOf = (e: Entity): Behaviors => (e.components.behaviors ?? {}) as Behaviors

/** The first object of the scene with each: the game rules, the HUD, the screen style. */
export function holders(doc: SceneDoc | null): { rules: Entity | null; hud: Entity | null; style: Entity | null } {
  const first = (name: string) => doc?.entities.find((e) => Object.hasOwn(behaviorsOf(e), name)) ?? null
  return { rules: first('GameRules'), hud: first('Hud'), style: first(SCREEN_STYLE) }
}

/** Whether the scene has screens or a HUD to preview. */
export function hasScreens(doc: SceneDoc | null): boolean {
  const h = holders(doc)
  return !!(h.rules || h.hud || h.style)
}

/** Where ScreenStyle is (or goes when the first change is made): on its object, else the game rules', else the HUD's; null: a new object. */
export function styleHolderId(doc: SceneDoc | null): string | null {
  const h = holders(doc)
  return (h.style ?? h.rules ?? h.hud)?.id ?? null
}

/** ScreenStyle's stored settings (empty: none, or nothing set). */
export function storedStyle(doc: SceneDoc | null): Record<string, unknown> {
  const e = holders(doc).style
  return e ? { ...(behaviorsOf(e)[SCREEN_STYLE] ?? {}) } : {}
}

/** What the preview needs from the scene, with each card's settings as its behavior reads them. */
export function previewInputs(doc: SceneDoc | null, infos: { rules?: BehaviorInfo | null; hud?: BehaviorInfo | null }, projectName: string): PreviewInputs {
  const h = holders(doc)
  const read = (e: Entity | null, name: string, info: BehaviorInfo | null | undefined) => {
    if (!e) return null
    const stored = behaviorsOf(e)[name] ?? {}
    return info ? resolveParams(info, stored) : { ...stored }
  }
  const rules = read(h.rules, 'GameRules', infos.rules)
  const collect = typeof rules?.collect === 'string' ? rules.collect.trim().toLowerCase() : 'coins'
  let exit = false
  let coins = 0
  let enemies = 0
  for (const e of doc?.entities ?? []) {
    const b = behaviorsOf(e)
    const t = b.Teleport
    if (t && t.finish === true && !t.to && !t.scene) exit = true
    if (b.Pickup && String(b.Pickup.name ?? 'coins').trim().toLowerCase() === collect) coins++
    if (b.Enemy) enemies++
  }
  return {
    rules,
    hud: read(h.hud, 'Hud', infos.hud),
    style: h.style ? resolveParams(STYLE_INFO, behaviorsOf(h.style)[SCREEN_STYLE]) : null,
    sceneMode: doc?.mode === '2d' ? '2d' : '3d',
    projectName,
    level: { exit, collect: coins, enemies },
  }
}

/** Equal as stored settings (numbers, strings, booleans). */
const same = (a: unknown, b: unknown) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9)

/**
 * Writes ScreenStyle settings: on the object that has it, else added to the game rules' (or the
 * HUD's) object, else on a new "Screen style" object; all in the one change. A value equal to
 * its default is left out (the scene keeps only what was set by hand).
 */
export function writeStyle(doc: SceneDoc, values: Readonly<Record<string, unknown>>): SceneDoc {
  const specs = STYLE_INFO.params as Record<string, ParamSpec>
  const apply = (current: Record<string, unknown>) => {
    const next = { ...current }
    for (const [key, value] of Object.entries(values)) {
      const spec = specs[key]
      if (!spec) continue
      if (same(value, spec.default)) delete next[key]
      else next[key] = value
    }
    return next
  }
  const id = styleHolderId(doc)
  if (!id) {
    const entity = createEntity('empty', { name: 'Screen style', components: { behaviors: { [SCREEN_STYLE]: apply({}) } } as Entity['components'] })
    return addEntity(doc, entity)
  }
  const entity = findEntity(doc, id)!
  const behaviors = behaviorsOf(entity)
  const next = apply(behaviors[SCREEN_STYLE] ?? {})
  if (Object.hasOwn(behaviors, SCREEN_STYLE) && Object.keys(next).length === Object.keys(behaviors[SCREEN_STYLE] ?? {}).length && Object.entries(next).every(([k, v]) => same(v, behaviors[SCREEN_STYLE]![k]))) return doc
  return updateEntity(doc, id, { components: { behaviors: { ...behaviors, [SCREEN_STYLE]: next } } as Entity['components'] })
}

/** The keys of a part's place on ScreenStyle's card (place, shift, size; the cards' width too). */
export function partKeys(part: UiPart): string[] {
  const keys = [`${part}At`, `${part}X`, `${part}Y`, `${part}Size`]
  return part === 'card' ? [...keys, 'cardWidth'] : keys
}

/** ScreenStyle's look settings (not the places), in card order. */
export const LOOK_KEYS = ['font', 'textSize', 'colors', 'textColor', 'panelColor', 'accentColor', 'rounding', 'panelOpacity', 'border', 'shadow', 'fontFile'] as const

/** How the view measures for placing (as the game's UI measures it: the pixel look keeps whole pixels). */
export function placeContext(width: number, height: number, inputs: PreviewInputs, part: UiPart): PlaceContext {
  const look = part === 'card' ? previewLook(inputs) : previewLook(inputs, 'hud')
  const unit = Math.max(2, Math.round(Math.max(1, Math.min(width || 960, height || 540)) / 180))
  return look === 'pixel' ? { width, height, pad: `${unit * 4}px`, snap: unit } : { width, height, pad: '2.5%', snap: 1 }
}

/** Where a part sits when nothing moved it (the HUD's corner from its card; the readout across from it). */
export function homeOf(part: Exclude<UiPart, 'card'>, inputs: PreviewInputs): Home {
  const corner = previewHudSettings(inputs).corner ?? 'top-left'
  if (part === 'hud') return hudHome(corner)
  if (part === 'status') return statusHome(anchorOf(hudHome(corner), styleFromParams(inputs.style ?? {}).places.hud))
  return PART_HOMES[part]
}

/** The settings for a part dragged to `rect` (view pixels): its anchor and shift there, at its size; it stays whole in the view. */
export function dropPlace(part: UiPart, dropped: { left: number; top: number; width: number; height: number }, ctx: PlaceContext, inputs: PreviewInputs): Record<string, string | number> {
  const rect = { ...dropped, left: Math.max(0, Math.min(ctx.width - dropped.width, dropped.left)), top: Math.max(0, Math.min(ctx.height - dropped.height, dropped.top)) }
  const size = styleFromParams(inputs.style ?? {}).places[part].size
  const place: PartPlace = part === 'card' ? cardPlaceForRect(rect, ctx, size) : placeForRect(homeOf(part, inputs), rect, ctx, size)
  return placeParams(part, place)
}

/** The size setting (%) for a part resized from `startWidth` to `width` pixels. */
export function resizedSize(startSize: number, startWidth: number, width: number): number {
  const size = startWidth > 0 ? (startSize * Math.max(8, width)) / startWidth : startSize
  return Math.max(40, Math.min(300, Math.round(size / 5) * 5))
}

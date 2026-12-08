/**
 * The Tuning panel's two views, worked out from each control's targets (no
 * stored field: old sliders.json files sort themselves).
 *
 *   Game   controls whose reach is the whole game: targets for every scene
 *          ("*"), screen filters, material files, code-only controls and
 *          buttons. A control with targets of both kinds counts as Game (it
 *          changes the whole game, so that is where people look for it).
 *   Here   controls that belong to one scene (targets pinned to it: one
 *          object, the scene's look, its layers, its terrain); the panel shows
 *          the open scene's, and with something selected the controls that
 *          drive it first.
 *
 * Moving a control between them rewrites its targets (`widenTargets`,
 * `narrowTargets`); the value stays.
 */
import { EVERY_SCENE, MAX_TARGETS, type Slider, type SliderTarget } from './format'
import { SELECTABLE_COMPONENTS, entityFieldSegments, isEveryScene, isSceneTarget, matchEntities, parseOn, sceneTerrainPath, type ParsedOn } from './address'
import type { Entity, SceneDoc } from '../scene'

export type TuningView = 'game' | 'here'

export interface ViewContext {
  /** The open scene's path (null: none). */
  scenePath: string | null
  doc: SceneDoc | null
}

/** Where one target reaches: the whole game, or one scene (null: the open one, not known yet). */
export type TargetReach = { reach: 'game' } | { reach: 'scene'; scene: string | null }

export function targetReach(target: Pick<SliderTarget, 'on' | 'scene'>, ctx: ViewContext): TargetReach {
  const parsed = parseOn(target.on)
  if (!parsed.ok) return { reach: 'game' }
  const on = parsed.on
  if (isSceneTarget(on)) return isEveryScene(target) ? { reach: 'game' } : { reach: 'scene', scene: target.scene ?? ctx.scenePath }
  // The scene's own terrain is part of it; another terrain file, materials and filters are the game's.
  if (on.type === 'terrain') return on.path === null || on.path === sceneTerrainPath(ctx.doc) ? { reach: 'scene', scene: ctx.scenePath } : { reach: 'game' }
  return { reach: 'game' }
}

/** Where a control shows: the Game view, Here (the open scene), or another scene (listed under Game, "Other scenes"). */
export type SliderPlace = { view: 'game' } | { view: 'here' } | { view: 'other'; scenes: string[] }

export function sliderPlace(slider: Pick<Slider, 'targets'>, ctx: ViewContext): SliderPlace {
  if (!slider.targets.length) return { view: 'game' }
  const reaches = slider.targets.map((t) => targetReach(t, ctx))
  if (reaches.some((r) => r.reach === 'game')) return { view: 'game' }
  const scenes = [...new Set(reaches.map((r) => (r.reach === 'scene' ? r.scene : null)))]
  if (scenes.some((s) => s === null || s === ctx.scenePath)) return { view: 'here' }
  return { view: 'other', scenes: scenes.filter((s): s is string => !!s) }
}

/** The view a control belongs to now (other scenes' controls are listed in Game). */
export function viewOf(slider: Pick<Slider, 'targets'>, ctx: ViewContext): TuningView {
  return sliderPlace(slider, ctx).view === 'here' ? 'here' : 'game'
}

const ENTITY_TYPES = new Set(['object', 'tag', 'behavior', 'all', 'copies'])

/** Whether a target applies in the open scene (pinned to it, or every scene). */
function inOpenScene(target: Pick<SliderTarget, 'scene'>, ctx: ViewContext): boolean {
  return isEveryScene(target) || !target.scene || target.scene === ctx.scenePath
}

/** The objects of the open scene a control drives (by id). */
export function drivenObjects(slider: Pick<Slider, 'targets'>, ctx: ViewContext): Set<string> {
  const out = new Set<string>()
  if (!ctx.doc) return out
  for (const t of slider.targets) {
    const parsed = parseOn(t.on)
    if (!parsed.ok || !ENTITY_TYPES.has(parsed.on.type) || !inOpenScene(t, ctx)) continue
    for (const e of matchEntities(ctx.doc, parsed.on)) out.add(e.id)
  }
  return out
}

/** Whether a control drives any of these objects of the open scene. */
export function drivesAny(slider: Pick<Slider, 'targets'>, ids: readonly string[], ctx: ViewContext): boolean {
  if (!ids.length) return false
  const driven = drivenObjects(slider, ctx)
  return ids.some((id) => driven.has(id))
}

// --- widening: Here -> Game ---------------------------------------------------------------

/** One answer to "use it across the game for…?". */
export type WidenChoice =
  /** Every copy of the reusable object the object is a copy of. */
  | { kind: 'copies'; file: string; count: number }
  /** Everything with this behavior. */
  | { kind: 'behavior'; name: string; count: number }
  /** Everything with this tag. */
  | { kind: 'tag'; tag: string; count: number }
  /** Everything with this part (every light, every sprite). */
  | { kind: 'all'; component: string; count: number }
  /** The same targets, in every scene (the scene's look, a tag, a behavior). */
  | { kind: 'scenes' }

/** The object a control's object targets are about (the first one in the open scene), or null. */
export function widenSubject(slider: Pick<Slider, 'targets'>, ctx: ViewContext): Entity | null {
  if (!ctx.doc) return null
  for (const t of slider.targets) {
    const parsed = parseOn(t.on)
    if (parsed.ok && parsed.on.type === 'object' && inOpenScene(t, ctx)) {
      const id = parsed.on.id
      const e = ctx.doc.entities.find((x) => x.id === id)
      if (e) return e
    }
  }
  return null
}

const copyFile = (e: Entity): string | null => {
  const link = (e.components as Record<string, unknown>).copyOf as { file?: unknown } | undefined
  return typeof link?.file === 'string' && link.file ? link.file.replaceAll('\\', '/') : null
}

/**
 * The answers that make sense for a control of the Here view, most specific
 * first: every copy of the same reusable object, everything with the
 * behavior whose setting it is (or each behavior the object has), each tag,
 * everything with the part, and "in every scene" for scene-wide targets.
 * Counts are how many objects of the open scene each would drive.
 */
export function widenChoices(slider: Pick<Slider, 'targets'>, ctx: ViewContext): WidenChoice[] {
  const out: WidenChoice[] = []
  const doc = ctx.doc
  const subject = widenSubject(slider, ctx)
  if (subject && doc) {
    const fields = slider.targets.filter((t) => t.on === `object:${subject.id}`).map((t) => entityFieldSegments({ type: 'object', id: subject.id }, t.field))
    const has = (e: Entity) => fields.every((segs) => fieldOn(e, segs))
    const count = (on: ParsedOn) => matchEntities(doc, on).filter(has).length
    const file = copyFile(subject)
    if (file) out.push({ kind: 'copies', file, count: count({ type: 'copies', file }) })
    const behaviors = Object.keys((subject.components.behaviors as Record<string, unknown> | undefined) ?? {})
    // A behavior's setting: that behavior. Other settings: each behavior the object has (at most three).
    const own = [...new Set(fields.filter((segs) => segs[0] === 'behaviors' && segs[1]).map((segs) => segs[1]!))]
    for (const name of (own.length ? own : behaviors).slice(0, 3)) out.push({ kind: 'behavior', name, count: count({ type: 'behavior', name }) })
    const tags = ((subject.components as Record<string, unknown>).tags as string[] | undefined) ?? []
    for (const tag of tags.slice(0, 3)) out.push({ kind: 'tag', tag, count: count({ type: 'tag', tag }) })
    const roots = [...new Set(fields.map((segs) => segs[0] ?? ''))]
    if (roots.length === 1 && (SELECTABLE_COMPONENTS as readonly string[]).includes(roots[0]!) && roots[0] !== 'terrain') out.push({ kind: 'all', component: roots[0]!, count: count({ type: 'all', component: roots[0]! }) })
  }
  // Targets pinned to this scene that mean the same thing elsewhere (its look, a tag, a behavior): every scene.
  const scenewide = slider.targets.some((t) => {
    const parsed = parseOn(t.on)
    return parsed.ok && isSceneTarget(parsed.on) && parsed.on.type !== 'object' && !isEveryScene(t)
  })
  if (scenewide || (subject && out.length === 0 && slider.targets.some((t) => !t.on.startsWith('object:')))) out.push({ kind: 'scenes' })
  return out.filter((c) => c.kind === 'scenes' || c.count > 0)
}

function fieldOn(e: Entity, segs: readonly string[]): boolean {
  const [root, second] = segs
  if (!root) return false
  if (root === 'enabled' || root === 'transform') return true
  if (root === 'behaviors') return !!second && !!(e.components.behaviors as Record<string, unknown> | undefined)?.[second]
  return (e.components as Record<string, unknown>)[root] !== undefined
}

/** The `on` a choice gives targets about the subject object. */
function choiceOn(choice: WidenChoice): string | null {
  switch (choice.kind) {
    case 'copies':
      return `copies:${choice.file}`
    case 'behavior':
      return `behavior:${choice.name}`
    case 'tag':
      return `tag:${choice.tag}`
    case 'all':
      return `all:${choice.component}`
    default:
      return null
  }
}

/** A target as written fresh (the engine records new bases): without base, origin, from. */
function fresh(target: SliderTarget, patch: Partial<SliderTarget>): SliderTarget {
  const next: SliderTarget = { ...target, ...patch }
  delete next.base
  delete next.origin
  delete next.from
  return next
}

/** Same setting, same way of following (duplicates after a rewrite are dropped). */
function targetKey(t: SliderTarget): string {
  return JSON.stringify([t.on, t.field, t.map, t.to ?? null, t.curve ?? null, t.amount ?? null, t.scene ?? null])
}

function dedupe(targets: SliderTarget[]): SliderTarget[] {
  const seen = new Set<string>()
  return targets.filter((t) => {
    const key = targetKey(t)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * The targets of a control used across the game: object targets the chosen
 * group includes (the subject and every object the choice matches) drive that
 * group in every scene; targets pinned to the open scene (its look, a tag, a
 * behavior) apply in every scene. Fields stay as they are. Returns null when
 * nothing would change.
 */
export function widenTargets(slider: Pick<Slider, 'targets'>, choice: WidenChoice, ctx: ViewContext): SliderTarget[] | null {
  const on = choiceOn(choice)
  const doc = ctx.doc
  const parsedOn = on ? parseOn(on) : null
  const groupIds = new Set(parsedOn?.ok && doc ? matchEntities(doc, parsedOn.on).map((e) => e.id) : [])
  let changed = false
  const targets = slider.targets.map((t) => {
    const parsed = parseOn(t.on)
    if (!parsed.ok || !isSceneTarget(parsed.on) || isEveryScene(t) || !inOpenScene(t, ctx)) return t
    if (parsed.on.type === 'object') {
      if (!on || !groupIds.has(parsed.on.id)) return t
      changed = true
      // A behavior's setting written in full ("behaviors.X.p") stays valid with behavior:X.
      return fresh(t, { on, scene: EVERY_SCENE })
    }
    changed = true
    return fresh(t, { scene: EVERY_SCENE })
  })
  return changed ? dedupe(targets).slice(0, MAX_TARGETS) : null
}

// --- narrowing: Game -> Here ----------------------------------------------------------------

/**
 * The targets of a control used only here: with objects selected, targets
 * that drive objects drive just the selected ones the target matches (in the
 * open scene); everything else in a scene (the look, layers, a tag without a
 * selection) is pinned to the open scene. Files (screen filters, materials,
 * other terrains) cannot be narrowed: null when the control has such targets,
 * no scene is open, or nothing would change.
 */
export function narrowTargets(slider: Pick<Slider, 'targets'>, selection: readonly string[], ctx: ViewContext): SliderTarget[] | null {
  const doc = ctx.doc
  const scene = ctx.scenePath
  if (!doc || !scene || !slider.targets.length) return null
  const out: SliderTarget[] = []
  let changed = false
  for (const t of slider.targets) {
    const parsed = parseOn(t.on)
    if (!parsed.ok) return null
    const on = parsed.on
    if (!isSceneTarget(on)) {
      // The open scene's own terrain is already "here".
      if (targetReach(t, ctx).reach === 'scene') {
        out.push(t)
        continue
      }
      return null
    }
    const here = inOpenScene(t, ctx)
    if (ENTITY_TYPES.has(on.type) && on.type !== 'object' && selection.length && here) {
      const picked = matchEntities(doc, on).filter((e) => selection.includes(e.id))
      if (picked.length) {
        const segs = entityFieldSegments(on, t.field)
        for (const e of picked) out.push(fresh(t, { on: `object:${e.id}`, field: segs.join('.'), scene }))
        changed = true
        continue
      }
    }
    if (isEveryScene(t) || !t.scene) {
      out.push(fresh(t, { scene }))
      changed = true
      continue
    }
    out.push(t)
  }
  return changed ? dedupe(out).slice(0, MAX_TARGETS) : null
}

/** Whether "Only here" can apply to a control (it has targets, and they are all in scenes). */
export function canNarrow(slider: Pick<Slider, 'targets'>, ctx: ViewContext): boolean {
  return narrowTargets(slider, [], ctx) !== null
}

/**
 * The 2D kit's catalogue: every item, how it is named, its sprite sheets
 * (built on first use and kept) and its reusable object.
 *
 *   sprite value     builtin:kit/<look>/<view>/<id>        builtin:kit/rich/top/oak
 *   object (full)    2D kit/<look>/<view>/<id>.object.json  copied into the project on first use
 *   object (short)   2D kit/<id>                            the scene's view (by gravity) and look
 *
 * Looks: classic (16 px per meter), rich (32); views: top (3/4 top-down), side.
 */
import type { Entity } from '../scene'
import type { ObjectDoc } from '../objects/format'
import { buildKitSheet, facingsOf, type KitCollider, type KitItemDef, type KitSheet, type KitCategory, KIT_CATEGORIES } from './item'
import { KIT_LOOK_IDS, KIT_LOOKS, KIT_TOP_PITCH, KIT_VIEWS, isKitLook, isKitView, type KitLookId, type KitView } from './looks'
import { intersect, type Shape, type Vec3 } from './shapes'
import { NATURE } from './items/nature'
import { VILLAGE } from './items/village'
import { INDOOR } from './items/indoor'
import { ITEMS } from './items/pickups'
import { PLATFORMER } from './items/platformer'
import { CHARACTERS } from './items/characters'
import { CAMP } from './items/camp'
import { kitGameplay } from '../gameplay/kit-defaults'
import { KIT2D_ART_VERSION, fromSheetData, obtainSheet, toSheetData, type KitSheetData } from './sheet-cache'
import { onPaletteChange, paletteKey } from './palette'

export const KIT2D_SPRITE_PREFIX = 'builtin:kit/'
/** Virtual folder of 2D kit objects (Assets shows it like "Starter kit"). */
export const KIT2D_PREFIX = '2D kit/'
/** Where a 2D kit object is copied in a project when first used. */
export const KIT2D_DIR = 'assets/objects/kit2d'

export const KIT2D_ITEMS: readonly KitItemDef[] = [...NATURE, ...VILLAGE, ...CAMP, ...INDOOR, ...ITEMS, ...PLATFORMER, ...CHARACTERS]

const BY_ID = new Map(KIT2D_ITEMS.map((d) => [d.id, d]))

export function kit2dItem(id: string): KitItemDef | null {
  return BY_ID.get(id) ?? null
}

/** Views an item is drawn for. */
export function itemViews(def: KitItemDef): readonly KitView[] {
  return def.views ?? KIT_VIEWS
}

export { KIT_CATEGORIES, KIT_LOOK_IDS, KIT_VIEWS }
export type { KitCategory, KitLookId, KitView }

// --- names ------------------------------------------------------------------------------------

export interface KitRef {
  look: KitLookId
  view: KitView
  id: string
  /** Characters: draw the diagonals too (top view; `?directions=8` on the sprite value). Default 4. */
  directions?: 4 | 8
}

/** The item definition for a reference, with its directions applied (characters drawn in 8). */
export function kitItemFor(ref: KitRef): KitItemDef | undefined {
  const def = BY_ID.get(ref.id)
  if (!def || !def.facings || !ref.directions) return def
  return { ...def, facings: ref.directions === 8 ? 'eight' : 'four' }
}

export function kitSpriteValue(ref: KitRef): string {
  return `${KIT2D_SPRITE_PREFIX}${ref.look}/${ref.view}/${ref.id}${ref.directions === 8 ? '?directions=8' : ''}`
}

/** Parses `builtin:kit/<look>/<view>/<id>[?directions=8]`; null when it is not a kit sprite (or names nothing). */
export function parseKitSprite(value: string): KitRef | null {
  if (!value.startsWith(KIT2D_SPRITE_PREFIX)) return null
  const [path = '', query] = value.slice(KIT2D_SPRITE_PREFIX.length).split('?')
  const [look, view, id, ...rest] = path.split('/')
  if (rest.length || !look || !view || !id || !isKitLook(look) || !isKitView(view)) return null
  const def = BY_ID.get(id)
  if (!def || !itemViews(def).includes(view)) return null
  if (query) {
    const m = /^directions=(4|8)$/.exec(query)
    if (!m || !def.facings) return null
    return m[1] === '8' ? { look, view, id, directions: 8 } : { look, view, id }
  }
  return { look, view, id }
}

export function isKitSpriteValue(value: string): boolean {
  return parseKitSprite(value) !== null
}

/** Why a kit sprite value is wrong, for messages (null when it is fine or not a kit value). */
export function kitSpriteProblem(value: string): string | null {
  if (!value.startsWith(KIT2D_SPRITE_PREFIX)) return null
  const [path = '', query] = value.slice(KIT2D_SPRITE_PREFIX.length).split('?')
  const [look, view, id] = path.split('/')
  if (!look || !isKitLook(look)) return `"${value}": the look must be ${KIT_LOOK_IDS.join(' or ')} (builtin:kit/<look>/<view>/<id>).`
  if (!view || !isKitView(view)) return `"${value}": the view must be top or side.`
  const def = id ? BY_ID.get(id) : undefined
  if (!def) return `"${value}": no 2D kit item "${id ?? ''}". engine_reference("kit2d") lists them.`
  if (!itemViews(def).includes(view)) return `"${value}": ${def.name} is drawn for the ${itemViews(def).join(' view and ')} view only.`
  if (query && !def.facings) return `"${value}": ${def.name} has no facings; only characters take ?directions=8.`
  if (query && !/^directions=(4|8)$/.test(query)) return `"${value}": the only option is ?directions=8 (characters drawn with diagonals).`
  return null
}

export function kitObjectPath(ref: KitRef): string {
  return `${KIT2D_PREFIX}${ref.look}/${ref.view}/${ref.id}.object.json`
}

export function isKit2dPath(path: string): boolean {
  return path.startsWith(KIT2D_PREFIX)
}

/** Parses a full or short kit object path. Short paths ("2D kit/oak") take `fallback` look and view. */
export function parseKitObjectPath(path: string, fallback?: { look: KitLookId; view: KitView }): KitRef | null {
  if (!isKit2dPath(path)) return null
  const rest = path.slice(KIT2D_PREFIX.length).replace(/\.object\.json$/i, '')
  const parts = rest.split('/')
  let ref: KitRef | null = null
  if (parts.length === 3 && isKitLook(parts[0]!) && isKitView(parts[1]!)) ref = { look: parts[0], view: parts[1], id: parts[2]! }
  else if (parts.length === 1 && fallback) ref = { ...fallback, id: parts[0]! }
  if (!ref) return null
  const def = BY_ID.get(ref.id)
  if (!def) return null
  if (!itemViews(def).includes(ref.view)) ref = { ...ref, view: itemViews(def)[0]! }
  return ref
}

/** Where a kit object is copied in a project: assets/objects/kit2d/rich-top/oak.object.json. */
export function kit2dProjectPath(ref: KitRef): string {
  return `${KIT2D_DIR}/${ref.look}-${ref.view}/${ref.id}.object.json`
}

// --- sheets -----------------------------------------------------------------------------------

const SHEETS = new Map<string, KitSheet>()
const PENDING = new Map<string, Promise<KitSheet>>()

/** Cache key of a kit sheet: its sprite value, and the game palette it is drawn in (kit2d/palette.ts). */
function sheetKey(ref: KitRef): string {
  const palette = paletteKey()
  return palette ? `${kitSpriteValue(ref)}#${palette}` : kitSpriteValue(ref)
}

// Sheets of another palette are never asked for again once it changed.
onPaletteChange(() => {
  SHEETS.clear()
})

/** The sheet of a kit sprite (built now if needed; characters take a second or two). */
export function kitSheet(ref: KitRef): KitSheet {
  const key = sheetKey(ref)
  let sheet = SHEETS.get(key)
  if (!sheet) {
    sheet = buildKitSheet(kitItemFor(ref)!, ref.look, ref.view)
    SHEETS.set(key, sheet)
  }
  return sheet
}

/** Already-rendered built-ins only. Transfer fresh copies so the editor keeps its pixels. */
export interface KitPreview {
  version: number
  palette: string
  sheets: Map<string, KitSheetData>
}

export function kitPreview(entities: readonly Entity[], budget = 24 * 1024 * 1024): KitPreview | null {
  const sheets = new Map<string, KitSheetData>()
  for (const e of entities) {
    const value = e.components.sprite?.image
    if (!value || sheets.has(value)) continue
    const ref = parseKitSprite(value)
    const sheet = ref && cachedKitSheet(ref)
    if (!sheet) continue
    const bytes = sheet.image.data.byteLength + sheet.normal.data.byteLength
    if (bytes > budget) continue
    budget -= bytes
    sheets.set(value, toSheetData(sheet))
  }
  return sheets.size ? { version: KIT2D_ART_VERSION, palette: paletteKey(), sheets } : null
}

/** Use the editor's work only after reading the project's own palette. Misses load as usual. */
export function useKitPreview(preview: KitPreview): void {
  if (preview.version !== KIT2D_ART_VERSION || preview.palette !== paletteKey()) return
  for (const [value, sheet] of preview.sheets) {
    const ref = parseKitSprite(value)
    if (ref && !cachedKitSheet(ref)) SHEETS.set(sheetKey(ref), fromSheetData(sheet))
  }
}

/** A sheet already built, or null. */
export function cachedKitSheet(ref: KitRef): KitSheet | null {
  return SHEETS.get(sheetKey(ref)) ?? null
}

/**
 * The sheet, built after the current task yields so a page keeps drawing
 * while several items are made (one item at a time).
 */
export function kitSheetAsync(ref: KitRef): Promise<KitSheet> {
  const key = sheetKey(ref)
  const done = SHEETS.get(key)
  if (done) return Promise.resolve(done)
  let pending = PENDING.get(key)
  if (!pending) {
    // One sheet at a time: kept from an earlier session, built by the host's worker, or in short slices here.
    const previous = [...PENDING.values()].pop() ?? Promise.resolve(null)
    pending = previous
      .catch(() => null)
      .then(() => obtainSheet(kitSpriteValue(ref), kitItemFor(ref)!, ref.look, ref.view))
      .then((sheet) => {
        // Drawn in the palette that was active when it was asked for: kept only if that is still the one.
        if (sheetKey(ref) === key) SHEETS.set(key, sheet)
        return sheet
      })
      .finally(() => PENDING.delete(key))
    PENDING.set(key, pending)
  }
  return pending
}

/** A still of the item (one frame; for thumbnails and contact sheets): much faster than a whole character. */
export function kitStill(ref: KitRef): KitSheet {
  const def = BY_ID.get(ref.id)!
  if (!def.anims && !def.facings) return kitSheet(ref)
  const key = `${sheetKey(ref)}#still`
  let sheet = SHEETS.get(key) ?? SHEETS.get(sheetKey(ref))
  if (!sheet) {
    const still = def.still && def.anims?.[def.still] ? def.still : Object.keys(def.anims ?? {})[0]
    const one: KitItemDef = {
      ...def,
      facings: undefined,
      anims: undefined,
      model: (c) => def.model({ ...c, anim: still ?? '', frame: 0, t: 0 }).map((s) => s),
    }
    if (def.facings && ref.view === 'side') {
      // Side view faces right.
      const yaw = facingsOf(def, 'side')[0]!.yaw
      one.model = (c) => turnY(def.model({ ...c, anim: still ?? '', frame: 0, t: 0 }), yaw)
    }
    sheet = buildKitSheet(one, ref.look, ref.view)
    SHEETS.set(key, sheet)
  }
  return sheet
}

function turnY(shapes: Shape[], yaw: number): Shape[] {
  const a = (yaw * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const rot = (v: Vec3): Vec3 => [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]
  return shapes.map((sh) => {
    const R = sh.R
    const out = new Float64Array(9)
    for (let col = 0; col < 3; col++) {
      out[col] = c * R[col]! + s * R[6 + col]!
      out[3 + col] = R[3 + col]!
      out[6 + col] = -s * R[col]! + c * R[6 + col]!
    }
    return { ...sh, p: rot(sh.p), bc: rot(sh.bc), R: out }
  })
}

// --- size, collision, sorting -----------------------------------------------------------------

/** Ground-plane depth (model z) shown as one meter of the map in the top view. */
const TOP_DEPTH_TO_Y = Math.tan((KIT_TOP_PITCH * Math.PI) / 180)

export interface KitFacts {
  /** Size of the art in meters (width, height on screen). */
  size: [number, number]
  /** Collision in meters relative to the feet, or null. */
  collider: KitCollider | null
  sort: 'feet' | 'flat'
  sortOffset: number
}

/** Where an item stands on the ground (meters, x and model z), from a slice of its model up to 0.35 m. */
function footprint(def: KitItemDef, ref: KitRef): { x0: number; x1: number; z0: number; z1: number } | null {
  const still = def.still && def.anims?.[def.still] ? def.still : Object.keys(def.anims ?? {})[0] ?? ''
  const shapes = def.model({ view: ref.view, look: ref.look, anim: still, frame: 0, t: 0 })
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  const step = 0.05
  const span = 6
  for (let x = -span; x <= span; x += step) {
    for (let z = -span * 1.5; z <= 1; z += step) {
      // Something solid between 0.02 and 0.35 m at (x, z)?
      const o: Vec3 = [x, 0.35, z]
      let hit = false
      for (const s of shapes) {
        const h = intersect(s, o, [0, -1, 0], 0, 0.33)
        if (h) {
          hit = true
          break
        }
      }
      if (!hit) continue
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      z0 = Math.min(z0, z)
      z1 = Math.max(z1, z)
    }
  }
  return Number.isFinite(x0) ? { x0: x0 - step / 2, x1: x1 + step / 2, z0: z0 - step / 2, z1: z1 + step / 2 } : null
}

const FACTS = new Map<string, KitFacts>()

/** Size, collision and draw-order settings of an item in a look and view. */
export function kitFacts(ref: KitRef): KitFacts {
  const key = kitSpriteValue(ref)
  const hit = FACTS.get(key)
  if (hit) return hit
  const def = BY_ID.get(ref.id)!
  const still = kitStill(ref)
  const ppu = KIT_LOOKS[ref.look].pixelsPerUnit
  const size: [number, number] = [round(still.frame.width / ppu), round(still.frame.height / ppu)]
  const rule = typeof def.collide === 'object' ? def.collide[ref.view] ?? (ref.view === 'top' ? 'base' : 'body') : def.collide ?? (ref.view === 'top' ? 'base' : 'body')
  let collider: KitCollider | null = null
  if (typeof rule === 'object') collider = rule
  else if (rule === 'body') {
    // The drawn shape: from the frame's bounds around the feet.
    const left = still.frame.ox / ppu
    const top = still.frame.oy / ppu
    const w = (still.frame.width - 2) / ppu
    const h = (still.frame.height - 2) / ppu
    collider = { shape: 'box', size: [round(w * 0.92), round(h * 0.94)], offset: [round(-left + 1 / ppu + w / 2), round(top - 1 / ppu - h / 2)] }
  } else if (rule === 'base') {
    const fp = footprint(def, ref)
    if (fp) {
      const w = fp.x1 - fp.x0
      const y0 = -fp.z1 * TOP_DEPTH_TO_Y
      const y1 = -fp.z0 * TOP_DEPTH_TO_Y
      const h = Math.max(0.12, y1 - y0)
      const round_ = w < 0.9 && h < 0.9 && Math.abs(w - h / TOP_DEPTH_TO_Y) < 0.25
      collider = { shape: round_ ? 'capsule' : 'box', size: [round(w), round(h)], offset: [round((fp.x0 + fp.x1) / 2), round(y0 + h / 2)] }
    }
  }
  // Nothing solid low enough to find (a thin door panel, a chest on feet): a box over the frame's lower part.
  if (!collider && rule === 'base') collider = frameBase(still, ppu, ref.view)
  const facts: KitFacts = { size, collider, sort: def.flat ? 'flat' : 'feet', sortOffset: def.sortOffset ?? 0 }
  FACTS.set(key, facts)
  return facts
}

const round = (v: number) => Math.round(v * 100) / 100

/** A box from the drawn frame: its lower part in the top view (where the thing stands), all of it from the side. */
function frameBase(still: KitSheet, ppu: number, view: KitView): KitCollider {
  const { width, height, ox, oy } = still.frame
  const w = Math.max(0.2, ((width - 2) / ppu) * 0.85)
  const cx = (width / 2 - ox) / ppu
  if (view === 'side') {
    const h = Math.max(0.2, (oy - 1) / ppu)
    return { shape: 'box', size: [round(w), round(h * 0.94)], offset: [round(cx), round(h / 2)] }
  }
  const bottom = Math.max(-(height - oy) / ppu, -0.25)
  const h = Math.max(0.25, Math.min(0.8, (height / ppu) * 0.45))
  return { shape: 'box', size: [round(w), round(h)], offset: [round(cx), round(bottom + h / 2)] }
}

// --- reusable objects -------------------------------------------------------------------------

/** The kit item as a reusable object: its sprite, collision at its feet, draw order and light. */
export function kit2dDoc(ref: KitRef): ObjectDoc {
  const def = BY_ID.get(ref.id)!
  const facts = kitFacts(ref)
  const rootId = ref.id
  const still = def.still && def.anims?.[def.still] ? def.still : ''
  const sprite: Record<string, unknown> = {
    image: kitSpriteValue(ref),
    frame: 0,
    animation: still,
    autoplay: true,
    speed: 1,
    color: '#ffffff',
    opacity: 1,
    flipX: false,
    flipY: false,
    order: 0,
    lit: false,
    billboard: 'none',
  }
  if (def.facings && ref.view === 'top') sprite.direction = 'down'
  if (def.facings && ref.view === 'side') sprite.direction = 'right'
  if (facts.sort === 'flat') sprite.sort = 'flat'
  if (facts.sortOffset) sprite.sortOffset = facts.sortOffset
  // Fire keeps its brightness under 2D light; the halo stays faint so it does not wash over the whole sprite.
  if (def.glow) sprite.glow = { light: def.light ? 0 : 1, radius: 2, color: 'auto', halo: 0.25 }
  const components: Record<string, unknown> = { sprite }
  if (facts.collider) {
    const c = facts.collider
    components.collider = { shape: c.shape === 'circle' ? 'sphere' : c.shape, size: [c.size[0], c.size[1], 1], offset: [c.offset[0], c.offset[1], 0], friction: 0.5, bounciness: 0, trigger: false }
  }
  // Gameplay: what the Gameplay kit gives this item so it works on Play (a coin is picked up, a slime chases...).
  const play = kitGameplay(def.id, def.tags)
  if (play) {
    components.behaviors = play.behaviors
    if (play.body) components.body = { kind: play.body.kind, mass: 1, gravityScale: 0, linearDamping: 0 }
    if (play.collider?.solid && !components.collider) {
      // Used with interact or blocking (a door, a chest, a lever, a sign, a villager): it must have a shape the player's interact touches.
      const c = frameBase(kitStill(ref), KIT_LOOKS[ref.look].pixelsPerUnit, ref.view)
      components.collider = { shape: 'box', size: [c.size[0], c.size[1], 1], offset: [c.offset[0], c.offset[1], 0], friction: 0.5, bounciness: 0, trigger: false }
    }
    if (play.collider?.trigger && play.collider.whole && !components.collider) {
      // Used from anywhere in front of it (an exit door): the shape covers the drawn thing.
      const c = frameBase(kitStill(ref), KIT_LOOKS[ref.look].pixelsPerUnit, 'side')
      components.collider = { shape: 'box', size: [c.size[0], c.size[1], 1], offset: [c.offset[0], c.offset[1], 0], friction: 0.5, bounciness: 0, trigger: false }
    }
    if (play.collider?.trigger) {
      // Things walked into need a shape to be walked into, even when they block nothing.
      const c = (components.collider as { size?: number[] } | undefined) ?? { shape: 'sphere', size: [Math.min(0.6, facts.size[0]), Math.min(0.6, facts.size[0]), 1], offset: [0, ref.view === 'top' ? 0.2 : Math.min(0.6, facts.size[1] / 2), 0], friction: 0.5, bounciness: 0 }
      components.collider = { ...c, trigger: true }
    }
    if (play.tags?.length) components.tags = play.tags
  }
  const entities: Entity[] = [{ id: rootId, name: def.name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components } as unknown as Entity]
  if (def.light) {
    entities.push({
      id: 'light',
      name: 'Light',
      parent: rootId,
      enabled: true,
      transform: { position: [0, def.light.height, 0.5], rotation: [0, 0, 0], scale: [1, 1, 1] },
      components: { light: { kind: 'point', color: def.light.color, intensity: def.light.intensity, range: def.light.range } },
    } as unknown as Entity)
  }
  return {
    format: 'foliage.object',
    version: 1,
    id: `obj_kit2d_${ref.look}_${ref.view}_${ref.id.replaceAll('-', '_')}`,
    name: def.name,
    description: def.description ?? `${def.name} from the 2D kit (${KIT_LOOKS[ref.look].label}, ${ref.view === 'top' ? 'top-down' : 'side view'}).`,
    entities,
  } as ObjectDoc
}

const DOCS = new Map<string, ObjectDoc>()

// --- short paths ("2D kit/oak") ---------------------------------------------------------------

let defaults: { look: KitLookId; view: KitView } = { look: 'rich', view: 'top' }

/**
 * The look and view short kit paths ("2D kit/oak") take: the editor sets them
 * from the open scene, the game from the scene it loads (view by gravity, the
 * look the scene already uses, else rich).
 */
export function setKit2dDefaults(next: { look: KitLookId; view: KitView }): void {
  defaults = next
}

export function kit2dDefaults(): { look: KitLookId; view: KitView } {
  return defaultsSource?.() ?? defaults
}

let defaultsSource: (() => { look: KitLookId; view: KitView } | null) | null = null

/** The host's live defaults (the editor: the open scene's look and view, read when asked); null falls back to the set ones. */
export function setKit2dDefaultsSource(source: (() => { look: KitLookId; view: KitView } | null) | null): void {
  defaultsSource = source
}

let tilemapLookOf: ((file: string) => KitLookId | null) | null = null

/** How the host reads a tilemap file's look (the editor: its open maps). Shared code cannot load files. */
export function setKitTilemapLook(read: ((file: string) => KitLookId | null) | null): void {
  tilemapLookOf = read
}

function tilemapLook(component: unknown): KitLookId | null {
  const file = (component as { file?: unknown } | undefined)?.file
  return typeof file === 'string' && file && tilemapLookOf ? tilemapLookOf(file) : null
}

/** The look of the scene's tilemap (its tiles' resolution), or null when it has none (or it is not loaded). */
export function sceneTilemapLook(entities: readonly { components: Record<string, unknown> }[]): KitLookId | null {
  for (const e of entities) {
    const look = tilemapLook(e.components.tilemap)
    if (look) return look
  }
  return null
}

/** Defaults for a scene: its view by gravity and the look it already uses. */
export function kit2dDefaultsFor(scene: { gravity: readonly number[]; entities: readonly { components: Record<string, unknown> }[] }): { look: KitLookId; view: KitView } {
  return { look: lookOfScene(scene.entities), view: viewForGravity(scene.gravity) }
}

/** The full kit path of a short or full one ("2D kit/oak" -> "2D kit/rich/top/oak.object.json"), or null when it names nothing. */
export function canonicalKitPath(path: string): string | null {
  const ref = parseKitObjectPath(path, defaults)
  return ref ? kitObjectPath(ref) : null
}

/** The object at a virtual 2D kit path (full form, or short with the current defaults), or null. */
export function kit2dDocAt(path: string): ObjectDoc | null {
  const ref = parseKitObjectPath(path, defaults)
  if (!ref) return null
  const key = kitObjectPath(ref)
  let doc = DOCS.get(key)
  if (!doc) {
    doc = kit2dDoc(ref)
    DOCS.set(key, doc)
  }
  return doc
}

/** The view a 2D scene's kit items take: top-down when nothing falls, else side. */
export function viewForGravity(gravity: readonly number[]): KitView {
  return Math.abs(gravity[0] ?? 0) < 1e-6 && Math.abs(gravity[1] ?? 0) < 1e-6 ? 'top' : 'side'
}

/** The look a scene already uses (its kit sprites and copies), else rich. */
export function lookOfScene(entities: readonly { components: Record<string, unknown> }[]): KitLookId {
  // A tilemap sets the scene's resolution: kit art matches it. Then kit things already there.
  const tiles = sceneTilemapLook(entities)
  if (tiles) return tiles
  for (const e of entities) {
    const sprite = e.components.sprite as { image?: string } | undefined
    const ref = sprite?.image ? parseKitSprite(sprite.image) : null
    if (ref) return ref.look
    const copy = e.components.copyOf as { file?: string } | undefined
    const m = copy?.file?.match(/kit2d\/(classic|rich)-|2D kit\/(classic|rich)\//)
    if (m) return (m[1] ?? m[2]) as KitLookId
  }
  return 'rich'
}

/** Items for a view, in catalogue order. */
export function itemsForView(view: KitView): KitItemDef[] {
  return KIT2D_ITEMS.filter((d) => itemViews(d).includes(view))
}

// --- getting a scene ready for kit art ----------------------------------------------------------

/** The 2D template camera's own values: a camera still at these was not set by hand. */
const TEMPLATE_CAMERA = { pixelsPerUnit: 16, orthoSize: 5.625 }

interface SceneLike {
  mode?: string
  gravity: readonly number[]
  sort2d?: string
  tilemap?: unknown
  entities: readonly { id: string; components: Record<string, unknown> }[]
}

export interface KitScenePlan {
  /** Turn on sorting by where things stand (top-down scenes). */
  sort: boolean
  /** The camera to set to the look's pixels per unit (and view size), when it is still the template's. */
  camera: { id: string; pixelsPerUnit: number; orthoSize: number } | null
}

/**
 * What a 2D scene needs before kit art in a look goes into it: top-down
 * scenes sort by where things stand, and a camera still at the template's
 * values takes the look's pixels per unit (so pixel-perfect art is drawn
 * at its size: rich art at 16 px per unit would look half size). Cameras set
 * by hand, and scenes with a tile map (which sets the camera itself), keep theirs.
 */
export function kitScenePlan(doc: SceneLike, look: KitLookId): KitScenePlan {
  const sort = viewForGravity(doc.gravity) === 'top' && doc.sort2d !== 'feet'
  let camera: KitScenePlan['camera'] = null
  const hasTilemap = doc.entities.some((e) => 'tilemap' in e.components)
  const cam = doc.entities.find((e) => e.components.camera)
  const c = cam?.components.camera as { pixelsPerUnit?: number; orthoSize?: number; projection?: string } | undefined
  const ppu = KIT_LOOKS[look].pixelsPerUnit
  if (!hasTilemap && cam && c && c.pixelsPerUnit === TEMPLATE_CAMERA.pixelsPerUnit && Math.abs((c.orthoSize ?? 0) - TEMPLATE_CAMERA.orthoSize) < 1e-6 && ppu !== c.pixelsPerUnit) {
    camera = { id: cam.id, pixelsPerUnit: ppu, orthoSize: look === 'rich' ? 6 : TEMPLATE_CAMERA.orthoSize }
  }
  return { sort, camera }
}

export function applyKitScenePlan<T extends SceneLike>(doc: T, plan: KitScenePlan): T {
  let next = plan.sort ? { ...doc, sort2d: 'feet' } : doc
  if (plan.camera) {
    const cam = plan.camera
    next = { ...next, entities: next.entities.map((e) => (e.id === cam.id ? { ...e, components: { ...e.components, camera: { ...(e.components.camera as object), pixelsPerUnit: cam.pixelsPerUnit, orthoSize: cam.orthoSize } } } : e)) }
  }
  return next
}

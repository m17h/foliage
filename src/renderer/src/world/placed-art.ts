/**
 * How art dropped or placed from Assets lands in a scene (pure, unit tested),
 * shared by the editor viewport and the paused game (they both place through
 * `ViewportEngine.placeAssets` and `world/drop-actions.ts`):
 *
 *   pixel scale     a scene whose camera is pixel perfect has a pixel scale (its
 *                   `pixelsPerUnit`): a plain image placed there becomes a sprite at
 *                   that scale with hard pixel edges (through a sprite sheet next to
 *                   the image), so an 80 x 16 image at 16 px per unit is 5 x 1 m
 *   sprite sheet    an image with a sheet beside it (`gem.png` + `gem.sprite.json`)
 *                   is placed as the sheet (its frames, animations and pivot)
 *   replacing       Alt-dropping an image on a sprite keeps its pixel scale when both
 *                   are pixel art at the scene's scale (crisp, like the rest of the
 *                   level); otherwise it keeps the object's size along its longer side
 *   collision       like Shapes from the Add menu, placed things are solid when that
 *                   is what a non-developer expects: models in 3D (the exact visible
 *                   shape), solid-looking images in 2D platformer scenes (matching the
 *                   image). Backdrops, scenery layers, art on another layer than the
 *                   player's, animated sheets (characters, pickups, torches), sparse
 *                   art (plants) and pickup or decoration names stay walk-through.
 *                   The guess is never silent: the note after a drop says it and its
 *                   reason, with one click to change it ("Ledge is solid · Make it
 *                   scenery", world/art-guess.ts), and that choice is remembered for
 *                   the file (world/art-choices.ts) and wins next time.
 */
import { entityLayers, sceneLayers } from '@shared/layers2d/ops'
import { isSceneryLayer, looksLikePlayer } from '@shared/layers2d/scenery'
import { GROUND_WALKERS } from '@shared/placement'
import { ColliderComponentSchema, type ColliderComponent, type Entity, type SceneDoc, type Vec3 } from '@shared/scene'
import { SpriteSheetSchema, type SpriteSheet } from '@shared/sprite'

// --- pixel scale ------------------------------------------------------------------------------

type CameraLike = { projection?: string; orthoSize?: number; pixelPerfect?: boolean; pixelsPerUnit?: number }

const cameraOf = (e: Entity): CameraLike | undefined => e.components.camera as CameraLike | undefined

/** The pixel-perfect camera that sets the scene's pixel scale (enabled ones first), or null. */
function pixelCamera(doc: Pick<SceneDoc, 'entities'>): CameraLike | null {
  const cameras = doc.entities.filter((e) => cameraOf(e)?.pixelPerfect === true && (cameraOf(e)?.pixelsPerUnit ?? 16) > 0)
  const pick = cameras.find((e) => e.enabled !== false) ?? cameras[0]
  return pick ? cameraOf(pick)! : null
}

/** Art pixels per world unit of a scene with a pixel scale (a pixel-perfect camera), or null. */
export function scenePixelsPerUnit(doc: Pick<SceneDoc, 'entities'> | null | undefined): number | null {
  if (!doc) return null
  const camera = pixelCamera(doc)
  return camera ? (camera.pixelsPerUnit ?? 16) : null
}

/**
 * Pixel art is sized in whole steps (1×, 2×, 3×…) so every art pixel stays the same size on screen: the
 * scale step for these objects (all sprites, in a scene with a pixel scale), or null (any scale).
 */
export function pixelArtScaleStep(doc: Pick<SceneDoc, 'entities'> | null | undefined, ids: readonly string[]): number | null {
  if (!doc || !ids.length || scenePixelsPerUnit(doc) === null) return null
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  return ids.every((id) => byId.get(id)?.components.sprite) ? 1 : null
}

/** How tall the view is in world units (the scene's main orthographic camera; 10 without one). */
export function viewHeight(doc: Pick<SceneDoc, 'entities'>): number {
  const camera = pixelCamera(doc) ?? doc.entities.map(cameraOf).find((c) => c?.projection === 'orthographic')
  return 2 * (camera?.orthoSize ?? 5)
}

/**
 * Whether an image `heightPx` tall is pixel art at the scene's scale: anything up to four views tall
 * (pixel-art skies and backdrops are one or two). A photo or painting far taller keeps the plain
 * placement instead of becoming a sprite dozens of meters tall.
 */
export function fitsPixelScale(heightPx: number, doc: Pick<SceneDoc, 'entities'>, pixelsPerUnit: number): boolean {
  return heightPx > 0 && heightPx / pixelsPerUnit <= viewHeight(doc) * 4
}

/** A sheet showing a whole image at the scene's pixel scale, with hard pixel edges. */
export function pixelSheetFor(imageRelative: string, pixelsPerUnit: number): SpriteSheet {
  return SpriteSheetSchema.parse({ image: imageRelative, pixelsPerUnit, filter: 'pixel', pivot: [0.5, 0.5] })
}

// --- replacing an image -------------------------------------------------------------------------

/** A sprite's frame as placed: world size at scale 1, its sheet's pixel scale and filter. */
export interface SpriteMeasure {
  width: number
  height: number
  pixelsPerUnit: number
  filter: 'smooth' | 'pixel'
  animated: boolean
}

/** Replacing keeps the pixel scale: the scene has one and both images are pixel art at it. */
export function keepsPixelScale(before: SpriteMeasure | null, after: SpriteMeasure | null, scenePixels: number | null): boolean {
  return scenePixels !== null && !!before && !!after && after.filter === 'pixel' && same(after.pixelsPerUnit, scenePixels) && same(before.pixelsPerUnit, scenePixels)
}

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6
const tidy = (n: number) => Math.round(n * 1e4) / 1e4

/**
 * The scale that keeps a replaced sprite as big as it was along its longer side (a wide platform keeps
 * its width, a tall character its height; the image is never stretched). Null: keep the scale as it is
 * (the pixel scale is kept, sizes are unknown, or nothing changes).
 */
export function keptSpriteScale(before: SpriteMeasure | null, after: SpriteMeasure | null, scale: Vec3, scenePixels: number | null): Vec3 | null {
  if (!before || !after || keepsPixelScale(before, after, scenePixels)) return null
  const wide = before.width >= before.height
  const was = wide ? before.width : before.height
  const now = wide ? after.width : after.height
  const factor = was / now
  if (!(was > 0) || !(now > 0) || !Number.isFinite(factor) || Math.abs(factor - 1) < 1e-4) return null
  return [tidy(scale[0] * factor), tidy(scale[1] * factor), scale[2]]
}

// --- collision ------------------------------------------------------------------------------------

/** Behaviors that make an object a character moved through physics. */
const CHARACTER_BEHAVIORS: ReadonlySet<string> = new Set([...GROUND_WALKERS, 'TopDownCharacter'])

/** Whether something in the scene is a physics character (a built-in one, or a kinematic body with a solid collider moved by a behavior). */
export function hasPhysicsCharacter(doc: Pick<SceneDoc, 'entities'>): boolean {
  return doc.entities.some((e) => {
    const behaviors = Object.keys((e.components.behaviors ?? {}) as Record<string, unknown>)
    if (behaviors.some((b) => CHARACTER_BEHAVIORS.has(b))) return true
    const body = e.components.body as { kind?: string } | undefined
    const collider = e.components.collider as { trigger?: boolean } | undefined
    return body?.kind === 'kinematic' && !!collider && !collider.trigger && behaviors.length > 0
  })
}

/** A 2D scene where things fall (side view): what stands there needs ground and platforms. Top-down scenes have no gravity. */
export function isPlatformerScene(doc: Pick<SceneDoc, 'mode' | 'gravity'>): boolean {
  const g = doc.gravity ?? [0, -9.81, 0]
  return doc.mode === '2d' && Math.abs(g[1] ?? 0) > 1e-6
}

const plural = (words: string[]) => new Set(words.flatMap((w) => [w, `${w}s`]))

/** Words in a name that mean "picked up, not stood on" (2D and 3D). */
const PICKUP_WORDS = plural(['coin', 'gem', 'key', 'heart', 'star', 'pickup', 'item', 'potion', 'collectible', 'ring', 'orb', 'crystal', 'diamond', 'jewel', 'treasure', 'powerup'])

/** Words that mean "small growth or an effect": walk-through in 3D too. */
const SOFT_WORDS = plural(['grass', 'flower', 'weed', 'fern', 'cloud', 'fx', 'effect', 'particle', 'spark', 'smoke', 'fire', 'fog', 'mist', 'rain', 'snow'])

/** In 2D, also characters, plants, light and scenery: things drawn in front of or behind where you walk. */
const SCENERY_2D_WORDS = plural([
  'hero', 'player', 'enemy', 'character', 'npc', 'monster', 'slime', 'bat',
  'bush', 'plant', 'vine', 'tree', 'leaf', 'mushroom',
  'sky', 'background', 'backdrop', 'bg', 'parallax', 'hill', 'mountain', 'decor', 'deco', 'decoration',
  'torch', 'lamp', 'lantern', 'light', 'glow', 'wisp', 'water',
  'icon', 'ui', 'button', 'cursor', 'arrow', 'bullet', 'projectile', 'shadow', 'sign',
])

const wordsOf = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean)

/**
 * Whether a name says the thing is walked through rather than stood on: "Gold Coin 2", "Grass tuft" (and in
 * 2D "Big Tree", "Hero"); "Stone Platform", "House" are not. Splits on non-letters and camel case.
 */
export function walkThroughName(name: string, flat = true): boolean {
  return wordsOf(name).some((w) => PICKUP_WORDS.has(w) || SOFT_WORDS.has(w) || (flat && SCENERY_2D_WORDS.has(w)))
}

/** A dropped image: its name, size in world units (with scale), and what is known of its art. */
export interface PlacedSprite {
  name: string
  width: number
  height: number
  /** The sheet has animations (characters, pickups, torches move). */
  animated: boolean
  /** Share of the frame's pixels that are drawn (0..1); null: not known. */
  coverage?: number | null
  /** The 2D layer it is placed on (null: the scene's default). */
  layer?: string | null
  /** The person's choice for this file, remembered for the project (art-choices.ts): the strongest signal. */
  remembered?: boolean
}

/** Solid-looking art covers most of its frame (a platform, a crate, a wall); plants and characters don't. */
export const SOLID_COVERAGE = 0.55

/**
 * Why dropped art is solid or scenery: shown with the guess ("Ledge is solid · Make it scenery") and
 * in its tooltip, so a guess is never silent. Strongest first.
 */
export type ArtReason =
  | 'remembered' // the person chose it for this file before
  | 'off' // Tool options: dropped art is never solid
  | 'not-platformer' // a 3D scene (sprites are scenery) or a top-down 2D scene (floor tiles would be walls)
  | 'scenery-layer' // a background, parallax or foreground layer
  | 'behind-player' // drawn behind (or in front of) the player's layer
  | 'backdrop' // taller than most of the view
  | 'animated' // characters, pickups, torches
  | 'name' // a pickup, plant or scenery name
  | 'sparse' // most of its frame is empty (plants, characters)
  | 'tiny' // a model under 20 cm
  | 'solid-looking' // fills its frame, in a platformer scene
  | 'model' // models are solid like Shapes from the Add menu

export interface ArtGuess {
  solid: boolean
  reason: ArtReason
}

/** Plain words for a reason (a tooltip on the note). */
export function artReasonText(reason: ArtReason): string {
  switch (reason) {
    case 'remembered': return 'You chose this for this file before'
    case 'off': return 'Dropped art is not solid (Tool options)'
    case 'not-platformer': return 'Sprites stand to be walked past in this scene'
    case 'scenery-layer': return 'It is on a background or foreground layer'
    case 'behind-player': return 'It is drawn behind or in front of the player'
    case 'backdrop': return 'It is taller than most of the view'
    case 'animated': return 'It moves (animated art is usually a character or pickup)'
    case 'name': return 'Its name sounds like a pickup, plant or decoration'
    case 'sparse': return 'Most of the image is empty'
    case 'tiny': return 'It is very small'
    case 'solid-looking': return 'It fills its image, like a platform or wall'
    case 'model': return 'Dropped models are solid, like shapes'
  }
}

/** The layer the player is drawn on (a player behavior, or an object called or tagged Player), or null. */
function playerLayer(doc: Pick<SceneDoc, 'entities' | 'layers'>): string | null {
  if (!doc.layers) return null
  const tags = (e: Entity): unknown[] => (Array.isArray(e.components.tags) ? e.components.tags : [])
  const player = doc.entities.find((e) => looksLikePlayer(e.name, Object.keys((e.components.behaviors ?? {}) as Record<string, unknown>), tags(e)))
  return player ? (entityLayers(doc).get(player.id) ?? null) : null
}

/**
 * Whether a dropped image is solid, and why: the person's remembered choice for the file, then the
 * scene (only side-view 2D scenes with gravity have ground to stand on), then where it is drawn (a
 * background, parallax or foreground layer; another layer than the player's), then the art itself
 * (taller than most of the view, animated, a pickup or scenery name, mostly empty), and only then
 * whether it fills its frame.
 */
export function guessSpriteSolid(doc: Pick<SceneDoc, 'mode' | 'gravity' | 'entities' | 'layers'>, sprite: PlacedSprite, options: { enabled?: boolean } = {}): ArtGuess {
  if (sprite.remembered !== undefined) return { solid: sprite.remembered, reason: 'remembered' }
  if (options.enabled === false) return { solid: false, reason: 'off' }
  if (!isPlatformerScene(doc)) return { solid: false, reason: 'not-platformer' }
  if (sprite.layer) {
    const layers = sceneLayers(doc)
    if (isSceneryLayer(layers.find((l) => l.id === sprite.layer))) return { solid: false, reason: 'scenery-layer' }
    const player = playerLayer(doc)
    if (player && player !== sprite.layer && layers.some((l) => l.id === player)) return { solid: false, reason: 'behind-player' }
  }
  if (!(sprite.width > 0) || !(sprite.height > 0) || sprite.height >= viewHeight(doc) * 0.75) return { solid: false, reason: 'backdrop' }
  if (sprite.animated) return { solid: false, reason: 'animated' }
  if (walkThroughName(sprite.name)) return { solid: false, reason: 'name' }
  if (sprite.coverage != null && sprite.coverage < SOLID_COVERAGE) return { solid: false, reason: 'sparse' }
  return { solid: true, reason: 'solid-looking' }
}

/** The collider solid dropped art gets: one matching the image (static: no body). */
export const solidSpriteCollider = (): ColliderComponent => ColliderComponentSchema.parse({})

/**
 * The collision a dropped image gets (`guessSpriteSolid`): in a 2D platformer scene, a solid one
 * matching the image for solid-looking art; none for scenery.
 */
export function placedSpriteCollider(doc: Pick<SceneDoc, 'mode' | 'gravity' | 'entities' | 'layers'>, sprite: PlacedSprite, options: { enabled?: boolean } = {}): ColliderComponent | null {
  return guessSpriteSolid(doc, sprite, options).solid ? solidSpriteCollider() : null
}

/** A dropped model: its size in world units and whether it has a skeleton. */
export interface PlacedModel {
  name: string
  size: Vec3
  skinned: boolean
  /** The person's choice for this file (art-choices.ts). */
  remembered?: boolean
}

/**
 * Whether a dropped model is solid, and why: the remembered choice, then solid like Shapes from the
 * Add menu, except tiny things (under 20 cm: a cup, a pebble), pickups and soft growth (grass,
 * flowers, effects), and in 2D anything outside a platformer scene or with a scenery name.
 */
export function guessModelSolid(doc: Pick<SceneDoc, 'mode' | 'gravity'>, model: PlacedModel, options: { enabled?: boolean } = {}): ArtGuess {
  if (model.remembered !== undefined) return { solid: model.remembered, reason: 'remembered' }
  if (options.enabled === false) return { solid: false, reason: 'off' }
  if (!(Math.max(...model.size) >= 0.2)) return { solid: false, reason: 'tiny' }
  if (doc.mode === '2d') {
    if (!isPlatformerScene(doc)) return { solid: false, reason: 'not-platformer' }
    return walkThroughName(model.name) ? { solid: false, reason: 'name' } : { solid: true, reason: 'model' }
  }
  return walkThroughName(model.name, false) ? { solid: false, reason: 'name' } : { solid: true, reason: 'model' }
}

/** The collider a solid model gets: in 3D a still model its exact visible shape, one with a skeleton the automatic capsule; in 2D its box. */
export function solidModelCollider(doc: Pick<SceneDoc, 'mode'>, skinned: boolean): ColliderComponent {
  return ColliderComponentSchema.parse(doc.mode === '2d' || skinned ? {} : { shape: 'mesh' })
}

/**
 * The collision a dropped model gets (`guessModelSolid`): solid, like Shapes from the Add menu. In 3D, a
 * still model gets its exact visible shape (walk through a house's door, under a tree's crown, onto a
 * roof); one with a skeleton (a character, a creature) the automatic capsule. In 2D only in platformer
 * scenes, matching its box.
 */
export function placedModelCollider(doc: Pick<SceneDoc, 'mode' | 'gravity'>, model: PlacedModel, options: { enabled?: boolean } = {}): ColliderComponent | null {
  return guessModelSolid(doc, model, options).solid ? solidModelCollider(doc, model.skinned) : null
}

/** Adds the decided collision to placed objects (after they joined their layer, in the same undo step). */
export function withPlacedColliders(doc: SceneDoc, decide: (entity: Entity, layer: string | null) => ColliderComponent | null): SceneDoc {
  const layers = doc.mode === '2d' && doc.layers ? entityLayers(doc) : null
  let changed = false
  const entities = doc.entities.map((e) => {
    if (e.components.collider) return e
    const collider = decide(e, layers?.get(e.id) ?? null)
    if (!collider) return e
    changed = true
    return { ...e, components: { ...e.components, collider } }
  })
  return changed ? { ...doc, entities } : doc
}

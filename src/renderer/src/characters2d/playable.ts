/**
 * "Playable character" in a 2D scene: one click gives a character that runs
 * on Play with no art and no dialog. The scene's gravity decides how it
 * moves ("Things fall down": a platformer; "Nothing falls": top-down), it is
 * the engine's built-in character (`builtin:sprout`, drawn by code) with
 * PlatformerCharacter or TopDownCharacter, Collision and the "player" tag;
 * with nothing solid under it a grassy ground comes with it (shell/ground-under.ts;
 * top-down, with nothing solid in the scene: a meadow to walk on), and the scene's camera (or a new pixel-perfect one)
 * gets FollowCamera2D on Automatic. Pure: returns the new document for one
 * undo step. The 3D version is shell/playable-character.ts.
 */
import { BodyComponentSchema, CameraComponentSchema, ColliderComponentSchema, SpriteComponentSchema } from '@shared/scene'
import type { Entity, SceneDoc } from '@shared/scene'
import { newBehaviorSettings } from '@shared/gameplay/kit-defaults'
import { addEntity, createEntity } from '@shared/scene-ops'
import { withGameRules } from '@shared/gameplay/game-rules'
import { builtinCharacterCollider } from '@shared/character2d/collider'
import { STARTER_GROUND_COLLIDER } from '@shared/character2d/ground'
import { groundUnder, type GroundUnderOptions } from '../shell/ground-under'

export type Character2DKind = 'platformer' | 'top-down'

/** Engine behavior of each kind. */
export const KIND_2D_BEHAVIOR: Record<Character2DKind, string> = { platformer: 'PlatformerCharacter', 'top-down': 'TopDownCharacter' }

/**
 * Where an object that has just been made the player should stand when the
 * scene has a tile map: the map's player start, if the object was never
 * placed (it is still at the origin, where create_entity and Add put things).
 * The middle of a generated map is rarely free: in a village it is the well.
 * Null: leave it where it is (it was put somewhere on purpose, it was a
 * character already, or there is no map start).
 */
export function playerStartFor(position: readonly number[], alreadyCharacter: boolean, mapStart: readonly [number, number] | null): [number, number] | null {
  if (!mapStart || alreadyCharacter) return null
  const untouched = Math.abs(position[0] ?? 0) < 1e-6 && Math.abs(position[1] ?? 0) < 1e-6
  return untouched ? [mapStart[0], mapStart[1]] : null
}

export interface Playable2DResult {
  doc: SceneDoc
  player: string
  kind: Character2DKind
  /** The ground (or top-down meadow) added under it, when the scene had nothing solid. */
  ground: string | null
  camera: string
  cameraAdded: boolean
  /** Where Game rules were added (the camera's name), or null when the scene had them. */
  rules: string | null
}

export interface Playable2DOptions {
  /** Where it stands (x, y); default the middle of the scene. */
  at?: [number, number]
  /** How it moves; default from the scene's gravity. */
  kind?: Character2DKind
  /** World bounds of objects as drawn (sprites, models), for the check of what is under it. */
  boundsOf?: GroundUnderOptions['boundsOf']
}

/** Platformer when things fall down (gravity pulls down), top-down otherwise. */
export function kindForGravity(gravity: readonly number[]): Character2DKind {
  return (gravity[1] ?? 0) < -0.01 ? 'platformer' : 'top-down'
}

function isSolid(entity: Entity): boolean {
  // A tilemap's tiles are ground to stand on.
  if (entity.components.tilemap?.file && entity.components.tilemap.collider !== false) return true
  const collider = entity.components.collider
  return !!collider && !collider.trigger
}

function uniqueName(doc: SceneDoc, name: string): string {
  const taken = new Set(doc.entities.map((e) => e.name))
  if (!taken.has(name)) return name
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`
}

/** The layer new things go in: "world" when the scene has layers and one is called that. */
function worldLayer(doc: SceneDoc): string | undefined {
  const layers = doc.layers
  if (!layers?.length) return undefined
  return layers.find((l) => l.id === 'world')?.id ?? undefined
}

/** A sprite object. */
function spriteEntity(doc: SceneDoc, name: string, position: [number, number, number], components: Record<string, unknown>): Entity {
  const base = createEntity('sprite')
  const layer = worldLayer(doc)
  return {
    ...base,
    name: uniqueName(doc, name),
    transform: { ...base.transform, position },
    ...(layer ? { layer } : {}),
    components: { ...components } as Entity['components'],
  } as Entity
}

export function addPlayableCharacter2D(doc: SceneDoc, options: Playable2DOptions = {}): Playable2DResult {
  const kind = options.kind ?? kindForGravity(doc.gravity)
  const x = options.at?.[0] ?? 0
  let y = options.at?.[1] ?? 0
  let next = doc
  let ground: string | null = null
  const nothingSolid = !doc.entities.some(isSolid)
  // A platformer needs something under its feet (a platform off to the side does not count: it would fall).
  const under = kind === 'platformer' ? groundUnder(doc, [x, y, 0], { boundsOf: options.boundsOf }) : null
  if (under?.top != null && under.top > y) y = under.top
  if (kind === 'platformer' && !under) {
    // 24 m of grassy earth whose grass line is at the character's feet.
    const entity = spriteEntity(next, 'Ground', [x, y, 0], {
      sprite: SpriteComponentSchema.parse({ image: 'builtin:ground' }),
      collider: ColliderComponentSchema.parse(structuredClone(STARTER_GROUND_COLLIDER)),
      // A backdrop: a click in the paused game goes through it (Alt+click selects it).
      backdrop: true,
    })
    next = addEntity(next, entity)
    ground = entity.id
  } else if (nothingSolid && kind === 'top-down' && !doc.entities.some((e) => e.components.sprite)) {
    // Something to walk on (and see the movement against); not solid.
    const entity = spriteEntity(next, 'Meadow', [x, y, -1], { sprite: SpriteComponentSchema.parse({ image: 'builtin:meadow', order: -100 }), backdrop: true })
    next = addEntity(next, entity)
    ground = entity.id
  }

  // On a tile map, the 2D kit's knight in the map's look (its camera shows 32 px tiles: rich, 16: classic); else the sprout.
  const ppu = doc.entities.find((e) => e.components.camera)?.components.camera?.pixelsPerUnit
  const look = doc.entities.some((e) => (e.components as Record<string, unknown>).tilemap) ? (ppu === 32 ? 'rich' : ppu === 16 ? 'classic' : null) : null
  const art = look ? `builtin:kit/${look}/${kind === 'platformer' ? 'side' : 'top'}/knight` : 'builtin:sprout'
  const player = spriteEntity(next, 'Player', [x, y + (kind === 'platformer' ? 0.02 : 0), 0], {
    sprite: SpriteComponentSchema.parse({ image: art, animation: 'idle', order: 10, ...(kind === 'top-down' ? { direction: 'down' } : {}) }),
    body: BodyComponentSchema.parse({ kind: 'kinematic' }),
    // The kit knight's own collision (drawn about 1.5 m tall), or the sprout's.
    collider: ColliderComponentSchema.parse((({ from: _from, ...c }) => c)(builtinCharacterCollider(art))),
    tags: ['player'],
    // Ready to fight (gameplay kit): top-down swings a sword and rolls by default; a platformer dashes; both have three hearts.
    behaviors: { [KIND_2D_BEHAVIOR[kind]]: newBehaviorSettings(KIND_2D_BEHAVIOR[kind], kind === 'platformer' ? { dashSpeed: 14 } : {}), Health: { max: 3 } },
  })
  next = addEntity(next, player)
  // Seen from above, things lower on screen draw in front.
  if (kind === 'top-down' && next.sort2d === undefined) next = { ...next, sort2d: 'feet' }
  const hud = !next.entities.some((e) => (e.components.behaviors as Record<string, unknown> | undefined)?.Hud)

  const existing = next.entities.find((e) => e.components.camera)
  let camera: string
  let cameraAdded = false
  if (existing) {
    camera = existing.id
    next = {
      ...next,
      entities: next.entities.map((e) => {
        if (e.id !== existing.id) return e
        const behaviors = { ...((e.components.behaviors as Record<string, Record<string, unknown>> | undefined) ?? {}) }
        if (!behaviors.FollowCamera2D && !behaviors.CameraFollow2D) behaviors.FollowCamera2D = {}
        // The hearts on screen (the HUD rides on the camera object).
        if (hud && !behaviors.Hud) behaviors.Hud = { counters: '' }
        // Start looking at the character.
        const transform = { ...e.transform, position: [x, y + 1, e.transform.position[2] || 50] as [number, number, number] }
        return { ...e, transform, components: { ...e.components, behaviors } }
      }),
    }
  } else {
    const cam = createEntity('camera')
    const entity: Entity = {
      ...cam,
      transform: { ...cam.transform, position: [x, y + 1, 50], rotation: [0, 0, 0] },
      components: {
        ...cam.components,
        camera: CameraComponentSchema.parse({ projection: 'orthographic', orthoSize: 5.625, near: 0.1, far: 200, pixelPerfect: true, pixelsPerUnit: 16 }),
        behaviors: { FollowCamera2D: {}, ...(hud ? { Hud: { counters: '' } } : {}) },
      } as Entity['components'],
    }
    next = addEntity(next, entity)
    camera = entity.id
    cameraAdded = true
  }
  // A finished game's loop: lives, a goal, win and game-over screens, restart (the scene's own rules stay).
  const rules = withGameRules(next)
  return { doc: rules.doc, player: player.id, kind, ground, camera, cameraAdded, rules: rules.on }
}

/**
 * Switches a 2D character between platformer and top-down movement (the
 * card's "Moves" control): the behavior is replaced and every saved
 * setting moves along (shared ones like animation choices apply at once,
 * the others wait as "saved values" until it switches back). Returns the
 * entity unchanged when it has neither.
 */
export function switchCharacterKind(entity: Entity, to: Character2DKind): Entity {
  const behaviors = (entity.components.behaviors as Record<string, Record<string, unknown>> | undefined) ?? {}
  const from = to === 'platformer' ? 'TopDownCharacter' : 'PlatformerCharacter'
  const old = behaviors[from]
  if (!old) return entity
  const kept: Record<string, unknown> = { ...old }
  const out: Record<string, Record<string, unknown>> = {}
  // Same place in the run order.
  for (const [name, params] of Object.entries(behaviors)) {
    if (name === from) out[KIND_2D_BEHAVIOR[to]] = kept
    else out[name] = params
  }
  const sprite = entity.components.sprite
  let nextSprite = sprite
  if (sprite && to === 'platformer') {
    // Scene data never holds undefined (it would not save): the key goes.
    const { direction: _facing, ...rest } = sprite
    nextSprite = rest as typeof sprite
  } else if (sprite) nextSprite = { ...sprite, flipX: false, direction: sprite.direction ?? 'down' }
  return { ...entity, components: { ...entity.components, behaviors: out, ...(nextSprite ? { sprite: nextSprite } : {}) } }
}

const EARTH: [number, number, number] = [0, -9.81, 0]
const NONE: [number, number, number] = [0, 0, 0]
const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i])

/**
 * The whole scene follows a character's switch: the gravity that picks the
 * kind ("Things fall down" for platformers, "Nothing falls" for top-down;
 * custom gravity is left alone) and the built-in ground, which becomes the
 * meadow seen from above (not solid) or the grassy strip seen from the side
 * (solid) again. The characters themselves switch with switchCharacterKind.
 */
export function switchSceneKind(doc: SceneDoc, ids: ReadonlySet<string>, to: Character2DKind): SceneDoc {
  const gravity = same(doc.gravity, EARTH) || same(doc.gravity, NONE) ? (to === 'platformer' ? EARTH : NONE) : doc.gravity
  const entities = doc.entities.map((e) => {
    if (ids.has(e.id)) return switchCharacterKind(e, to)
    const image = e.components.sprite?.image
    if (to === 'top-down' && image === 'builtin:ground') {
      const { collider: _solid, ...rest } = e.components
      return { ...e, name: e.name === 'Ground' ? 'Meadow' : e.name, transform: { ...e.transform, position: [e.transform.position[0], e.transform.position[1], -1] as [number, number, number] }, components: { ...rest, sprite: { ...e.components.sprite!, image: 'builtin:meadow', order: -100 } } as Entity['components'] }
    }
    if (to === 'platformer' && image === 'builtin:meadow') {
      return {
        ...e,
        name: e.name === 'Meadow' ? 'Ground' : e.name,
        transform: { ...e.transform, position: [e.transform.position[0], e.transform.position[1], 0] as [number, number, number] },
        components: { ...e.components, sprite: { ...e.components.sprite!, image: 'builtin:ground', order: 0 }, collider: ColliderComponentSchema.parse(structuredClone(STARTER_GROUND_COLLIDER)) },
      }
    }
    return e
  })
  // Seen from above, things lower on screen draw in front; seen from the side, the plain order.
  if (to === 'top-down') return { ...doc, gravity, entities, sort2d: doc.sort2d ?? 'feet' }
  const { sort2d: _sort, ...rest } = doc
  return { ...rest, gravity, entities } as SceneDoc
}

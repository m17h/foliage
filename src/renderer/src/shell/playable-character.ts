/**
 * "Playable character" (Add menu, 3D scenes): one click gives a character
 * that runs, jumps and fights when the game plays: the engine's built-in hero
 * (`builtin:hero`, a rigged, animated model made in code, shared/hero3d) with
 * the engine's Third Person Character (kinematic body, a capsule fitted to it),
 * tagged "player". Its card changes its colors or swaps in the project's own model. If nothing solid is
 * under where it stands (shell/ground-under.ts: a cube off to the side does not count), a ground with
 * Collision comes with it; on a floor whose top is a little above that point it stands on the floor; the scene's camera (or a
 * new one) gets Third Person Camera with "Follow" on Automatic, so it starts
 * behind the character. The scene gets Game rules too (GameRules beside the
 * HUD: lives, a goal that follows the level, win and game-over screens)
 * unless it has them. A terrain you can stand on counts as solid ground:
 * the caller passes a point on its surface (`standAt`) and the character
 * stands there instead of at the origin, which may be deep under a hill.
 * Pure: returns the new document for one undo step.
 */
import { BodyComponentSchema, ColliderComponentSchema, ModelComponentSchema } from '@shared/scene'
import { HERO_MODEL } from '@shared/hero3d'
import type { Entity, SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { withGameRules } from '@shared/gameplay/game-rules'
import { groundUnder, type GroundUnderOptions } from './ground-under'

export interface PlayableCharacterResult {
  doc: SceneDoc
  player: string
  /** The ground added under it, when the scene had nothing solid. */
  ground: string | null
  /** The camera that follows it (added when the scene had none). */
  camera: string
  cameraAdded: boolean
  /** Where Game rules were added (the camera's name), or null when the scene had them. */
  rules: string | null
}

export interface PlayableCharacterOptions {
  /** A point on the ground (world space) to stand on, e.g. on a terrain's surface. */
  standAt?: [number, number, number]
  /** World bounds of objects as drawn (models, sprites), for the check of what is under it. */
  boundsOf?: GroundUnderOptions['boundsOf']
}

function uniqueName(doc: SceneDoc, name: string): string {
  const taken = new Set(doc.entities.map((e) => e.name))
  if (!taken.has(name)) return name
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`
}

export function addPlayableCharacter(doc: SceneDoc, options: PlayableCharacterOptions = {}): PlayableCharacterResult {
  const [sx, , sz] = options.standAt ?? [0, 0, 0]
  let sy = options.standAt?.[1] ?? 0
  let next = doc
  let ground: string | null = null
  const under = groundUnder(doc, [sx, sy, sz], { boundsOf: options.boundsOf })
  // A floor whose top is a little above the point (a thick box around y = 0): stand on it, not in it.
  if (under?.top != null && under.top > sy) sy = under.top
  if (!under) {
    const base = createEntity('plane')
    const entity: Entity = {
      ...base,
      name: uniqueName(next, 'Ground'),
      transform: { ...base.transform, position: [sx, sy, sz], scale: [20, 1, 20] },
      // A backdrop: a click in the paused game goes through it (Alt+click selects it).
      components: { ...base.components, collider: ColliderComponentSchema.parse({}), backdrop: true } as Entity['components'],
    }
    next = addEntity(next, entity)
    ground = entity.id
  }

  const base = createEntity('empty')
  const player: Entity = {
    ...base,
    name: uniqueName(next, 'Player'),
    // Feet on the ground: the model stands on the object's origin.
    transform: { ...base.transform, position: [sx, sy, sz] },
    components: {
      ...base.components,
      model: ModelComponentSchema.parse({ file: HERO_MODEL, anchor: 'bottom' }),
      body: BodyComponentSchema.parse({ kind: 'kinematic' }),
      collider: ColliderComponentSchema.parse({}),
      tags: ['player'],
      // Ready to fight (gameplay kit): its swings hit, it rolls out of the way, and it has health.
      behaviors: { ThirdPersonCharacter: {}, Health: { max: 5 } },
    } as Entity['components'],
  }
  next = addEntity(next, player)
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
        const fresh = !behaviors.ThirdPersonCamera
        if (fresh) behaviors.ThirdPersonCamera = {}
        // The health bar on screen (the HUD rides on the camera object).
        if (hud && !behaviors.Hud) behaviors.Hud = { health: 'bar', counters: '' }
        // On a terrain the camera's old spot may be inside a hill: put it behind and above the character.
        const transform = fresh && options.standAt ? { ...e.transform, position: [sx, sy + 3, sz + 8] as [number, number, number] } : e.transform
        return { ...e, transform, components: { ...e.components, behaviors } }
      }),
    }
  } else {
    const cam = createEntity('camera')
    const entity: Entity = {
      ...cam,
      transform: options.standAt ? { ...cam.transform, position: [sx, sy + 3, sz + 8] } : cam.transform,
      components: { ...cam.components, behaviors: { ThirdPersonCamera: {}, ...(hud ? { Hud: { health: 'bar', counters: '' } } : {}) } } as Entity['components'],
    }
    next = addEntity(next, entity)
    camera = entity.id
    cameraAdded = true
  }
  // A finished game's loop: lives, a goal, win and game-over screens, restart (the scene's own rules stay).
  const rules = withGameRules(next)
  return { doc: rules.doc, player: player.id, ground, camera, cameraAdded, rules: rules.on }
}

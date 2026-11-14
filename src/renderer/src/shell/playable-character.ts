/**
 * "Playable character" (Add menu, 3D scenes): one click gives a character
 * that runs when the game plays. No character model ships with the app, so
 * it is a Capsule with the engine's Third Person Character (which brings its
 * kinematic body and Collision), tagged "player". If nothing solid is in the
 * scene yet, a ground with Collision comes with it; the scene's camera (or a
 * new one) gets Third Person Camera with "Follow" on Automatic, so it starts
 * behind the character. A terrain you can stand on counts as solid ground:
 * the caller passes a point on its surface (`standAt`) and the character
 * stands there instead of at the origin, which may be deep under a hill.
 * Pure: returns the new document for one undo step.
 */
import { BodyComponentSchema, ColliderComponentSchema } from '@shared/scene'
import type { Entity, SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'

export interface PlayableCharacterResult {
  doc: SceneDoc
  player: string
  /** The ground added under it, when the scene had nothing solid. */
  ground: string | null
  /** The camera that follows it (added when the scene had none). */
  camera: string
  cameraAdded: boolean
}

export interface PlayableCharacterOptions {
  /** A point on the ground (world space) to stand on, e.g. on a terrain's surface. */
  standAt?: [number, number, number]
}

/** Something a character can stand on: an object with Collision, or a terrain that has it. */
function isSolid(entity: Entity): boolean {
  if (entity.components.collider) return true
  const terrain = entity.components.terrain
  return !!terrain?.file && terrain.collider !== false
}

function uniqueName(doc: SceneDoc, name: string): string {
  const taken = new Set(doc.entities.map((e) => e.name))
  if (!taken.has(name)) return name
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`
}

export function addPlayableCharacter(doc: SceneDoc, options: PlayableCharacterOptions = {}): PlayableCharacterResult {
  const [sx, sy, sz] = options.standAt ?? [0, 0, 0]
  let next = doc
  let ground: string | null = null
  if (!doc.entities.some(isSolid)) {
    const base = createEntity('plane')
    const entity: Entity = {
      ...base,
      name: uniqueName(next, 'Ground'),
      transform: { ...base.transform, position: [sx, sy, sz], scale: [20, 1, 20] },
      components: { ...base.components, collider: ColliderComponentSchema.parse({}) },
    }
    next = addEntity(next, entity)
    ground = entity.id
  }

  const capsule = createEntity('capsule')
  const player: Entity = {
    ...capsule,
    name: uniqueName(next, 'Player'),
    transform: { ...capsule.transform, position: [sx, sy + 1, sz] },
    components: {
      ...capsule.components,
      body: BodyComponentSchema.parse({ kind: 'kinematic' }),
      collider: ColliderComponentSchema.parse({}),
      tags: ['player'],
      behaviors: { ThirdPersonCharacter: {} },
    } as Entity['components'],
  }
  next = addEntity(next, player)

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
      components: { ...cam.components, behaviors: { ThirdPersonCamera: {} } } as Entity['components'],
    }
    next = addEntity(next, entity)
    camera = entity.id
    cameraAdded = true
  }
  return { doc: next, player: player.id, ground, camera, cameraAdded }
}

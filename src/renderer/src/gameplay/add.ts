/**
 * Add > More > Gameplay: things of the gameplay kit that need no art, made
 * by hand in one step each (one undo step, selected, a toast saying what it
 * does): an enemy (the built-in character tinted, or a capsule in 3D), the
 * HUD, the game rules (on the camera, beside the HUD), a trigger area, a checkpoint, a hazard area, a camera zone, a timer
 * and a day-and-night clock. Each is an ordinary object with the engine
 * behavior on it, tuned on its card.
 */
import { BodyComponentSchema, ColliderComponentSchema, MeshComponentSchema, SpriteComponentSchema } from '@shared/scene'
import type { Entity, SceneDoc } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { newBehaviorSettings } from '@shared/gameplay/kit-defaults'
import { gameRulesEntity, withGameRules } from '@shared/gameplay/game-rules'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { toast } from '@/components/ui'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'

export const GAMEPLAY_ADD_IDS = ['enemy', 'hud', 'game-rules', 'trigger-area', 'checkpoint', 'hazard-area', 'camera-zone', 'timer', 'day-night'] as const
export type GameplayAddId = (typeof GAMEPLAY_ADD_IDS)[number]

export function isGameplayAdd(id: string): id is GameplayAddId {
  return (GAMEPLAY_ADD_IDS as readonly string[]).includes(id)
}

const WHAT: Record<GameplayAddId, { name: string; toast: string }> = {
  enemy: { name: 'Enemy', toast: 'It patrols, chases the player it sees and attacks close up; hits flash it and it has 2 health. Tune it on its Enemy card.' },
  hud: { name: 'HUD', toast: 'Hearts and counters show on screen while playing. Choose what it shows on its Hud card.' },
  'game-rules': { name: 'Game rules', toast: '3 lives (a defeat or a fall costs one), a goal that follows the level, and "Level complete!" and "Game over" screens; Space or Enter plays again. Change them on its Game Rules card.' },
  'trigger-area': { name: 'Trigger area', toast: 'Something happens when the player comes in: a message, or anything under "When this happens" on its card.' },
  checkpoint: { name: 'Checkpoint', toast: 'The player comes back here after a defeat or a fall, once they have touched it.' },
  'hazard-area': { name: 'Hazard', toast: 'It hurts what touches it (spikes, lava). For a pit, turn on "Sends back to the checkpoint".' },
  'camera-zone': { name: 'Camera zone', toast: 'While the player is inside, the view stays inside it (2D) or another camera shows it.' },
  timer: { name: 'Timer', toast: 'Counts down from 30 s; link "Time runs out" to what should happen.' },
  'day-night': { name: 'Day and night', toast: 'Time of day passes while playing: a day lasts 6 minutes.' },
}

function uniqueName(doc: SceneDoc, name: string): string {
  const taken = new Set(doc.entities.map((e) => e.name))
  if (!taken.has(name)) return name
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`
}

/** The object for an id in this scene, at a point (pure). */
export function gameplayEntity(doc: SceneDoc, id: GameplayAddId, at: [number, number, number]): Entity {
  const flat = doc.mode === '2d'
  const base = createEntity(id === 'enemy' && !flat ? 'capsule' : id === 'enemy' ? 'sprite' : 'empty')
  const layer = flat && doc.layers?.some((l) => l.id === 'world') ? 'world' : undefined
  const trigger = (size: [number, number, number]) => ColliderComponentSchema.parse({ shape: 'box', size, trigger: true })
  const c: Record<string, unknown> = { ...base.components }
  switch (id) {
    case 'enemy':
      if (flat) {
        c.sprite = SpriteComponentSchema.parse({ image: 'builtin:sprout', animation: 'idle', color: '#ff8a8a', order: 9, ...(doc.gravity[1] === 0 ? { direction: 'down' } : {}) })
        c.collider = ColliderComponentSchema.parse(PLACEHOLDER_COLLIDER)
      } else {
        c.mesh = MeshComponentSchema.parse({ ...(base.components.mesh ?? {}), color: '#d9534f' })
        c.collider = ColliderComponentSchema.parse({})
      }
      c.body = BodyComponentSchema.parse({ kind: 'kinematic' })
      c.behaviors = { Enemy: newBehaviorSettings('Enemy'), Health: { max: 2 } }
      break
    case 'hud':
      c.behaviors = { Hud: flat ? {} : { health: 'bar' } }
      break
    case 'game-rules':
      c.behaviors = { GameRules: {} }
      break
    case 'trigger-area':
      c.collider = trigger(flat ? [2, 2, 1] : [3, 2, 3])
      c.behaviors = { TriggerArea: { message: 'A quiet clearing.' } }
      break
    case 'checkpoint':
      c.collider = trigger(flat ? [0.8, 1.6, 1] : [1.5, 2, 1.5])
      c.behaviors = { Checkpoint: {} }
      break
    case 'hazard-area':
      c.collider = trigger(flat ? [2, 0.5, 1] : [3, 0.5, 3])
      c.behaviors = { Hazard: {} }
      break
    case 'camera-zone':
      c.collider = ColliderComponentSchema.parse({ shape: 'box', size: flat ? [18, 10, 1] : [10, 5, 10], trigger: true })
      c.behaviors = { CameraZone: {} }
      break
    case 'timer':
      c.behaviors = { Timer: { show: true } }
      break
    case 'day-night':
      c.behaviors = { DayNightClock: {} }
      break
  }
  const y = id === 'enemy' && !flat ? at[1] + 1 : at[1]
  return {
    ...base,
    name: uniqueName(doc, WHAT[id].name),
    transform: { ...base.transform, position: [at[0], y, flat ? 0 : at[2]] },
    ...(layer ? { layer } : {}),
    components: c as Entity['components'],
  } as Entity
}

/** Adds one by hand: where the view looks, one undo step, selected. */
export function addGameplayThing(id: GameplayAddId): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  if (id === 'hud') {
    const existing = store.doc.entities.find((e) => (e.components.behaviors as Record<string, unknown> | undefined)?.Hud)
    if (existing) {
      store.select(existing.id)
      toast('The scene has a HUD already', { description: `It is on ${existing.name}: change what it shows on its Hud card.` })
      return existing.id
    }
  }
  if (id === 'game-rules') {
    // One per scene, on the camera beside the HUD (an object of its own when there is no camera).
    const existing = gameRulesEntity(store.doc)
    if (existing) {
      store.select(existing.id)
      toast('The scene has game rules already', { description: `They are on ${existing.name}: change the goal, lives and screens on its Game Rules card.` })
      return existing.id
    }
    let on: string | null = null
    store.commit('Add game rules', (doc) => {
      const made = withGameRules(doc)
      on = made.on
      return made.doc
    })
    const host = sceneStore.getState().doc && gameRulesEntity(sceneStore.getState().doc!)
    if (!host) return null
    store.select(host.id)
    toast(`Game rules added${on ? ` to ${on}` : ''}`, { description: WHAT[id].toast })
    return host.id
  }
  const center = getViewportHandle()?.groundAtViewCenter?.() ?? null
  const at: [number, number, number] = center ? [Math.round(center[0] * 2) / 2 + (id === 'enemy' ? 2 : 0), Math.round(center[1] * 2) / 2, Math.round((center[2] ?? 0) * 2) / 2] : [0, 0, 0]
  let made: Entity | null = null
  store.commit(`Add ${WHAT[id].name.toLowerCase()}`, (doc) => {
    made = gameplayEntity(doc, id, at)
    return addEntity(doc, made)
  })
  const entity = made as Entity | null
  if (!entity) return null
  store.select(entity.id)
  toast(`${WHAT[id].name} added`, { description: WHAT[id].toast })
  return entity.id
}

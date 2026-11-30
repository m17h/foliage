/**
 * Game rules by default (blind quality review Q5): a game made through the
 * kit's paths (a generated level, a playable character, set_up_character,
 * the Quick Start) gets the GameRules behavior, so it has a goal, lives, a
 * game over and a restart from the start, as settings on its card rather
 * than code. Put on the object that carries the HUD (the camera), else the
 * camera, else an object of its own. A scene that has game rules keeps
 * them as they are; nothing here runs on scenes made before, only when one
 * of those paths is used.
 */
import type { Entity, SceneDoc } from '../scene'
import { addEntity, createEntity } from '../scene-ops'

/** The goals GameRules knows (its `goal`). */
export type GameGoal = 'auto' | 'exit' | 'collect' | 'survive' | 'defeat' | 'none'

const behaviorsOf = (e: Entity) => (e.components.behaviors as Record<string, Record<string, unknown>> | undefined) ?? {}

/** The object with GameRules, or null. */
export function gameRulesEntity(doc: SceneDoc): Entity | null {
  return doc.entities.find((e) => !!behaviorsOf(e).GameRules) ?? null
}

/** The object new game rules go on: the HUD's, else the first camera, else none (one is made). */
function rulesHost(doc: SceneDoc): Entity | null {
  return doc.entities.find((e) => !!behaviorsOf(e).Hud) ?? doc.entities.find((e) => !!e.components.camera) ?? null
}

/** Plain words for what new game rules do, for tool results and toasts. */
export function gameRulesLine(goal: GameGoal = 'auto'): string {
  const what =
    goal === 'exit'
      ? 'reach the exit to win'
      : goal === 'collect'
        ? 'collect every coin to win'
        : goal === 'survive'
          ? 'survive to win'
          : goal === 'defeat'
            ? 'defeat every enemy to win'
            : goal === 'none'
              ? 'no goal'
              : 'the goal follows the level (the exit, else every coin, else every enemy)'
  return `GameRules: ${what}; 3 lives (a defeat or a fall costs one); "Level complete!" and "Game over" screens; Space or Enter plays again; Esc or Start pauses (Resume, Restart level, How to play); turn on its title screen to save progress with Continue`
}

/**
 * The scene with GameRules added (pure), and where they went; unchanged
 * (`on: null`) when it has game rules already. `settings` holds only what
 * differs from the defaults (`{ goal: 'exit' }`).
 */
export function withGameRules(doc: SceneDoc, settings: { goal?: GameGoal } = {}): { doc: SceneDoc; on: string | null } {
  if (gameRulesEntity(doc)) return { doc, on: null }
  const rules = { ...(settings.goal && settings.goal !== 'auto' ? { goal: settings.goal } : {}) }
  const host = rulesHost(doc)
  if (host) {
    return {
      doc: { ...doc, entities: doc.entities.map((e) => (e.id === host.id ? { ...e, components: { ...e.components, behaviors: { ...behaviorsOf(e), GameRules: rules } } as Entity['components'] } : e)) },
      on: host.name,
    }
  }
  const base = createEntity('empty')
  const entity: Entity = { ...base, name: 'Game rules', components: { ...base.components, behaviors: { GameRules: rules } } as Entity['components'] }
  return { doc: addEntity(doc, entity), on: entity.name }
}

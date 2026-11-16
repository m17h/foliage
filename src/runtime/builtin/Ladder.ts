import { defineBehavior } from 'engine'

/**
 * Something the engine's 2D characters climb: up or down while inside it
 * starts climbing, jump lets go. Its Collision is a trigger, so it never
 * blocks anyone; size it to the climbable area. (PlatformerCharacter looks
 * for this behavior: the ladder itself does nothing while the game runs.)
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'Ladder',
  description: 'Characters climb it with up and down; jump lets go. It never blocks anyone.',
  category: 'Things',
  needs: { collider: { trigger: true } },
  params: {},
  setup() {
    return {}
  },
})

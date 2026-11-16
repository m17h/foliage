import { defineBehavior } from 'engine'

/**
 * A platform the engine's 2D characters can jump up through from below and
 * stand on from above; down + jump drops through it. Put it on an object
 * with Collision. (PlatformerCharacter looks for this behavior: the
 * platform itself does nothing while the game runs.)
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'OneWayPlatform',
  description: 'Characters jump up through it from below and stand on it; down + jump drops through.',
  category: 'Things',
  needs: { collider: {} },
  params: {},
  setup() {
    return {}
  },
})

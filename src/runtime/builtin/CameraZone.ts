import * as THREE from 'three'
import { defineBehavior, colliderExtent, damageOwner, findPlayer, fire, type Entity } from 'engine'

/**
 * An area that changes the camera while the player is in it. 2D: the view
 * stays inside the area (a room the camera doesn't look out of). 3D (or 2D):
 * another camera object shows the view instead (a fixed angle for a room, a
 * view down a corridor). Leaving gives the view back.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'CameraZone',
  description: 'While the player is in it, the view stays inside it (2D) or another camera shows it.',
  category: 'Rules',
  needs: { collider: { trigger: true, shape: 'box' } },
  events: [
    { name: 'entered', label: 'The player comes in' },
    { name: 'left', label: 'The player leaves' },
  ],
  params: {
    view: { type: 'entity', label: 'Shown by', description: 'A camera object that shows the view while inside (empty, 2D: the following camera stays inside this area).' },
    keepInside: { type: 'boolean', default: true, label: 'Keeps the view inside', description: '2D: the following camera never shows past this area’s edges.' },
  },

  setup({ entity, params, game }) {
    let inside = 0
    const here = new THREE.Vector3()
    const followCam = () => game.findByBehavior('FollowCamera2D')[0]?.get('FollowCamera2D') as { setZone?: (r: unknown) => void; snap?: () => void } | null
    const enter = () => {
      if (params.view && params.view.camera) game.setCamera(params.view)
      else if (game.sceneMode === '2d' && params.keepInside) {
        const e = colliderExtent(entity)
        entity.getWorldPosition(here)
        followCam()?.setZone?.({ minX: here.x - e.halfWidth, maxX: here.x + e.halfWidth, minY: here.y + e.bottom, maxY: here.y + e.bottom + e.height })
      }
      fire(game, entity, 'entered', {})
    }
    const leave = () => {
      if (params.view && params.view.camera) {
        const main = game.entities.find((x) => x.camera && x !== params.view && (x.behaviors.includes('FollowCamera2D') || x.behaviors.includes('ThirdPersonCamera'))) ?? game.entities.find((x) => x.camera && x !== params.view)
        if (main) game.setCamera(main)
      } else followCam()?.setZone?.(null)
      fire(game, entity, 'left', {})
    }
    const isPlayer = (other: Entity) => {
      const player = findPlayer(game)
      return !!player && ((damageOwner(other) ?? other) === player || other === player)
    }
    return {
      onTriggerEnter(other: Entity) {
        if (!isPlayer(other)) return
        if (inside++ === 0) enter()
      },
      onTriggerExit(other: Entity) {
        if (!isPlayer(other)) return
        inside = Math.max(0, inside - 1)
        if (inside === 0) leave()
      },
    }
  },
})

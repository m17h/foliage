import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * Background layer that scrolls slower than the world, which makes it look
 * far away. Put it on background sprites listed after the camera in the
 * scene, so the camera has already moved when the layer follows it.
 */
export default defineBehavior({
  name: 'Parallax',
  description: 'Makes a background layer look far away by moving it along with the camera.',
  params: {
    followX: { type: 'number', default: 0.8, min: 0, max: 1, step: 0.01, unit: '×', label: 'Distance (horizontal)', description: '0 = scrolls with the world (near), 1 = stays fixed on screen (infinitely far).' },
    followY: { type: 'number', default: 0.9, min: 0, max: 1, step: 0.01, unit: '×', label: 'Distance (vertical)', description: 'The same for up and down movement.' },
  },

  setup({ entity, params, game }) {
    const base = entity.position.clone()
    const cameraStart = new THREE.Vector3()
    const camera = new THREE.Vector3()

    return {
      start() {
        game.camera.getWorldPosition(cameraStart)
      },

      /** Moved by hand in the paused game: it stays where it was put and scrolls on from there. */
      edited(change) {
        if (!change.transform) return
        game.camera.getWorldPosition(camera)
        base.copy(entity.position)
        base.x -= (camera.x - cameraStart.x) * params.followX
        base.y -= (camera.y - cameraStart.y) * params.followY
      },

      lateUpdate() {
        game.camera.getWorldPosition(camera)
        entity.position.x = base.x + (camera.x - cameraStart.x) * params.followX
        entity.position.y = base.y + (camera.y - cameraStart.y) * params.followY
      },
    }
  },
})

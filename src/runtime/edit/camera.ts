/**
 * Cameras as the editor and the paused game exchange them (`EditCamera`):
 * the game reports the camera it draws with, so the editor can draw its
 * handles exactly over the picture; the editor sends its "Look around"
 * camera, which the game then draws from.
 */
import { MathUtils, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import type { EditCamera } from '@shared/play'
import type { AnyCamera } from '../edit-link'

const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const finite = (n: number, fallback: number) => (Number.isFinite(n) ? n : fallback)

/** A camera's state in world space (cameras may hang from objects). */
export function editCameraOf(camera: AnyCamera): EditCamera {
  camera.updateWorldMatrix(true, false)
  camera.matrixWorld.decompose(_p, _q, _s)
  const ortho = camera instanceof OrthographicCamera
  return {
    projection: ortho ? 'orthographic' : 'perspective',
    position: [finite(_p.x, 0), finite(_p.y, 0), finite(_p.z, 0)],
    quaternion: [finite(_q.x, 0), finite(_q.y, 0), finite(_q.z, 0), finite(_q.w, 1)],
    fov: ortho ? 50 : finite(camera.fov, 50),
    zoom: finite(camera.zoom, 1),
    near: finite(camera.near, 0.1),
    far: finite(camera.far, 2000),
    orthoHeight: ortho ? Math.abs(finite(camera.top - camera.bottom, 10)) : 0,
  }
}

/** Cameras reused for the editor's view (one of each projection). */
export class EditCameras {
  private readonly perspective = new PerspectiveCamera()
  private readonly orthographic = new OrthographicCamera()

  /** The camera for a state, fitted to a view of this aspect (width / height). */
  build(state: EditCamera, aspect: number): AnyCamera {
    const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1
    const near = Math.max(1e-4, finite(state.near, 0.1))
    const far = Math.max(near * 2, finite(state.far, 2000))
    let camera: AnyCamera
    if (state.projection === 'orthographic') {
      const half = Math.max(1e-3, finite(state.orthoHeight, 10)) / 2
      camera = this.orthographic
      camera.top = half
      camera.bottom = -half
      camera.left = -half * a
      camera.right = half * a
    } else {
      camera = this.perspective
      camera.fov = MathUtils.clamp(finite(state.fov, 50), 1, 179)
      camera.aspect = a
    }
    camera.near = near
    camera.far = far
    camera.zoom = Math.max(1e-4, finite(state.zoom, 1))
    camera.position.set(state.position[0], state.position[1], state.position[2])
    camera.quaternion.set(state.quaternion[0], state.quaternion[1], state.quaternion[2], state.quaternion[3]).normalize()
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
    return camera
  }
}

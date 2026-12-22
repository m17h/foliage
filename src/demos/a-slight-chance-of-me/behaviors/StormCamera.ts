import * as THREE from 'three'
import { defineBehavior, ScreenShake } from 'engine'
import { damp } from '../lib/world'
import { storm, story } from '../lib/town'

export default defineBehavior({
  name: 'StormCamera',
  description: 'Looks at the whole desk on the title, then swoops in and follows the storm; backs off as it grows.',
  params: {
    distance: { type: 'number', default: 25.5, min: 10, max: 60, step: 0.5, unit: 'm', label: 'Distance' },
    perSize: { type: 'number', default: 1.3, min: 0, max: 5, step: 0.1, unit: 'm/cm', label: 'Further per cm of storm' },
    pitch: { type: 'number', default: 42, min: 10, max: 80, step: 1, unit: '°', label: 'Looks down' },
    follow: { type: 'number', default: 2.6, min: 0.3, max: 10, step: 0.1, label: 'Follows' },
    titleFrom: { type: 'vec3', default: [-4, 14, 43], label: 'Title: camera at' },
    titleAt: { type: 'vec3', default: [-6.5, 4.6, -8], label: 'Title: looks at' },
  },
  setup({ entity, params, game }) {
    const at = new THREE.Vector3()
    const eye = new THREE.Vector3()
    const wantAt = new THREE.Vector3()
    const wantEye = new THREE.Vector3()
    const shake = new ScreenShake()
    let first = true
    let blend = 0
    let cheer = 0
    let dist = params.distance
    game.events.on('camera-shake', (e: { strength: number; seconds?: number }) => shake.add(e.strength, e.seconds ?? 0.3))
    return {
      lateUpdate(dt) {
        const s = storm(game)
        const st = story(game)
        const t = game.time.elapsed
        const inPlay = st?.chapter !== undefined && st.chapter >= 0
        blend = damp(blend, inPlay ? 1 : 0, 1.7, dt)
        if (s) {
          dist = damp(dist, params.distance + (s.size - 2.4) * params.perSize, 1.2, dt)
          const p = THREE.MathUtils.degToRad(st?.party ? 33 : params.pitch)
          if (st?.party) {
            cheer += dt
            dist = damp(dist, 23, 1.5, dt)
          }
          if (cheer > 1.7) wantAt.set(Math.sin((cheer - 1.7) * 0.25) * 2.5, 2.2, 1)
          else wantAt.set(s.x * 0.94, 2.3, s.z * 0.92 - 0.2)
          wantEye.set(wantAt.x, wantAt.y + Math.sin(p) * dist, wantAt.z + Math.cos(p) * dist)
        }
        const k = blend * blend * (3 - 2 * blend)
        wantAt.lerpVectors(params.titleAt, wantAt, k)
        wantEye.lerpVectors(params.titleFrom, wantEye, k)
        if (k < 0.98) {
          wantEye.x += Math.sin(t * 0.17) * 1.6 * (1 - k)
          wantEye.y += Math.sin(t * 0.23) * 0.6 * (1 - k)
        }
        const f = first ? 1 : 1 - Math.exp(-params.follow * (k < 0.98 ? 3 : 1) * dt)
        first = false
        at.lerp(wantAt, f)
        eye.lerp(wantEye, f)
        entity.position.copy(eye)
        entity.lookAt(at)
        shake.step(dt)
        entity.object3D.translateX(shake.x)
        entity.object3D.translateY(shake.y)
      },
    }
  },
})

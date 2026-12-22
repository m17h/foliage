import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { pivot, whenReady } from '../lib/world'
import { wish } from '../lib/town'

export default defineBehavior({
  name: 'BigKernel',
  description: 'A sacred corn kernel. A big enough bolt turns it into popcorn, everywhere.',
  params: { bits: { type: 'number', default: 26, min: 0, max: 80, step: 1, label: 'Popcorn bits' } },
  setup({ entity, params, game }) {
    let kernel: THREE.Group
    let corn: THREE.Group
    let since = -1
    let swell = 0
    let swellV = 0
    const ready = whenReady(entity, (r) => {
      kernel = pivot(r, 'Kernel', 0, 0.5, 0)
      corn = pivot(r, 'Popcorn', 0, 0.5, 0)
      corn.scale.setScalar(0.0001)
    })
    const bits = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.15, 1),
      new THREE.MeshStandardMaterial({ color: '#fff3d2', roughness: 0.9 }),
      80,
    )
    const m = new THREE.Matrix4()
    const p = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const s = new THREE.Vector3()
    bits.count = 0
    bits.frustumCulled = false
    bits.castShadow = true
    game.scene.add(bits)
    const fly = Array.from({ length: 80 }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3() }))
    return {
      update(dt) {
        if (!ready()) return
        const w = wish(entity)
        const t = game.time.elapsed
        if (since < 0) {
          const hot = w?.progress ?? 0
          kernel.rotation.z = Math.sin(t * (2 + hot * 40)) * (0.02 + hot * 0.07)
          kernel.scale.setScalar(1 + hot * 0.12)
          if (!w?.done) return
          since = 0
          if (w.before) {
            kernel.scale.setScalar(0.0001)
            return
          }
          swellV = 16
          game.sound.play('builtin:explosion', { at: entity, volume: 0.35, pitch: 1.8 })
          game.sound.play('builtin:pop', { pitch: 0.5 })
          bits.count = params.bits
          for (const f of fly) {
            const a = Math.random() * 6.283
            const r = 1.5 + Math.random() * 4
            entity.getWorldPosition(f.p)
            f.p.y += 1.4
            f.v.set(Math.cos(a) * r, 4 + Math.random() * 6, Math.sin(a) * r)
          }
          kernel.scale.setScalar(0.0001)
        }
        since += dt
        swellV += ((1 - swell) * 130 - swellV * 9) * dt
        swell += swellV * dt
        corn.scale.setScalar(Math.max(0.0001, swell) * 1000)
        corn.rotation.z = Math.sin(t * 1.7) * 0.03
        fly.slice(0, bits.count).forEach((f, i) => {
          if (f.v.lengthSq() > 0) {
            f.v.y -= 14 * dt
            f.p.addScaledVector(f.v, dt)
            const g = Math.max(0.02, Math.hypot(f.p.x, f.p.z) > 17 ? -2.5 : 0) + (Math.hypot(f.p.x / 10.5, f.p.z / 8) < 1 ? 0.78 : 0)
            if (f.p.y < g + 0.1 && f.v.y < 0) {
              f.p.y = g + 0.1
              f.v.multiplyScalar(0.45)
              f.v.y = -f.v.y
              if (f.v.length() < 0.8) f.v.setScalar(0)
            }
          }
          bits.setMatrixAt(i, m.compose(f.p, q.setFromAxisAngle(s.set(0, 1, 0), i), s.set(1, 0.8 + (i % 3) * 0.15, 1.1)))
        })
        bits.instanceMatrix.needsUpdate = true
      },
      destroy() {
        bits.removeFromParent()
      },
    }
  },
})

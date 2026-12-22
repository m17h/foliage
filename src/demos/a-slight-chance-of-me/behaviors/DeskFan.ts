import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, pivot, whenReady } from '../lib/world'
import { storm } from '../lib/town'

export default defineBehavior({
  name: 'DeskFan',
  description: 'What the islanders do when they have had enough of you. Blows the storm across the desk and dries it out.',
  params: {
    push: { type: 'number', default: 17, min: 0, max: 60, step: 0.5, unit: 'm/s²', label: 'Push' },
    dries: { type: 'number', default: 0.3, min: 0, max: 2, step: 0.01, unit: 'cm/s', label: 'Shrinks the storm' },
    shelter: { type: 'entity', label: 'Shelter behind' },
    shelterSize: { type: 'number', default: 4.6, min: 0, max: 15, step: 0.1, unit: 'm', label: 'Shelter width' },
  },
  setup({ entity, params, game }) {
    let on = false
    let speed = 0
    let blades: THREE.Group
    let noise: ReturnType<typeof game.sound.play> = null
    const ready = whenReady(entity, (r) => {
      blades = pivot(r, 'Blades', 0, 10, 0.4)
    })
    const n = 60
    const wisps = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 0.03, 0.05),
      new THREE.MeshBasicMaterial({ color: '#f3f6ff', transparent: true, opacity: 0.42, depthWrite: false }),
      n,
    )
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const p = new THREE.Vector3()
    const s = new THREE.Vector3()
    wisps.frustumCulled = false
    game.scene.add(wisps)
    const w = Array.from({ length: n }, () => ({
      x: Math.random() * 40 - 20,
      y: Math.random() * 9 + 1,
      z: Math.random() * 24 - 12,
      l: 1 + Math.random() * 3,
      v: 0.7 + Math.random() * 0.6,
    }))
    game.events.on('fan', (v: boolean) => {
      on = v
      if (v) {
        noise = game.sound.play('builtin:wind-strong', { loop: true, volume: 1, fadeIn: 0.6 })
        game.sound.play('builtin:switch')
      } else {
        noise?.stop(1.2)
        noise = null
      }
    })
    return {
      update(dt) {
        speed = damp(speed, on ? 1 : 0, on ? 1.6 : 0.8, dt)
        if (ready()) blades.rotation.z += dt * speed * 26
        const st = storm(game)
        wisps.visible = speed > 0.03
        if (wisps.visible)
          w.forEach((a, i) => {
            a.x += dt * 42 * a.v * speed
            if (a.x > 22) {
              a.x = -22
              a.z = Math.random() * 26 - 13
              a.y = Math.random() * 9 + 0.8
            }
            m.compose(p.set((st?.x ?? 0) + a.x, a.y + Math.sin(a.x * 0.4 + i) * 0.3, (st?.z ?? 0) + a.z), q.identity(), s.set(a.l * speed, 1, 1))
            wisps.setMatrixAt(i, m)
          })
        wisps.instanceMatrix.needsUpdate = true
        if (st && speed > 0.2) {
          const h = params.shelter?.position
          const safe = !!h && st.x > h.x + 1.5 && Math.abs(st.z - h.z) < params.shelterSize
          if (!safe) {
            st.push(params.push * speed * dt, Math.sin(game.time.elapsed * 2) * 3 * dt)
            st.grow(-params.dries * speed * dt, true)
          }
        }
      },
      destroy() {
        wisps.removeFromParent()
        noise?.stop()
      },
    }
  },
})

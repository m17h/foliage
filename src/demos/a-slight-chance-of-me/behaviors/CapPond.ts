import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp } from '../lib/world'
import { wish } from '../lib/town'

export default defineBehavior({
  name: 'CapPond',
  description: 'A bottle cap that fills with rain. Its children (the ducks) drop in once there is something to float on.',
  params: {
    water: { type: 'color', default: '#58b9c4', label: 'Water color' },
    low: { type: 'number', default: 0.1, min: 0, max: 1, step: 0.01, unit: 'm', label: 'Empty level' },
    full: { type: 'number', default: 0.36, min: 0, max: 1, step: 0.01, unit: 'm', label: 'Full level' },
  },
  setup({ entity, params, game }) {
    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: params.water, roughness: 0.12, transparent: true, opacity: 0.86 }),
    )
    pool.receiveShadow = true
    entity.object3D.add(pool)
    let level = 0
    const drop: number[] = []
    return {
      update(dt) {
        const w = wish(entity)
        if (!w) return
        level = damp(level, w.progress, 5, dt)
        const y = params.low + (params.full - params.low) * level
        pool.position.y = y
        pool.scale.setScalar(level < 0.01 ? 0.0001 : 1.3 + level * 0.16)
        const t = game.time.elapsed
        entity.children.forEach((d, i) => {
          const land = level > 0.55 + i * 0.16
          drop[i] = damp(drop[i] ?? 0, land ? 1 : 0, 5, dt)
          if (land && drop[i] > 0.5 && !d.object3D.userData.quacked) {
            d.object3D.userData.quacked = true
            game.sound.play('sounds/quack.sound.json', { at: entity, pitch: 1 + i * 0.12 })
            game.sound.play('builtin:splash', { at: entity, volume: 0.4 })
          }
          const a = t * (0.22 + i * 0.05) + i * 2.1
          const r = 0.55 + 0.25 * Math.sin(i * 2 + t * 0.3)
          d.position.set(Math.cos(a) * r, y - 0.04 + Math.sin(t * 2 + i) * 0.02 + (1 - drop[i]) * 5, Math.sin(a) * r)
          d.rotation.set(0, -a + Math.PI, Math.sin(t * 2.4 + i) * 0.08)
          d.scale.setScalar(Math.max(0.0001, Math.min(1, drop[i] * 3)) * (0.9 - i * 0.12))
        })
      },
    }
  },
})

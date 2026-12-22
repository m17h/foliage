import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, ownMaterial, pivot, whenReady } from '../lib/world'
import { wish } from '../lib/town'

export default defineBehavior({
  name: 'OldTree',
  description: 'The bonsai on the hill: dry until it gets a proper soak, then green, then in blossom.',
  params: {
    dry: { type: 'color', default: '#b59a62', label: 'Dry leaves' },
    green: { type: 'color', default: '#6fa84a', label: 'Watered leaves' },
    petals: { type: 'effect', default: 'effects/petals.effect.json', label: 'Falling petals' },
  },
  setup({ entity, params, game }) {
    let leaves: THREE.MeshStandardMaterial[] = []
    let blooms: THREE.Group
    let crown: THREE.Group
    let wet = 0
    let open = 0
    let falling = false
    const c = new THREE.Color()
    const ready = whenReady(entity, (r) => {
      leaves = ownMaterial(r, 'BonsaiLeaf')
      blooms = pivot(r, 'Blooms', 0, 1.6, 0)
      crown = pivot(r, 'Leaves', 0, 1.6, 0)
    })
    return {
      update(dt) {
        if (!ready()) return
        const w = wish(entity)
        const t = game.time.elapsed
        wet = damp(wet, w?.progress ?? 0, 4, dt)
        open = damp(open, w?.done ? 1 : 0, 2.4, dt)
        for (const m of leaves) m.color.set(params.dry).lerp(c.set(params.green), wet)
        const sway = Math.sin(t * 0.9) * 0.012
        const puff = 0.9 + wet * 0.12
        crown.scale.setScalar(puff)
        crown.rotation.z = sway
        blooms.scale.setScalar(Math.max(0.0001, open * 1000 * puff))
        blooms.rotation.z = sway
        if (w?.done && !falling && params.petals) {
          falling = true
          const p = new THREE.Vector3()
          entity.getWorldPosition(p)
          p.y += 2.2
          game.effects.spawn(params.petals, p, { loop: true })
        }
      },
    }
  },
})

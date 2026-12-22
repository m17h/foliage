import * as THREE from 'three'
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'FishShoal',
  description: 'A shoal circling its spot. It scatters when the submarine comes close.',
  params: {
    count: { type: 'number', default: 12, min: 1, max: 60, step: 1, label: 'Fish' },
    kind: {
      type: 'select',
      options: [
        { value: '1', label: 'Coral' },
        { value: '2', label: 'Glass' },
        { value: '3', label: 'Amber' },
        { value: '4', label: 'Slate' },
      ],
      default: '1',
      label: 'Kind',
    },
    area: { type: 'vec3', default: [5, 2, 0], label: 'Area', description: 'How far to each side and up and down it swims.' },
    size: { type: 'number', default: 0.7, min: 0.1, max: 3, label: 'Size' },
    pace: { type: 'number', default: 1.5, min: 0.2, max: 6, unit: 'm/s', label: 'Speed' },
  },
  setup({ entity, params, game }) {
    const fish: { e: any; x: number; y: number; vx: number; vy: number; s: number; o: number }[] = []
    return {
      start() {
        for (let i = 0; i < params.count; i++) {
          const s = params.size * (0.7 + Math.random() * 0.6)
          const e = game.spawn(
            {
              name: 'Fish',
              components: { sprite: { image: `assets/art/life/fish-${params.kind}.sprite.json`, order: i } },
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [s, s, 1] },
            },
            { parent: entity },
          )
          fish.push({
            e,
            x: (Math.random() - 0.5) * params.area.x,
            y: (Math.random() - 0.5) * params.area.y,
            vx: 1,
            vy: 0,
            s,
            o: Math.random() * 6.28,
          })
        }
      },
      update(dt) {
        const cam = game.getEntity('main-camera')
        if (cam && Math.abs(cam.position.x - entity.position.x) + Math.abs(cam.position.y - entity.position.y) > 45) return
        const t = game.time.elapsed * params.pace * 0.32
        const sub = game.getEntity('dunnock')
        const sx = (sub?.position.x ?? 999) - entity.position.x
        const sy = (sub?.position.y ?? 999) - entity.position.y
        const k = Math.min(dt, 0.05)
        for (const f of fish) {
          const a = t * (2 / Math.max(1, params.area.x * 0.4)) + f.o * 0.16
          const gx = Math.cos(a) * params.area.x + Math.cos(f.o) * 1.1
          const gy = Math.sin(a * 2) * params.area.y * 0.6 + Math.sin(f.o * 3 + t) * 0.8
          let ax = (gx - f.x) * 0.9
          let ay = (gy - f.y) * 0.9
          const dx = f.x - sx
          const dy = f.y - sy
          const d = Math.hypot(dx, dy)
          if (d < 2.8) {
            const s = (2.8 - d) * 14
            ax += (dx / (d || 1)) * s
            ay += (dy / (d || 1)) * s
          }
          f.vx += ax * k
          f.vy += ay * k
          const v = Math.hypot(f.vx, f.vy)
          const m = d < 3.4 ? params.pace * 3.4 : params.pace
          if (v > m) {
            f.vx *= 1 - (1 - m / v) * 0.12
            f.vy *= 1 - (1 - m / v) * 0.12
          }
          f.x += f.vx * k
          f.y += f.vy * k
          f.e.position.set(f.x, f.y, 0)
          const side = f.vx < 0 ? -1 : 1
          f.e.scale.x += (side * f.s * (1 + Math.sin(game.time.elapsed * 11 + f.o * 9) * 0.06) - f.e.scale.x) * Math.min(1, 9 * k)
          f.e.rotation.z = Math.atan2(f.vy, Math.abs(f.vx) + 0.6) * side * 0.7
        }
      },
    }
  },
})

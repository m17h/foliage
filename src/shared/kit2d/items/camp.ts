/** Camp: a campfire that flickers and lights, a tent, a bedroll and a log seat. */
import { item, type KitItemDef } from '../item'
import { bark, planks, stones } from '../patterns'
import { ball, box, cyl, hull, pole, type Shape } from '../shapes'
import { flame } from './indoor'

export const CAMP: KitItemDef[] = [
  item({ id: 'campfire', name: 'Campfire', category: 'village', tags: ['campfire', 'fire', 'camp', 'light', 'cooking'], anims: { idle: { frames: 6, fps: 10 } }, still: 'idle', glow: true, light: { color: '#ff9a3c', intensity: 3, range: 8, height: 0.6 }, collide: { top: { shape: 'capsule', size: [0.9, 0.45], offset: [0, 0.3] } }, model: (c) => {
    const out: Shape[] = []
    const zc = -0.5
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      out.push(ball([Math.cos(a) * 0.45, 0.08, zc + Math.sin(a) * 0.4], [0.13, 0.1, 0.12], { mat: i % 2 ? 'stone' : 'rock', part: `stone${i}`, pattern: stones({ size: 0.2 }) }))
    }
    out.push(pole([-0.3, 0.06, zc + 0.1], [0.3, 0.16, zc - 0.1], 0.07, { mat: 'log', part: 'log1', pattern: bark() }))
    out.push(pole([0.25, 0.06, zc + 0.15], [-0.2, 0.18, zc - 0.15], 0.07, { mat: 'log', part: 'log2', pattern: bark() }))
    out.push(...flame([0, 0.12, zc], 0.5, c.t, 2), ...flame([0.1, 0.1, zc + 0.05], 0.32, (c.t + 0.5) % 1, 5))
    return out
  } }),
  item({ id: 'tent', name: 'Tent', category: 'village', tags: ['tent', 'camp', 'shelter'], model: () => [
    hull([0, 0, -1.2], [
      { n: [1.3, 1, 0], d: 1.3 },
      { n: [-1.3, 1, 0], d: 1.3 },
      { n: [0, -1, 0], d: 0 },
      { n: [0, 0, 1], d: 1.05 },
      { n: [0, 0, -1], d: 1.05 },
    ], 2, { mat: 'cloth-white', part: 'tent', pattern: (p) => (p[2] > 1.0 && Math.abs(p[0]) < (1.3 - p[1]) * 0.5 ? { mat: 'window-dark' } : Math.abs(p[0]) < 0.04 ? -0.2 : 0) }),
    pole([0, 0, 0.0], [0, 1.4, -0.12], 0.035, { mat: 'wood', part: 'pole' }),
  ] }),
  item({ id: 'bedroll', name: 'Bedroll', category: 'village', tags: ['bedroll', 'camp', 'sleep', 'blanket'], flat: true, collide: 'none', model: () => [box([0, 0, -0.95], [0.75, 0.1, 1.8], { mat: 'cloth-green', part: 'roll', pattern: (p) => (p[2] < -0.55 ? { mat: 'cloth-white' } : null) }), cyl([-0.38, 0.12, -1.78], 0.12, 0.76, { mat: 'cloth-green', part: 'pillow', rot: [0, 0, -90] })] }),
  item({ id: 'log-seat', name: 'Log seat', category: 'village', tags: ['log', 'seat', 'camp', 'bench'], model: () => [cyl([-0.75, 0.22, -0.3], 0.22, 1.5, { mat: 'bark', part: 'log', rot: [0, 0, -90], pattern: (p, n) => (Math.abs(n[1]) > 0.9 ? { mat: 'plank' } : n[0] < 0.5 && p[0] < -0.12 ? planks('y', 1)(p, n, p) : bark()(p, n, p)) })] }),
]

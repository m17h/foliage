/**
 * Indoors and dungeon: furniture, chests and doors (closed and open),
 * torches and braziers that flicker, pillars, stairs, rugs, levers, spikes
 * and pressure plates.
 */
import { item, type KitItemDef, type ModelContext } from '../item'
import { bands, bricks, combine, planks, speckle, stones } from '../patterns'
import { ball, box, cone, cyl, hull, pole, rng, wedge, type Shape, type Vec3 } from '../shapes'
import { TILE_Z } from './village'

/** A flame of three nested glowing blobs that sways with `t` (0..1). */
export function flame(at: Vec3, size: number, t: number, seed = 1): Shape[] {
  const a = t * Math.PI * 2
  const rand = rng(seed + Math.floor(t * 8))
  const sway = Math.sin(a) * 0.12 * size
  const h = size * (1 + Math.sin(a * 2 + seed) * 0.12 + (rand() - 0.5) * 0.08)
  return [
    ball([at[0] + sway * 0.3, at[1] + h * 0.42, at[2]], [size * 0.42, h * 0.55, size * 0.4], { mat: 'flame', part: 'flame', noShadow: true }),
    cone([at[0] + sway * 0.5, at[1] + h * 0.3, at[2] + 0.02], size * 0.3, h * 0.95, { mat: 'fire', part: 'flame-mid', noShadow: true }),
    ball([at[0] + sway * 0.2, at[1] + h * 0.3, at[2] + 0.05], [size * 0.16, h * 0.28, size * 0.14], { mat: 'glow', part: 'flame-core', noShadow: true }),
  ]
}

const flicker = { idle: { frames: 6, fps: 10 } }

function chest(open: boolean, mat = 'plank', trim = 'gold'): () => Shape[] {
  return () => {
    const zc = -0.42
    const w = 0.9
    const d = 0.6
    const h = 0.5
    const wood = combine(planks('x', 0.5, { vary: 0.03 }), speckle(0.04, 10))
    const out: Shape[] = [
      box([0, 0, zc], [w, h, d], { mat, part: 'body', pattern: (p, n) => (Math.abs(Math.abs(p[0]) - w / 2) < 0.08 || p[1] < 0.07 ? { mat: trim } : wood(p, n, p)) }),
    ]
    if (open) {
      // Lid swung back, gold inside.
      out.push(box([0, h - 0.02, zc], [w - 0.08, 0.1, d - 0.08], { mat: 'gold', part: 'treasure', pattern: (p) => ((Math.floor(p[0] * 30) + Math.floor(p[2] * 30)) % 3 === 0 ? 0.15 : 0) }))
      out.push(box([0, h, zc - d / 2 - 0.02], [w, 0.5, 0.12], { mat, part: 'lid', rot: [-15, 0, 0], pattern: (p) => (Math.abs(Math.abs(p[0]) - w / 2) < 0.08 ? { mat: trim } : null) }))
      out.push(ball([0.15, h + 0.08, zc + 0.05], 0.07, { mat: 'gem-red', part: 'gem', noShadow: true }))
    } else {
      out.push(cyl([-w / 2, h, zc], d / 2, w, { mat, part: 'lid', rot: [0, 0, -90], cut: [{ n: [1, 0, 0], d: 0 }], pattern: (p) => (Math.abs(p[1] - 0.06) < 0.06 || Math.abs(p[1] - w + 0.06) < 0.06 ? { mat: trim } : null) }))
      out.push(box([0, h - 0.12, zc + d / 2], [0.16, 0.2, 0.05], { mat: trim, part: 'lock' }))
    }
    return out
  }
}

function door(open: boolean, dungeon = false): () => Shape[] {
  return () => {
    const frameMat = dungeon ? 'stone' : 'plank-dark'
    const out: Shape[] = [
      box([-0.72, 0, -0.2], [0.3, 2.3, 0.4], { mat: frameMat, part: 'jamb-l', pattern: dungeon ? stones({ size: 0.25 }) : undefined }),
      box([0.72, 0, -0.2], [0.3, 2.3, 0.4], { mat: frameMat, part: 'jamb-r', pattern: dungeon ? stones({ size: 0.25 }) : undefined }),
      box([0, 2.3, -0.2], [1.74, 0.34, 0.4], { mat: frameMat, part: 'lintel', pattern: dungeon ? stones({ size: 0.25 }) : undefined }),
    ]
    const leaf = combine(planks('x', 0.19, { seed: 3 }), bands('iron', [0.4, 1.8], 0.08))
    if (open) {
      out.push(box([0, 0, -0.32], [1.14, 2.28, 0.1], { mat: 'window-dark', part: 'opening' }))
      out.push(box([-0.55, 0, -0.1], [0.08, 2.2, 1.0], { mat: 'plank', part: 'leaf', pattern: (p) => leaf([p[2], p[1], p[0]], [0, 0, 1], p) }))
    } else {
      out.push(box([0, 0, -0.2], [1.14, 2.28, 0.14], { mat: 'plank', part: 'leaf', pattern: leaf }))
      out.push(ball([0.35, 1.1, -0.1], 0.06, { mat: 'iron', part: 'ring', noShadow: true }))
    }
    return out
  }
}

function torch(c: ModelContext): Shape[] {
  return [
    box([0, 0.9, -0.12], [0.14, 0.22, 0.06], { mat: 'iron', part: 'bracket' }),
    pole([0, 1.0, -0.06], [0, 1.45, 0.08], 0.05, { mat: 'wood', part: 'stick' }),
    cyl([0, 1.42, 0.07], 0.08, 0.1, { mat: 'iron', part: 'cup' }),
    ...flame([0, 1.5, 0.08], 0.26, c.t, 3),
  ]
}

function brazier(c: ModelContext): Shape[] {
  return [
    cyl([0, 0, -0.4], 0.08, 0.7, { mat: 'iron', part: 'stand' }),
    cyl([0, 0, -0.4], 0.3, 0.06, { mat: 'iron', part: 'foot' }),
    cyl([0, 0.7, -0.4], 0.24, 0.32, { r1: 0.42, mat: 'iron', part: 'bowl', pattern: bands('copper', [0.24], 0.05) }),
    ...flame([-0.1, 0.95, -0.38], 0.42, c.t, 7),
    ...flame([0.12, 0.95, -0.42], 0.34, (c.t + 0.4) % 1, 9),
  ]
}

function spikes(c: ModelContext): Shape[] {
  // Rise, hold, sink: t 0..1.
  const t = c.t
  const up = t < 0.15 ? t / 0.15 : t < 0.55 ? 1 : t < 0.75 ? 1 - (t - 0.55) / 0.2 : 0
  const out: Shape[] = [box([0, 0, -TILE_Z / 2], [0.96, 0.08, TILE_Z * 0.96], { mat: 'stone-dark', part: 'plate', pattern: (p) => ((Math.round(p[0] * 3.3) + Math.round(p[2] * 3.3)) % 2 === 0 && Math.abs(p[0] * 3.3 - Math.round(p[0] * 3.3)) < 0.25 ? -0.25 : 0) })]
  if (up > 0.05) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out.push(cone([(i - 1) * 0.3, 0.06, -TILE_Z / 2 + (j - 1) * 0.36], 0.08, 0.5 * up, { mat: 'metal', part: `spike${i}${j}` }))
  }
  return out
}

const INDOOR_ITEMS: KitItemDef[] = [
  item({ id: 'table', name: 'Table', category: 'indoor', tags: ['table', 'furniture', 'tavern', 'kitchen', 'wood'], model: () => [
    box([0, 0.72, -0.5], [1.4, 0.1, 0.8], { mat: 'plank', part: 'top', pattern: planks('z', 0.2) }),
    ...([[-0.6, -0.15], [0.6, -0.15], [-0.6, -0.85], [0.6, -0.85]] as const).map(([x, z], i) => box([x, 0, z], [0.1, 0.72, 0.1], { mat: 'wood', part: `leg${i}` })),
  ] }),
  item({ id: 'chair', name: 'Chair', category: 'indoor', tags: ['chair', 'seat', 'furniture', 'wood'], model: () => [
    box([0, 0.42, -0.3], [0.45, 0.07, 0.45], { mat: 'plank', part: 'seat', pattern: planks('z', 0.15) }),
    box([0, 0.42, -0.5], [0.45, 0.55, 0.06], { mat: 'plank', part: 'back', pattern: planks('y', 0.11) }),
    ...([[-0.18, -0.1], [0.18, -0.1], [-0.18, -0.5], [0.18, -0.5]] as const).map(([x, z], i) => box([x, 0, z], [0.06, 0.42, 0.06], { mat: 'wood', part: `leg${i}` })),
  ] }),
  item({ id: 'stool', name: 'Stool', category: 'indoor', tags: ['stool', 'seat', 'tavern'], model: () => [cyl([0, 0.4, -0.22], 0.2, 0.06, { mat: 'plank', part: 'seat' }), ...[0, 1, 2].map((i) => { const a = (i / 3) * Math.PI * 2; return pole([Math.cos(a) * 0.14, 0, -0.22 + Math.sin(a) * 0.14], [Math.cos(a) * 0.08, 0.4, -0.22 + Math.sin(a) * 0.08], 0.03, { mat: 'wood', part: `leg${i}` }) })] }),
  item({ id: 'bed', name: 'Bed', category: 'indoor', tags: ['bed', 'furniture', 'bedroom', 'inn', 'rest'], model: () => [
    box([0, 0, -1.05], [1.1, 0.4, 2.0], { mat: 'wood', part: 'frame', pattern: planks('y', 0.2) }),
    box([0, 0.4, -1.0], [1.0, 0.16, 1.85], { mat: 'cloth-white', part: 'mattress' }),
    ball([0, 0.6, -1.7], [0.38, 0.1, 0.22], { mat: 'cloth-white', part: 'pillow' }),
    box([0, 0.5, -0.75], [1.04, 0.14, 1.3], { mat: 'cloth-red', part: 'blanket', pattern: (p) => (Math.abs(p[2] + 0.55) < 0.05 ? { mat: 'cloth-yellow' } : null) }),
    box([0, 0, -2.05], [1.1, 1.0, 0.1], { mat: 'wood', part: 'head', pattern: planks('x', 0.22) }),
    box([0, 0, -0.05], [1.1, 0.6, 0.1], { mat: 'wood', part: 'foot', pattern: planks('x', 0.22) }),
  ] }),
  item({ id: 'bookshelf', name: 'Bookshelf', category: 'indoor', tags: ['shelf', 'books', 'library', 'furniture', 'study'], model: () => {
    const out: Shape[] = [box([0, 0, -0.3], [1.3, 2.0, 0.4], { mat: 'wood', part: 'case', pattern: planks('x', 0.33) }), box([0, 0.06, -0.13], [1.18, 1.86, 0.06], { mat: 'plank-dark', part: 'back' })]
    const rand = rng(5)
    const colors = ['cloth-red', 'cloth-blue', 'cloth-green', 'cloth-yellow', 'cloth-purple', 'leather']
    for (let s = 0; s < 4; s++) {
      const y = 0.08 + s * 0.48
      out.push(box([0, y + 0.42, -0.1], [1.2, 0.05, 0.36], { mat: 'wood', part: `shelf${s}` }))
      let x = -0.55
      while (x < 0.52) {
        const bw = 0.06 + rand() * 0.06
        const bh = 0.26 + rand() * 0.12
        out.push(box([x + bw / 2, y, -0.07], [bw, bh, 0.24], { mat: colors[Math.floor(rand() * colors.length)]!, part: `books${s}` }))
        x += bw + 0.01
      }
    }
    return out
  } }),
  item({ id: 'shelf', name: 'Shelf', category: 'indoor', tags: ['shelf', 'kitchen', 'storage', 'pots'], model: () => {
    const out: Shape[] = [box([0, 0, -0.25], [1.2, 1.5, 0.35], { mat: 'wood', part: 'case', pattern: planks('x', 0.3) }), box([0, 0.05, -0.1], [1.1, 1.4, 0.05], { mat: 'plank-dark', part: 'back' })]
    for (let s = 0; s < 2; s++) {
      const y = 0.1 + s * 0.7
      out.push(box([0, y + 0.6, -0.07], [1.1, 0.05, 0.3], { mat: 'wood', part: `shelf${s}` }))
      for (let i = 0; i < 3; i++) out.push(cyl([-0.35 + i * 0.35, y, -0.02], 0.1, 0.22 + (i % 2) * 0.08, { r1: 0.07, mat: i === 1 ? 'copper' : 'cloth-white', part: `pot${s}${i}` }))
    }
    return out
  } }),
  item({ id: 'chest', name: 'Chest', category: 'indoor', tags: ['chest', 'treasure', 'loot', 'closed', 'container'], model: chest(false) }),
  item({ id: 'chest-open', name: 'Chest (open)', category: 'indoor', tags: ['chest', 'treasure', 'loot', 'open', 'gold'], model: chest(true) }),
  item({ id: 'chest-iron', name: 'Iron chest', category: 'indoor', tags: ['chest', 'treasure', 'dungeon', 'closed'], model: chest(false, 'iron', 'gold') }),
  item({ id: 'door', name: 'Door', category: 'indoor', tags: ['door', 'closed', 'entrance', 'wood'], collide: { top: 'base', side: 'body' }, model: door(false) }),
  item({ id: 'door-open', name: 'Door (open)', category: 'indoor', tags: ['door', 'open', 'entrance'], collide: { top: { shape: 'box', size: [0.3, 0.3], offset: [-0.72, 0.14] }, side: 'none' }, model: door(true) }),
  item({ id: 'dungeon-door', name: 'Dungeon door', category: 'indoor', tags: ['door', 'dungeon', 'stone', 'closed', 'gate'], model: door(false, true) }),
  item({ id: 'dungeon-door-open', name: 'Dungeon door (open)', category: 'indoor', tags: ['door', 'dungeon', 'open'], collide: { top: { shape: 'box', size: [0.3, 0.3], offset: [-0.72, 0.14] }, side: 'none' }, model: door(true, true) }),
  item({ id: 'torch', name: 'Wall torch', category: 'indoor', tags: ['torch', 'light', 'fire', 'dungeon', 'wall'], anims: flicker, still: 'idle', glow: true, collide: 'none', sortOffset: -0.3, light: { color: '#ff9a3c', intensity: 2.2, range: 5.5, height: 1.5 }, model: torch }),
  item({ id: 'brazier', name: 'Brazier', category: 'indoor', tags: ['brazier', 'fire', 'light', 'dungeon', 'camp'], anims: flicker, still: 'idle', glow: true, light: { color: '#ff8a32', intensity: 2.6, range: 6.5, height: 1.1 }, model: brazier }),
  item({ id: 'candle', name: 'Candle', category: 'indoor', tags: ['candle', 'light', 'fire', 'table'], anims: flicker, still: 'idle', glow: true, collide: 'none', light: { color: '#ffc46a', intensity: 1.2, range: 3, height: 0.35 }, model: (c) => [cyl([0, 0, -0.1], 0.05, 0.22, { mat: 'cloth-white', part: 'wax' }), cyl([0, 0, -0.1], 0.1, 0.03, { mat: 'copper', part: 'dish' }), ...flame([0, 0.22, -0.1], 0.1, c.t, 4)] }),
  item({ id: 'pillar', name: 'Pillar', category: 'indoor', tags: ['pillar', 'column', 'stone', 'temple', 'dungeon'], model: () => [
    box([0, 0, -0.45], [0.8, 0.25, 0.8], { mat: 'stone', part: 'base', pattern: stones({ size: 0.3 }) }),
    cyl([0, 0.25, -0.45], 0.3, 2.4, { r1: 0.27, mat: 'marble', part: 'shaft', pattern: (p) => (Math.sin(Math.atan2(p[2], p[0]) * 10) > 0.75 ? -0.14 : 0) }),
    box([0, 2.65, -0.45], [0.78, 0.25, 0.78], { mat: 'stone', part: 'top', pattern: stones({ size: 0.3 }) }),
  ] }),
  item({ id: 'pillar-broken', name: 'Broken pillar', category: 'indoor', tags: ['pillar', 'ruin', 'stone', 'broken'], model: () => [
    box([0, 0, -0.45], [0.8, 0.25, 0.8], { mat: 'stone', part: 'base', pattern: stones({ size: 0.3 }) }),
    cyl([0, 0.25, -0.45], 0.3, 1.2, { mat: 'marble', part: 'shaft', cut: [{ n: [0.4, 1, 0.2], d: 1.25 }], pattern: speckle(0.08, 9) }),
    ball([0.55, 0.12, -0.1], [0.25, 0.14, 0.2], { mat: 'marble', part: 'chunk' }),
  ] }),
  item({ id: 'stairs-down', name: 'Stairs down', category: 'indoor', tags: ['stairs', 'steps', 'dungeon', 'exit', 'down'], flat: true, collide: 'none', model: () => {
    const out: Shape[] = [box([0, 0, -TILE_Z], [1.6, 0.25, TILE_Z * 2], { mat: 'stone-dark', part: 'rim', pattern: stones({ size: 0.3, plane: 'xz' }) })]
    for (let i = 0; i < 4; i++) out.push(box([0, 0.2 - i * 0.02, -0.2 - i * 0.55], [1.2, 0.08, 0.5], { mat: 'stone', part: `step${i}`, pattern: (p) => (p[2] > 0.18 ? -0.08 - i * 0.12 : -i * 0.12) }))
    return out
  } }),
  item({ id: 'stairs-up', name: 'Stairs up', category: 'indoor', tags: ['stairs', 'steps', 'up'], model: () => Array.from({ length: 5 }, (_, i) => box([0, 0, -0.2 - i * 0.35], [1.2, 0.22 * (i + 1), 0.4], { mat: 'stone', part: `step${i}`, pattern: stones({ size: 0.3, seed: i }) })) }),
  item({ id: 'rug', name: 'Rug', category: 'indoor', tags: ['rug', 'carpet', 'floor', 'decoration'], flat: true, collide: 'none', model: () => [box([0, 0, -TILE_Z], [2.0, 0.03, TILE_Z * 1.9], { mat: 'cloth-red', part: 'rug', pattern: (p) => { const e = Math.min(1.0 - Math.abs(p[0]), TILE_Z * 0.95 - Math.abs(p[2])); return e < 0.1 ? { mat: 'cloth-yellow' } : e < 0.22 ? { mat: 'cloth-blue' } : Math.abs(Math.abs(p[0]) - Math.abs(p[2]) * 0.8) < 0.08 ? { mat: 'cloth-yellow' } : null } })] }),
  item({ id: 'rug-round', name: 'Round rug', category: 'indoor', tags: ['rug', 'carpet', 'floor'], flat: true, collide: 'none', model: () => [cyl([0, 0, -TILE_Z * 0.7], 0.9, 0.03, { mat: 'cloth-blue', part: 'rug', pattern: (p) => { const r = Math.hypot(p[0], p[2]); return r > 0.78 ? { mat: 'cloth-yellow' } : Math.abs(r - 0.45) < 0.08 ? { mat: 'cloth-white' } : null } })] }),
  item({ id: 'lever', name: 'Lever', category: 'indoor', tags: ['lever', 'switch', 'puzzle', 'off'], collide: 'none', model: () => [box([0, 0, -0.2], [0.4, 0.2, 0.3], { mat: 'stone-dark', part: 'base', pattern: stones({ size: 0.2 }) }), pole([0, 0.15, -0.2], [-0.25, 0.6, -0.2], 0.04, { mat: 'iron', part: 'arm' }), ball([-0.25, 0.62, -0.2], 0.07, { mat: 'cloth-red', part: 'knob' })] }),
  item({ id: 'lever-on', name: 'Lever (on)', category: 'indoor', tags: ['lever', 'switch', 'puzzle', 'on'], collide: 'none', model: () => [box([0, 0, -0.2], [0.4, 0.2, 0.3], { mat: 'stone-dark', part: 'base', pattern: stones({ size: 0.2 }) }), pole([0, 0.15, -0.2], [0.25, 0.6, -0.2], 0.04, { mat: 'iron', part: 'arm' }), ball([0.25, 0.62, -0.2], 0.07, { mat: 'gem-green', part: 'knob' })] }),
  item({ id: 'spikes', name: 'Spikes', category: 'indoor', tags: ['spikes', 'trap', 'danger', 'dungeon', 'hazard'], anims: { idle: { frames: 8, fps: 6 } }, still: 'idle', collide: 'none', flat: false, model: spikes }),
  item({ id: 'pressure-plate', name: 'Pressure plate', category: 'indoor', tags: ['plate', 'switch', 'trap', 'puzzle', 'floor'], flat: true, collide: 'none', model: () => [box([0, 0, -TILE_Z / 2], [0.8, 0.08, TILE_Z * 0.78], { mat: 'stone', part: 'plate', pattern: (p, n) => (n[1] > 0.9 && (Math.abs(Math.abs(p[0]) - 0.32) < 0.04 || Math.abs(Math.abs(p[2]) - TILE_Z * 0.32) < 0.04) ? -0.25 : 0) })] }),
  item({ id: 'pot', name: 'Pot', category: 'indoor', tags: ['pot', 'vase', 'jar', 'breakable', 'dungeon'], model: () => [ball([0, 0.3, -0.3], [0.28, 0.32, 0.28], { mat: 'copper', part: 'pot', cut: [{ n: [0, -1, 0], d: 0.28 }, { n: [0, 1, 0], d: 0.25 }], pattern: bands('mud', [0.05], 0.06) }), cyl([0, 0.52, -0.3], 0.13, 0.12, { r1: 0.16, mat: 'copper', part: 'neck' })] }),
  item({ id: 'cauldron', name: 'Cauldron', category: 'indoor', tags: ['cauldron', 'witch', 'potion', 'magic', 'kitchen'], model: () => [ball([0, 0.4, -0.45], [0.45, 0.4, 0.42], { mat: 'iron', part: 'pot', cut: [{ n: [0, 1, 0], d: 0.18 }], pattern: (p, n) => (n[1] > 0.95 ? { mat: 'potion-green', light: 0.1 } : null) }), ...[0, 1, 2].map((i) => { const a = (i / 3) * Math.PI * 2 + 0.5; return pole([Math.cos(a) * 0.3, 0.15, -0.45 + Math.sin(a) * 0.3], [Math.cos(a) * 0.36, 0, -0.45 + Math.sin(a) * 0.36], 0.04, { mat: 'iron', part: `leg${i}` }) })] }),
  item({ id: 'bones', name: 'Bones', category: 'indoor', tags: ['bones', 'skull', 'dungeon', 'spooky'], collide: 'none', model: () => [ball([0, 0.12, -0.2], [0.14, 0.12, 0.13], { mat: 'bone', part: 'skull', pattern: (p, n) => (n[2] > 0.5 && Math.abs(Math.abs(p[0]) - 0.05) < 0.03 && Math.abs(p[1]) < 0.03 ? { mat: 'black' } : null) }), pole([-0.4, 0.04, -0.3], [-0.05, 0.04, -0.1], 0.03, { mat: 'bone', part: 'b1' }), pole([0.1, 0.04, -0.45], [0.45, 0.04, -0.25], 0.03, { mat: 'bone', part: 'b2' })] }),
  item({ id: 'banner', name: 'Banner', category: 'indoor', tags: ['banner', 'flag', 'castle', 'wall', 'decoration'], collide: 'none', sortOffset: -0.3, model: () => [pole([-0.4, 2.3, -0.08], [0.4, 2.3, -0.08], 0.03, { mat: 'gold', part: 'rod' }), hull([0, 1.5, -0.06], [{ n: [1, 0, 0], d: 0.34 }, { n: [-1, 0, 0], d: 0.34 }, { n: [0, 1, 0], d: 0.78 }, { n: [0.5, -1, 0], d: 0.62 }, { n: [-0.5, -1, 0], d: 0.62 }, { n: [0, 0, 1], d: 0.02 }, { n: [0, 0, -1], d: 0.02 }], 1, { mat: 'cloth-red', part: 'cloth', pattern: (p) => (Math.abs(p[0]) < 0.12 && Math.abs(p[1] - 0.15) < 0.15 ? { mat: 'gold' } : null) })] }),
  item({ id: 'dungeon-wall', name: 'Dungeon wall', category: 'indoor', tags: ['wall', 'dungeon', 'stone', 'brick'], model: () => [box([0, 0, -TILE_Z / 2], [1, 2.2, TILE_Z], { mat: 'stone-dark', part: 'wall', pattern: (p, n) => (n[1] > 0.9 ? stones({ size: 0.3, plane: 'xz' })(p, n, p) : bricks({ w: 0.5, h: 0.3, seed: 8 })(p, n, p)) })] }),
  item({ id: 'wooden-wall', name: 'Wooden wall', category: 'indoor', tags: ['wall', 'wood', 'house', 'interior'], model: () => [box([0, 0, -TILE_Z / 2], [1, 2.2, TILE_Z * 0.4], { mat: 'plank', part: 'wall', pattern: combine(planks('x', 0.25), speckle(0.04)) })] }),
  item({ id: 'ramp', name: 'Ramp', category: 'indoor', tags: ['ramp', 'slope'], model: () => [wedge([0, 0, -TILE_Z / 2], [1, 0.6, TILE_Z], { mat: 'stone', part: 'ramp', pattern: stones({ size: 0.3 }) })] }),
]

export const INDOOR: KitItemDef[] = INDOOR_ITEMS

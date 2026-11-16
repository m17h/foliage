/**
 * Platformer pieces (side view): platforms of grass, wood and stone, a
 * moving platform, a spring, a checkpoint flag, a door, a ladder, vines,
 * and background trees, hills and mountains for parallax layers.
 */
import { item, type KitItemDef, type ModelContext } from '../item'
import { bands, combine, leaves, planks, rocky, speckle, stones } from '../patterns'
import { ball, box, cone, cyl, hull, pole, rng, type Shape, type Vec3 } from '../shapes'

const SIDE = ['side'] as const

/** A floating block of earth with a grass top, `w` meters wide; its top is at the feet (y = 0), the earth hangs below. */
function grassBlock(w: number, seed: number): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const out: Shape[] = [
      box([0, -0.9, -0.5], [w, 0.9, 1], { mat: 'dirt', part: 'earth', pattern: combine(stones({ size: 0.28, seed, joint: 0.08 }), speckle(0.06, 10)) }),
      box([0, -0.18, -0.5], [w + 0.08, 0.2, 1.04], { mat: 'grass', part: 'grass', pattern: (p, n) => (n[1] < 0.5 && p[1] < 0.1 && Math.sin(p[0] * 20 + Math.sin(p[0] * 7) * 2) > 0.2 ? { mat: 'grass', light: -0.15 } : leaves({ scale: 8, bend: 0.25, holes: 0 })(p, n, p)) }),
    ]
    // Grass tufts hanging over the edge.
    for (let x = -w / 2 + 0.15; x < w / 2; x += 0.3 + rand() * 0.2) out.push(cone([x, -0.08, 0.02], 0.09, 0.14, { mat: 'grass', part: 'grass', rot: [180, 0, 0] }))
    return out
  }
}

function plankPlatform(w: number): () => Shape[] {
  return () => [
    box([0, -0.22, -0.5], [w, 0.22, 1], { mat: 'plank', part: 'deck', pattern: planks('y', 0.11, { seed: 4, along: 'x', joins: 1.1 }) }),
    ...[-w / 2 + 0.25, w / 2 - 0.25].map((x, i) => pole([x, -0.22, -0.02], [x + (i ? -0.35 : 0.35), -0.7, -0.02], 0.05, { mat: 'wood', part: `brace${i}` })),
  ]
}

function stonePlatform(w: number): () => Shape[] {
  return () => [box([0, -0.6, -0.5], [w, 0.6, 1], { mat: 'stone', part: 'stone', pattern: stones({ size: 0.3, seed: 9 }) }), box([0, -0.1, -0.5], [w + 0.06, 0.1, 1.02], { mat: 'stone-dark', part: 'cap' })]
}

function flag(c: ModelContext): Shape[] {
  const a = c.t * Math.PI * 2
  const out: Shape[] = [cyl([0, 0, -0.1], 0.18, 0.12, { mat: 'stone', part: 'base' }), cyl([0, 0, -0.1], 0.04, 2.2, { mat: 'metal', part: 'pole' }), ball([0, 2.22, -0.1], 0.07, { mat: 'gold', part: 'top' })]
  // The cloth: four strips waving.
  for (let i = 0; i < 4; i++) {
    const x = 0.05 + i * 0.2
    const wave = Math.sin(a - i * 0.9) * 0.06 * (i + 1) * 0.5
    out.push(box([x + 0.1, 1.55 + wave, -0.1], [0.21, 0.5, 0.03], { mat: 'cloth-red', part: 'cloth', rot: [0, Math.sin(a - i) * 12, 0], pattern: i === 1 ? (p) => (p[1] > 0.15 && p[1] < 0.35 ? { mat: 'cloth-white' } : null) : undefined }))
  }
  return out
}

function spring(c: ModelContext): Shape[] {
  // Squash and recoil.
  const t = c.t
  const s = t < 0.2 ? 1 - t * 2.5 : t < 0.5 ? 0.5 + (t - 0.2) * 2.5 : 1.25 - (t - 0.5) * 0.5
  const h = 0.45 * s
  const out: Shape[] = [box([0, 0, -0.3], [0.7, 0.1, 0.5], { mat: 'iron', part: 'base' })]
  const coils = 4
  for (let i = 0; i < coils; i++) out.push(cyl([0, 0.1 + (i + 0.3) * (h / coils), -0.3], 0.22, 0.05, { mat: 'metal', part: `coil${i}` }))
  out.push(box([0, 0.1 + h, -0.3], [0.7, 0.1, 0.5], { mat: 'cloth-red', part: 'pad', pattern: bands('white', [0.05], 0.03) }))
  return out
}

function movingPlatform(): Shape[] {
  return [
    box([0, -0.3, -0.5], [2, 0.3, 1], { mat: 'metal', part: 'deck', pattern: (p, n) => (n[2] > 0.5 && Math.abs(((p[0] + 10) % 0.5) - 0.25) < 0.03 ? -0.2 : n[1] > 0.5 ? speckle(0.05)(p, n, p) : 0) }),
    ...[-0.85, 0.85].map((x, i) => ball([x, -0.15, 0.02], 0.05, { mat: 'iron', part: `bolt${i}` })),
    box([0, -0.36, -0.5], [1.6, 0.06, 0.8], { mat: 'cloth-yellow', part: 'stripe', pattern: (p) => (Math.floor((p[0] + 10) / 0.2) % 2 ? { mat: 'black' } : null) }),
  ]
}

function ladder(h: number): () => Shape[] {
  return () => {
    const out: Shape[] = [box([-0.32, 0, -0.1], [0.08, h, 0.08], { mat: 'wood', part: 'rail-l' }), box([0.32, 0, -0.1], [0.08, h, 0.08], { mat: 'wood', part: 'rail-r' })]
    for (let y = 0.25; y < h; y += 0.35) out.push(pole([-0.32, y, -0.08], [0.32, y, -0.08], 0.035, { mat: 'plank', part: 'rung' }))
    return out
  }
}

function vines(len: number, seed: number): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const out: Shape[] = []
    for (let k = 0; k < 3; k++) {
      let x = (k - 1) * 0.25
      let y = 0
      for (let i = 0; i < len * 6; i++) {
        const nx = x + (rand() - 0.5) * 0.08
        out.push(pole([x, -y, -0.05], [nx, -y - 0.17, -0.05], 0.02, { mat: 'leaf-dark', part: `vine${k}`, thin: true }))
        if (i % 2 === 0) out.push(ball([nx + (rand() < 0.5 ? -0.06 : 0.06), -y - 0.08, 0], [0.07, 0.05, 0.03], { mat: rand() < 0.3 ? 'leaf-light' : 'leaf', part: `vine${k}` }))
        x = nx
        y += 0.17
      }
    }
    // Vines hang from their feet (top), so lift them to stand above y = 0.
    return out.map((s) => ({ ...s, p: [s.p[0], s.p[1] + len, s.p[2]] as Vec3, bc: [s.bc[0], s.bc[1] + len, s.bc[2]] as Vec3 }))
  }
}

/** Parallax backgrounds: big simple shapes, few details (they sit far away, behind a mist fill). */
function bgTrees(seed: number): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const out: Shape[] = []
    for (let i = 0; i < 7; i++) {
      const x = -6 + i * 2 + (rand() - 0.5)
      const h = 3 + rand() * 2.5
      if (i % 2) out.push(cone([x, 0, -1], 1.1 + rand() * 0.4, h + 1, { mat: 'pine', part: `t${i}`, pattern: leaves({ scale: 1.5, bend: 0.3, holes: 0 }) }))
      else out.push(ball([x, h * 0.6, -1], [1.3, h * 0.6, 1], { mat: 'leaf-dark', part: `t${i}`, cut: [{ n: [0, -1, 0], d: h * 0.6 }], pattern: leaves({ scale: 1.6, bend: 0.4, holes: 0 }) }))
    }
    return out
  }
}

function bgHills(seed: number, mat: string): () => Shape[] {
  return () => {
    const rand = rng(seed)
    return Array.from({ length: 4 }, (_, i) => ball([-6 + i * 4 + (rand() - 0.5) * 2, 0, -2], [3 + rand() * 1.5, 2 + rand() * 1.5, 1.5], { mat, part: `h${i}`, cut: [{ n: [0, -1, 0], d: 0 }], pattern: speckle(0.04, 3, seed + i) }))
  }
}

function bgMountains(seed: number): () => Shape[] {
  return () => {
    const rand = rng(seed)
    const out: Shape[] = []
    for (let i = 0; i < 4; i++) {
      const x = -7 + i * 4.5 + (rand() - 0.5) * 2
      const h = 5 + rand() * 3
      const snow = (_p: Vec3, n: Vec3, w: Vec3) => (w[1] > h * 0.72 ? { mat: 'snow' } : rocky({ scale: 0.6, seed: seed + i, bend: 0.35 })(_p, n, w))
      out.push(hull([x, 0, -3], [
        { n: [1, 0.6, 0], d: h * 0.5 },
        { n: [-1, 0.55, 0], d: h * 0.5 },
        { n: [0.3, 0.5, 1], d: h * 0.4 },
        { n: [-0.3, 0.5, -1], d: h * 0.4 },
        { n: [0, -1, 0], d: 0 },
      ], h * 1.4, { mat: 'stone', part: `m${i}`, pattern: snow }))
    }
    return out
  }
}

const PLATFORMER_ITEMS: KitItemDef[] = [
  item({ id: 'platform-grass', name: 'Grass platform', category: 'platformer', tags: ['platform', 'grass', 'ground', 'floating', 'jump'], views: SIDE, description: 'A floating 3 m block of earth with grass on top; its top edge is at its position.', collide: { side: { shape: 'box', size: [3, 1.1], offset: [0, -0.55] } }, model: grassBlock(3, 1) }),
  item({ id: 'platform-grass-small', name: 'Small grass platform', category: 'platformer', tags: ['platform', 'grass', 'floating', 'small'], views: SIDE, collide: { side: { shape: 'box', size: [1.5, 1.1], offset: [0, -0.55] } }, model: grassBlock(1.5, 2) }),
  item({ id: 'platform-wood', name: 'Wooden platform', category: 'platformer', tags: ['platform', 'wood', 'one-way', 'plank', 'jump'], views: SIDE, description: 'Planks you can jump up through (one-way).', collide: { side: { shape: 'box', size: [2, 0.22], offset: [0, -0.11] } }, model: plankPlatform(2) }),
  item({ id: 'platform-stone', name: 'Stone platform', category: 'platformer', tags: ['platform', 'stone', 'castle', 'jump'], views: SIDE, collide: { side: { shape: 'box', size: [2, 0.6], offset: [0, -0.3] } }, model: stonePlatform(2) }),
  item({ id: 'moving-platform', name: 'Moving platform', category: 'platformer', tags: ['platform', 'moving', 'elevator', 'metal'], views: SIDE, collide: { side: { shape: 'box', size: [2, 0.36], offset: [0, -0.18] } }, model: () => movingPlatform() }),
  item({ id: 'spring', name: 'Spring', category: 'platformer', tags: ['spring', 'bounce', 'jump', 'trampoline'], views: SIDE, anims: { idle: { frames: 8, fps: 12, loop: false } }, still: 'idle', collide: { side: { shape: 'box', size: [0.7, 0.55], offset: [0, 0.27] } }, model: spring }),
  item({ id: 'checkpoint', name: 'Checkpoint flag', category: 'platformer', tags: ['checkpoint', 'flag', 'save', 'respawn', 'goal'], anims: { idle: { frames: 8, fps: 8 } }, still: 'idle', collide: 'none', model: flag }),
  item({ id: 'exit-door', name: 'Exit door', category: 'platformer', tags: ['door', 'exit', 'goal', 'level end'], views: SIDE, collide: 'none', model: () => [
    box([0, 0, -0.2], [1.5, 2.6, 0.3], { mat: 'stone', part: 'frame', pattern: stones({ size: 0.3 }) }),
    hull([0, 1.0, -0.04], [{ n: [1, 0, 0], d: 0.5 }, { n: [-1, 0, 0], d: 0.5 }, { n: [0, -1, 0], d: 1.0 }, { n: [0.7, 1, 0], d: 0.95 }, { n: [-0.7, 1, 0], d: 0.95 }, { n: [0, 0, 1], d: 0.05 }, { n: [0, 0, -1], d: 0.05 }], 1.5, { mat: 'plank', part: 'door', pattern: planks('x', 0.2) }),
    ball([0.3, 1.0, 0.04], 0.05, { mat: 'gold', part: 'knob' }),
  ] }),
  item({ id: 'ladder', name: 'Ladder', category: 'platformer', tags: ['ladder', 'climb', 'wood'], collide: 'none', description: '3 m of ladder; give it the Ladder behavior to climb it.', model: ladder(3) }),
  item({ id: 'vines', name: 'Vines', category: 'platformer', tags: ['vines', 'plant', 'climb', 'jungle', 'hanging'], collide: 'none', model: vines(2, 3) }),
  item({ id: 'spike-row', name: 'Spike row', category: 'platformer', tags: ['spikes', 'hazard', 'danger', 'trap'], views: SIDE, collide: { side: { shape: 'box', size: [1, 0.3], offset: [0, 0.15] } }, model: () => Array.from({ length: 4 }, (_, i) => cone([-0.375 + i * 0.25, 0, -0.2], 0.12, 0.42, { mat: 'metal', part: `s${i}` })) }),
  item({ id: 'bg-trees', name: 'Background trees', category: 'platformer', tags: ['background', 'parallax', 'trees', 'forest', 'far'], views: SIDE, collide: 'none', model: bgTrees(7) }),
  item({ id: 'bg-hills', name: 'Background hills', category: 'platformer', tags: ['background', 'parallax', 'hills', 'far'], views: SIDE, collide: 'none', model: bgHills(8, 'grass') }),
  item({ id: 'bg-hills-far', name: 'Far hills', category: 'platformer', tags: ['background', 'parallax', 'hills', 'far', 'blue'], views: SIDE, collide: 'none', model: bgHills(9, 'pine') }),
  item({ id: 'bg-mountains', name: 'Background mountains', category: 'platformer', tags: ['background', 'parallax', 'mountains', 'snow', 'far'], views: SIDE, collide: 'none', model: bgMountains(10) }),
]

export const PLATFORMER: KitItemDef[] = PLATFORMER_ITEMS

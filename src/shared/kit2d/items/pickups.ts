/**
 * Items and pickups: coin, gem, key, heart, potions, sword, shield, bow and
 * food, each with a small idle animation (a bob, a spin or a glint) so a
 * pickup reads as something to take. Pickups float a little above their
 * feet and do not block (the Gameplay kit's pickup behavior makes them
 * triggers).
 */
import { item, type KitItemDef, type ModelContext } from '../item'
import { bands } from '../patterns'
import { ball, box, cone, cyl, hull, pole, type Shape, type Vec3 } from '../shapes'

const IDLE = { idle: { frames: 8, fps: 8 } }

/** Lifts (bobbing) and turns (spinning) a set of shapes built around a center at height `h`. */
function float(build: () => Shape[], o: { h?: number; bob?: number; spin?: boolean; sway?: number } = {}) {
  return (c: ModelContext): Shape[] => {
    const a = c.t * Math.PI * 2
    const lift = (o.h ?? 0.3) + Math.sin(a) * (o.bob ?? 0.05)
    const yaw = o.spin ? c.t * 360 : Math.sin(a) * (o.sway ?? 0)
    const shapes = build()
    const r = (yaw * Math.PI) / 180
    const cs = Math.cos(r)
    const sn = Math.sin(r)
    return shapes.map((s) => {
      const R = s.R
      const out = new Float64Array(9)
      for (let col = 0; col < 3; col++) {
        const x = R[col]!, y = R[3 + col]!, z = R[6 + col]!
        out[col] = cs * x + sn * z
        out[3 + col] = y
        out[6 + col] = -sn * x + cs * z
      }
      const tr = (v: Vec3): Vec3 => [cs * v[0] + sn * v[2], v[1] + lift, -sn * v[0] + cs * v[2] - 0.2]
      return { ...s, R: out, p: tr(s.p), bc: tr(s.bc) }
    })
  }
}

const coin = () => [cyl([0, -0.02, 0], 0.17, 0.05, { mat: 'gold', part: 'coin', rot: [90, 0, 0], pattern: (p, n) => (Math.abs(n[1]) > 0.9 && Math.hypot(p[0], p[2]) > 0.13 ? -0.15 : Math.abs(n[1]) > 0.9 && Math.abs(p[0]) < 0.03 && Math.abs(p[2]) < 0.08 ? 0.2 : 0) })]

const gem = (mat: string) => () => [
  hull([0, 0, 0], [
    ...Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2
      return { n: [Math.cos(a), 0.9, Math.sin(a)] as Vec3, d: 0.15 }
    }),
    ...Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2
      return { n: [Math.cos(a), -0.55, Math.sin(a)] as Vec3, d: 0.16 }
    }),
  ], 0.3, { mat, part: 'gem' }),
]

const key = () => {
  const out: Shape[] = []
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2
    const a1 = ((i + 1) / 8) * Math.PI * 2
    out.push(pole([Math.cos(a0) * 0.1 - 0.18, Math.sin(a0) * 0.1, 0], [Math.cos(a1) * 0.1 - 0.18, Math.sin(a1) * 0.1, 0], 0.035, { mat: 'gold', part: 'bow' }))
  }
  out.push(pole([-0.08, 0, 0], [0.28, 0, 0], 0.035, { mat: 'gold', part: 'shaft' }))
  out.push(box([0.2, -0.1, 0], [0.04, 0.1, 0.05], { mat: 'gold', part: 'tooth1' }))
  out.push(box([0.27, -0.12, 0], [0.04, 0.12, 0.05], { mat: 'gold', part: 'tooth2' }))
  return out
}

const heart = () => [
  ball([-0.08, 0.06, 0], [0.11, 0.11, 0.08], { mat: 'heart', part: 'heart' }),
  ball([0.08, 0.06, 0], [0.11, 0.11, 0.08], { mat: 'heart', part: 'heart' }),
  cone([0, 0.04, 0], 0.17, 0.22, { mat: 'heart', part: 'heart', rot: [180, 0, 0] }),
  ball([-0.1, 0.1, 0.06], 0.03, { mat: 'white', part: 'shine', noShadow: true }),
]

const potion = (mat: string) => () => [
  ball([0, 0, 0], [0.15, 0.14, 0.15], { mat: 'glass', part: 'flask', pattern: (p) => (p[1] < 0.03 ? { mat } : null) }),
  cyl([0, 0.1, 0], 0.05, 0.12, { mat: 'glass', part: 'neck' }),
  cyl([0, 0.21, 0], 0.055, 0.06, { mat: 'plank', part: 'cork' }),
]

const sword = () => [
  hull([0, 0.22, 0], [{ n: [1, 0.08, 0], d: 0.045 }, { n: [-1, 0.08, 0], d: 0.045 }, { n: [0, 0, 1], d: 0.012 }, { n: [0, 0, -1], d: 0.012 }, { n: [0, -1, 0], d: 0.2 }, { n: [1, 1.2, 0], d: 0.3 }, { n: [-1, 1.2, 0], d: 0.3 }], 0.5, { mat: 'metal', part: 'blade', thin: true }),
  box([0, -0.02, 0], [0.24, 0.04, 0.05], { mat: 'gold', part: 'guard' }),
  cyl([0, -0.16, 0], 0.025, 0.14, { mat: 'leather', part: 'grip' }),
  ball([0, -0.18, 0], 0.04, { mat: 'gold', part: 'pommel' }),
]

const shield = () => [
  cyl([0, 0, -0.04], 0.24, 0.06, { mat: 'plank', part: 'board', rot: [90, 0, 0], pattern: (p, n) => (Math.abs(n[1]) > 0.9 ? (Math.hypot(p[0], p[2]) > 0.2 ? { mat: 'iron' } : Math.abs(p[0]) < 0.04 ? { mat: 'cloth-red' } : null) : { mat: 'iron' }) }),
  ball([0, 0, 0.03], [0.07, 0.07, 0.04], { mat: 'metal', part: 'boss' }),
]

const bow = () => {
  const out: Shape[] = []
  const n = 8
  for (let i = 0; i < n; i++) {
    const a0 = -0.9 + (i / n) * 1.8
    const a1 = -0.9 + ((i + 1) / n) * 1.8
    out.push(pole([Math.cos(a0) * 0.12 - 0.1, Math.sin(a0) * 0.3, 0], [Math.cos(a1) * 0.12 - 0.1, Math.sin(a1) * 0.3, 0], 0.025, { mat: 'wood', part: 'limb' }))
  }
  out.push(pole([Math.cos(-0.9) * 0.12 - 0.1, Math.sin(-0.9) * 0.3, 0], [Math.cos(0.9) * 0.12 - 0.1, Math.sin(0.9) * 0.3, 0], 0.008, { mat: 'white', part: 'string', thin: true }))
  out.push(box([0.02, -0.04, 0], [0.04, 0.08, 0.05], { mat: 'leather', part: 'grip' }))
  return out
}

const PICKUPS: KitItemDef[] = [
  item({ id: 'coin', name: 'Coin', category: 'items', tags: ['coin', 'money', 'gold', 'pickup', 'treasure'], anims: IDLE, still: 'idle', collide: 'none', glow: false, model: float(coin, { spin: true, h: 0.25, bob: 0.03 }) }),
  item({ id: 'coins', name: 'Coin pile', category: 'items', tags: ['coins', 'money', 'gold', 'treasure', 'pile', 'pickup'], collide: 'none', model: () => [ball([0, 0, -0.25], [0.3, 0.16, 0.25], { mat: 'gold', part: 'pile', cut: [{ n: [0, -1, 0], d: 0 }], pattern: (p) => ((Math.floor(p[0] * 18) + Math.floor(p[2] * 18) + Math.floor(p[1] * 18)) % 3 === 0 ? -0.18 : 0) })] }),
  item({ id: 'gem', name: 'Gem', category: 'items', tags: ['gem', 'jewel', 'crystal', 'pickup', 'treasure', 'blue'], anims: IDLE, still: 'idle', collide: 'none', model: float(gem('gem'), { spin: true, h: 0.3 }) }),
  item({ id: 'gem-red', name: 'Red gem', category: 'items', tags: ['gem', 'ruby', 'jewel', 'pickup', 'red'], anims: IDLE, still: 'idle', collide: 'none', model: float(gem('gem-red'), { spin: true, h: 0.3 }) }),
  item({ id: 'gem-green', name: 'Green gem', category: 'items', tags: ['gem', 'emerald', 'jewel', 'pickup', 'green'], anims: IDLE, still: 'idle', collide: 'none', model: float(gem('gem-green'), { spin: true, h: 0.3 }) }),
  item({ id: 'key', name: 'Key', category: 'items', tags: ['key', 'unlock', 'door', 'pickup', 'gold'], anims: IDLE, still: 'idle', collide: 'none', model: float(key, { sway: 25, h: 0.32 }) }),
  item({ id: 'heart', name: 'Heart', category: 'items', tags: ['heart', 'health', 'life', 'pickup', 'heal'], anims: IDLE, still: 'idle', collide: 'none', model: float(heart, { bob: 0.06, sway: 20, h: 0.3 }) }),
  item({ id: 'potion', name: 'Potion', category: 'items', tags: ['potion', 'health', 'heal', 'red', 'pickup', 'bottle'], anims: IDLE, still: 'idle', collide: 'none', model: float(potion('potion'), { bob: 0.03, h: 0.18 }) }),
  item({ id: 'potion-blue', name: 'Mana potion', category: 'items', tags: ['potion', 'mana', 'magic', 'blue', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(potion('potion-blue'), { bob: 0.03, h: 0.18 }) }),
  item({ id: 'potion-green', name: 'Green potion', category: 'items', tags: ['potion', 'poison', 'green', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(potion('potion-green'), { bob: 0.03, h: 0.18 }) }),
  item({ id: 'sword', name: 'Sword', category: 'items', tags: ['sword', 'weapon', 'blade', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(sword, { sway: 18, h: 0.35, bob: 0.04 }) }),
  item({ id: 'shield', name: 'Shield', category: 'items', tags: ['shield', 'armor', 'defense', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(shield, { sway: 20, h: 0.3 }) }),
  item({ id: 'bow', name: 'Bow', category: 'items', tags: ['bow', 'weapon', 'arrow', 'ranged', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(bow, { sway: 20, h: 0.35 }) }),
  item({ id: 'apple', name: 'Apple', category: 'items', tags: ['apple', 'food', 'fruit', 'heal', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(() => [ball([0, 0, 0], [0.12, 0.11, 0.12], { mat: 'apple', part: 'apple' }), pole([0, 0.08, 0], [0.02, 0.15, 0], 0.012, { mat: 'bark', part: 'stem', thin: true }), ball([0.05, 0.14, 0], [0.05, 0.02, 0.03], { mat: 'leaf', part: 'leaf' })], { bob: 0.03, h: 0.15 }) }),
  item({ id: 'bread', name: 'Bread', category: 'items', tags: ['bread', 'food', 'loaf', 'heal', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(() => [ball([0, 0, 0], [0.22, 0.1, 0.12], { mat: 'bread', part: 'loaf', cut: [{ n: [0, -1, 0], d: 0.04 }], pattern: (p, n) => (n[1] > 0.6 && Math.abs(((p[0] + 1) * 12) % 2 - 1) < 0.2 ? -0.2 : 0) })], { bob: 0.03, h: 0.12 }) }),
  item({ id: 'cheese', name: 'Cheese', category: 'items', tags: ['cheese', 'food', 'heal', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(() => [hull([0, 0, 0], [{ n: [0, -1, 0], d: 0.06 }, { n: [0, 1, 0], d: 0.06 }, { n: [0, 0, 1], d: 0.1 }, { n: [-1, 0, 0], d: 0.14 }, { n: [0.6, 0, -1], d: 0.08 }], 0.3, { mat: 'cheese', part: 'cheese', pattern: (p) => ((Math.floor(p[0] * 30) * 3 + Math.floor(p[1] * 30) * 5 + Math.floor(p[2] * 30) * 7) % 13 === 0 ? -0.25 : 0) })], { bob: 0.03, h: 0.14 }) }),
  item({ id: 'meat', name: 'Meat', category: 'items', tags: ['meat', 'food', 'drumstick', 'heal', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(() => [ball([0.05, 0, 0], [0.15, 0.11, 0.11], { mat: 'meat', part: 'meat', pattern: bands('bread', [0.06], 0.04) }), pole([-0.08, -0.02, 0], [-0.22, -0.05, 0], 0.03, { mat: 'bone', part: 'bone' }), ball([-0.24, -0.05, 0], 0.045, { mat: 'bone', part: 'knob' })], { bob: 0.03, h: 0.16 }) }),
  item({ id: 'scroll', name: 'Scroll', category: 'items', tags: ['scroll', 'paper', 'letter', 'quest', 'magic', 'pickup'], anims: IDLE, still: 'idle', collide: 'none', model: float(() => [cyl([-0.18, 0, 0], 0.07, 0.36, { mat: 'paper', part: 'paper', rot: [0, 0, -90], pattern: bands('cloth-red', [0.18], 0.05) })], { bob: 0.03, h: 0.16 }) }),
  item({ id: 'arrow', name: 'Arrow', category: 'items', tags: ['arrow', 'projectile', 'ammo', 'bow'], collide: 'none', model: () => [pole([-0.3, 0.05, -0.1], [0.25, 0.05, -0.1], 0.015, { mat: 'wood', part: 'shaft', thin: true }), cone([0.25, 0.05, -0.1], 0.04, 0.1, { mat: 'metal', part: 'tip', rot: [0, 0, -90] }), box([-0.3, 0.02, -0.1], [0.1, 0.06, 0.01], { mat: 'cloth-red', part: 'fletch' })] }),
  item({ id: 'star', name: 'Star', category: 'items', tags: ['star', 'bonus', 'power', 'pickup', 'collectible'], anims: IDLE, still: 'idle', collide: 'none', glow: true, model: float(() => Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 2
    return cone([0, 0, 0], 0.07, 0.22, { mat: 'gold', part: 'star', rot: [0, 0, (-(a - Math.PI / 2) * 180) / Math.PI], pattern: () => 0.08 })
  }).concat([ball([0, 0, 0], [0.1, 0.1, 0.06], { mat: 'gold', part: 'star' })]), { sway: 30, h: 0.35 }) }),
]

export const ITEMS: KitItemDef[] = PICKUPS

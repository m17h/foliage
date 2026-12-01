/**
 * Chains and rope bridges made of jointed pieces, in one go (Add › Chain,
 * Add › Rope bridge, and tests): a group object holding the pieces, each
 * piece joined to the one before it.
 *
 *   rope bridge  two fixed end blocks and `count` planks hanging between
 *                them with a little sag; each plank hinges on the one
 *                before (the first on the left block) and the right block
 *                holds the last plank.
 *   chain        `count` links hanging down from where it starts, each on
 *                a ball joint to the one above; the top link hangs from
 *                the world (set its Joint's "Connected to" to hang it from
 *                something that moves).
 *
 * 2D scenes lay it out on the XY plane (physics turns hinges around Z).
 */
import type { Entity, Vec3 } from '../scene'
import type { JointComponent } from './format'

export type ChainStyle = 'bridge' | 'chain'

export interface ChainOptions {
  style: ChainStyle
  mode?: '2d' | '3d'
  /** World position of the group: the bridge's left end at deck height, the chain's top. */
  at?: Vec3
  /** Planks or links. */
  count?: number
  /** Bridge: the span between its end blocks; chain: its length (meters). */
  length?: number
  /** Bridge: how far its middle hangs below its ends (meters). */
  sag?: number
  /** Bridge deck width (3D). */
  width?: number
  /** Fresh entity ids. */
  newId: () => string
}

const round = (v: number) => Math.round(v * 1e4) / 1e4

/** The group and its pieces (group first), as scene entities. */
export function makeChain(options: ChainOptions): Entity[] {
  return options.style === 'bridge' ? bridge(options) : chain(options)
}

function entity(id: string, name: string, parent: string | null, position: Vec3, components: Record<string, unknown>, rotation: Vec3 = [0, 0, 0], scale: Vec3 = [1, 1, 1]): Entity {
  return {
    id,
    name,
    parent,
    enabled: true,
    transform: { position: position.map(round) as Vec3, rotation: rotation.map(round) as Vec3, scale: scale.map(round) as Vec3 },
    components: components as Entity['components'],
  }
}

function bridge(options: ChainOptions): Entity[] {
  const flat = options.mode === '2d'
  const count = Math.max(2, Math.min(60, Math.round(options.count ?? 10)))
  const span = Math.max(1, options.length ?? 8)
  const sag = Math.max(0, options.sag ?? span * 0.04)
  const width = flat ? 1 : Math.max(0.3, options.width ?? 1.4)
  const thick = 0.12
  const gap = Math.min(0.06, (span / count) * 0.1)
  const group = options.newId()
  const at = options.at ?? [0, 0, 0]
  const out: Entity[] = [entity(group, 'Rope bridge', null, at, {})]
  const color = '#8a6142'
  const block = 0.5
  // End blocks: their tops level with the deck's ends.
  const left = options.newId()
  const right = options.newId()
  const blockScale: Vec3 = [block, block, width]
  out.push(entity(left, 'Left end', group, [-block / 2, -block / 2, 0], { mesh: { shape: 'box', color: '#6b6f78' }, collider: { shape: 'auto' } }, [0, 0, 0], blockScale))
  // Points along a gentle sag (a parabola is close to a hanging chain for small sags).
  const points: [number, number][] = []
  for (let k = 0; k <= count; k++) {
    const t = k / count
    points.push([span * t, -4 * sag * t * (1 - t)])
  }
  let previous = left
  let lastPlank = ''
  for (let k = 0; k < count; k++) {
    const [x0, y0] = points[k]!
    const [x1, y1] = points[k + 1]!
    const seg = Math.hypot(x1 - x0, y1 - y0)
    const angle = Math.atan2(y1 - y0, x1 - x0)
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    // Centered on the chord, the deck's top on the line through the points.
    const ox = Math.sin(angle) * (thick / 2)
    const oy = -Math.cos(angle) * (thick / 2)
    const id = options.newId()
    const scaleX = Math.max(0.05, seg - gap)
    const joint: JointComponent = { kind: 'hinge', to: previous, anchor: [round(-seg / 2 / scaleX), 0.5, 0], ...(flat ? {} : { axis: [0, 0, 1] }) } as JointComponent
    out.push(entity(id, `Plank ${k + 1}`, group, [cx + ox, cy + oy, 0], { mesh: { shape: 'box', color }, body: { kind: 'dynamic', mass: 2, angularDamping: 0.5, linearDamping: 0.1 }, collider: { shape: 'auto', friction: 0.8 }, joint }, [0, 0, (angle * 180) / Math.PI], [scaleX, thick, width]))
    previous = id
    lastPlank = id
  }
  // The right block holds the last plank at its far end (a block's own joint: each object has one).
  const rightAt: Vec3 = [span + block / 2, -block / 2, 0]
  const end = points[count]!
  const anchor: Vec3 = [round((end[0] - rightAt[0]) / block), round((end[1] - rightAt[1]) / block), 0]
  out.push(entity(right, 'Right end', group, rightAt, { mesh: { shape: 'box', color: '#6b6f78' }, collider: { shape: 'auto' }, joint: { kind: 'hinge', to: lastPlank, anchor, ...(flat ? {} : { axis: [0, 0, 1] }) } }, [0, 0, 0], blockScale))
  return out
}

function chain(options: ChainOptions): Entity[] {
  const flat = options.mode === '2d'
  const count = Math.max(2, Math.min(60, Math.round(options.count ?? 8)))
  const total = Math.max(0.5, options.length ?? 4)
  const step = total / count
  const thick = Math.min(0.2, step * 0.35)
  const group = options.newId()
  const out: Entity[] = [entity(group, 'Chain', null, options.at ?? [0, 0, 0], {})]
  let previous: string | null = null
  for (let k = 0; k < count; k++) {
    const id = options.newId()
    const length = step * 0.9
    const mesh = flat ? { shape: 'box', color: '#9aa0a8', metalness: 0.6, roughness: 0.4 } : { shape: 'capsule', color: '#9aa0a8', metalness: 0.6, roughness: 0.4 }
    // Each link hangs from the bottom of the one above (the top one from where the chain starts).
    const joint = { kind: 'ball', ...(previous ? { to: previous } : {}), anchor: [0, round((step / 2) / length), 0] } as JointComponent
    out.push(entity(id, `Link ${k + 1}`, group, [0, -(k + 0.5) * step, 0], { mesh, body: { kind: 'dynamic', mass: 0.5, angularDamping: 0.3, linearDamping: 0.05 }, collider: { shape: 'auto' }, joint }, [0, 0, 0], flat ? [thick, length, 1] : [thick, length, thick]))
    previous = id
  }
  return out
}

/**
 * Parts of a model: the named things a file is made of (a level's crates,
 * walls and towers), each of which can be an object of its own that shows
 * only that part of the same file (`model.part`).
 *
 * A part is named by its node's name as three.js spells it. `Name/` is that
 * node's own shape without what hangs from it (a ground everything else is
 * attached to), and `#0.2` an unnamed node by its place in the file.
 */
import { Box3, Group, Mesh, type Object3D } from 'three'

export interface ModelPart {
  /** What `model.part` says. Empty for a group, which only holds its children. */
  key: string
  name: string
  /** In the file's coordinates. */
  bounds: Box3
  /** A group of things that stand apart (Props: crate, barrel...). */
  children: ModelPart[]
}

/** Meshes the loader made for one mesh with several materials: one shape for a person. */
const isPrimitive = (o: Object3D) => o.userData.modelPrimitive === true
const isMesh = (o: Object3D) => (o as Mesh).isMesh === true
const ownShape = (o: Object3D) => isMesh(o) || o.children.some(isPrimitive)

function hasShape(o: Object3D): boolean {
  return isMesh(o) || o.children.some(hasShape)
}

const partsUnder = (o: Object3D) => o.children.filter((c) => !isPrimitive(c) && hasShape(c))

function keyOf(root: Object3D, node: Object3D): string {
  if (node.name) return node.name
  const path: number[] = []
  for (let o = node; o !== root && o.parent; o = o.parent) path.unshift(o.parent.children.indexOf(o))
  return `#${path.join('.')}`
}

function findNode(root: Object3D, key: string): { node: Object3D; own: boolean } | null {
  const own = key.endsWith('/')
  const name = own ? key.slice(0, -1) : key
  let node: Object3D | null = null
  if (/^#[\d.]+$/.test(name)) {
    node = root
    for (const i of name.slice(1).split('.')) node = node?.children[Number(i)] ?? null
  } else {
    root.traverse((o) => {
      if (!node && o !== root && o.name === name) node = o
    })
  }
  return node && hasShape(node) ? { node, own } : null
}

/** A copy of one node without what hangs from it. */
function ownCopy(node: Object3D): Object3D {
  const copy = node.clone(false)
  for (const child of node.children) if (isPrimitive(child)) copy.add(child.clone(false))
  return copy
}

/**
 * The part as a scene of its own, in the file's coordinates (the nodes above
 * it keep their place, turn and size). Geometry and materials are shared with
 * the whole. Null when the model has no such part.
 */
export function partScene(root: Object3D, key: string): Object3D | null {
  const found = findNode(root, key)
  if (!found) return null
  let out = found.own ? ownCopy(found.node) : found.node.clone(true)
  for (let o = found.node.parent; o; o = o.parent) {
    const holder = new Group()
    holder.position.copy(o.position)
    holder.quaternion.copy(o.quaternion)
    holder.scale.copy(o.scale)
    holder.matrixAutoUpdate = o.matrixAutoUpdate
    if (!o.matrixAutoUpdate) holder.matrix.copy(o.matrix)
    holder.add(out)
    out = holder
    if (o === root) break
  }
  return out
}

/** Boxes that touch count as one thing: how many things there are. */
function apart(boxes: readonly Box3[]): number {
  const all = new Box3()
  for (const b of boxes) all.union(b)
  const reach = all.isEmpty() ? 0 : all.min.distanceTo(all.max) * 0.002
  const group = boxes.map((_, i) => i)
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)))
  const grown = boxes.map((b) => b.clone().expandByScalar(reach))
  for (let i = 0; i < boxes.length; i++) for (let k = 0; k < i; k++) if (grown[i]!.intersectsBox(boxes[k]!)) group[find(i)] = find(k)
  return new Set(group.map((_, i) => find(i))).size
}

function boundsOf(node: Object3D, own = false): Box3 {
  const box = new Box3()
  const add = (o: Object3D) => {
    if (isMesh(o)) box.union(new Box3().setFromBufferAttribute((o as Mesh).geometry.getAttribute('position') as never).applyMatrix4(o.matrixWorld))
    for (const child of o.children) if (!own || isPrimitive(child)) add(child)
  }
  add(node)
  return box
}

/** A name for a person: "Crate_Big.002" (which three spells "Crate_Big002") is "Crate Big 2". */
export function partLabel(name: string): string {
  const plain = name.replace(/^#.*/, '').replace(/(\D)0*(\d{1,3})$/, (all, before: string, n: string) => (/\d{3}$/.test(name) ? `${before} ${n}` : all)).replace(/[_\s]+/g, ' ').trim()
  return plain || 'Part'
}

/**
 * What a model (or one part of it) can be taken apart into: its named parts,
 * going through wrappers, and through groups whose things stand apart (kept
 * as groups). Fewer than two: there is nothing to take apart.
 */
export function modelParts(root: Object3D, key = ''): ModelPart[] {
  root.updateMatrixWorld(true)
  const start = key ? findNode(root, key) : { node: root, own: false }
  if (!start || start.own) return []
  let node = start.node
  for (let under = partsUnder(node); !ownShape(node) && under.length === 1; under = partsUnder(node)) node = under[0]!
  const list = (o: Object3D): ModelPart[] => {
    const parts: ModelPart[] = []
    const under = partsUnder(o)
    if (ownShape(o) && under.length) parts.push({ key: `${keyOf(root, o)}/`, name: partLabel(o.name), bounds: boundsOf(o, true), children: [] })
    for (const child of under) {
      const bounds = boundsOf(child)
      if (bounds.isEmpty()) continue
      const inside = ownShape(child) ? [] : partsUnder(child)
      const group = inside.length >= 3 && apart(inside.map((c) => boundsOf(c))) >= Math.max(3, inside.length / 2)
      parts.push({ key: group ? '' : keyOf(root, child), name: partLabel(child.name), bounds, children: group ? list(child) : [] })
    }
    return parts
  }
  const parts = list(node)
  return parts.length === 1 && parts[0]!.children.length ? parts[0]!.children : parts.length < 2 ? [] : parts
}

/** How many objects the parts make (groups not counted). */
export const countParts = (parts: readonly ModelPart[]): number => parts.reduce((n, p) => n + (p.children.length ? countParts(p.children) : 1), 0)

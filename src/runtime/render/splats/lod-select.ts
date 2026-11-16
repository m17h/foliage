/**
 * Picks which level-of-detail nodes of every splat object to draw this
 * frame: refine the node whose splats look biggest on screen first, until
 * they are small enough (the Quality level's `lodPixels`) or the splat budget
 * is used. Nodes outside the view are kept, but count as far smaller (they
 * stay coarse): turning the camera then rarely changes what is drawn, so the
 * order made for the camera's position stays valid while it turns. Cheap: a
 * few hundred nodes.
 */
import { Box3, Frustum, Matrix4, Vector3, type Camera } from 'three'
import { LOD_NODE_STRIDE } from '@shared/splat/lod'

export interface LodSource {
  nodes: Float32Array
  nodeCount: number
  /** File frame -> world. */
  matrix: Matrix4
  /** Largest scale of `matrix` (node sizes are in file units). */
  scale: number
  /** Multiplies the share of the budget (the component's `detail`). */
  detail: number
}

export interface LodChoice {
  /** Flat [start, count, ...] per source. */
  runs: number[][]
  total: number
  /** Nodes visited (for the readout). */
  visited: number
}

/** How much smaller nodes outside the view count (they are refined only when very close). */
const OUT_OF_VIEW = 0.08

const _frustum = new Frustum()
const _pv = new Matrix4()
const _box = new Box3()
const _cam = new Vector3()
const _closest = new Vector3()

interface Entry {
  source: number
  node: number
  priority: number
}

/** A binary max-heap of entries by priority. */
class Heap {
  private items: Entry[] = []
  get size(): number {
    return this.items.length
  }
  push(e: Entry): void {
    const a = this.items
    a.push(e)
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (a[p]!.priority >= a[i]!.priority) break
      ;[a[p], a[i]] = [a[i]!, a[p]!]
      i = p
    }
  }
  pop(): Entry {
    const a = this.items
    const top = a[0]!
    const last = a.pop()!
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = i * 2 + 1, r = l + 1
        let m = i
        if (l < a.length && a[l]!.priority > a[m]!.priority) m = l
        if (r < a.length && a[r]!.priority > a[m]!.priority) m = r
        if (m === i) break
        ;[a[m], a[i]] = [a[i]!, a[m]!]
        i = m
      }
    }
    return top
  }
}

/** World box of node `i` (its file-frame box through the source's matrix). */
function nodeBox(source: LodSource, i: number, out: Box3): Box3 {
  const b = i * LOD_NODE_STRIDE
  const n = source.nodes
  out.min.set(n[b + 4]!, n[b + 5]!, n[b + 6]!)
  out.max.set(n[b + 7]!, n[b + 8]!, n[b + 9]!)
  return out.applyMatrix4(source.matrix)
}

export function selectLod(
  sources: LodSource[],
  camera: Camera & { isPerspectiveCamera?: boolean },
  viewportHeight: number,
  budget: number,
  lodPixels: number,
): LodChoice {
  camera.updateMatrixWorld()
  _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  _frustum.setFromProjectionMatrix(_pv)
  camera.getWorldPosition(_cam)
  const perspective = camera.isPerspectiveCamera === true
  // Pixels per metre at distance 1 (perspective) or anywhere (orthographic).
  const focal = (camera.projectionMatrix.elements[5]! * viewportHeight) / 2
  const heap = new Heap()
  const runs: number[][] = sources.map(() => [])
  let total = 0
  let visited = 0
  const priorityOf = (s: number, node: number): number => {
    const source = sources[s]!
    const b = node * LOD_NODE_STRIDE
    const size = source.nodes[b + 10]! * source.scale
    const childCount = source.nodes[b + 3]!
    if (childCount === 0) return -1
    let px: number
    if (perspective) {
      nodeBox(source, node, _box)
      _box.clampPoint(_cam, _closest)
      px = (size * focal) / Math.max(0.05, _closest.distanceTo(_cam))
    } else px = size * focal
    const inView = _frustum.intersectsBox(nodeBox(source, node, _box))
    return px * source.detail * (inView ? 1 : OUT_OF_VIEW)
  }
  const visible = (_s: number, _node: number): boolean => {
    visited++
    return true
  }
  const finalize = (s: number, node: number) => {
    const b = node * LOD_NODE_STRIDE
    const source = sources[s]!
    const list = runs[s]!
    const start = source.nodes[b]!, count = source.nodes[b + 1]!
    // Merge with the previous run when contiguous (leaves are laid out in order).
    const n = list.length
    if (n >= 2 && list[n - 2]! + list[n - 1]! === start) list[n - 1] = list[n - 1]! + count
    else list.push(start, count)
  }
  sources.forEach((source, s) => {
    if (source.nodeCount === 0) return
    if (!visible(s, 0)) return
    total += source.nodes[1]!
    heap.push({ source: s, node: 0, priority: priorityOf(s, 0) })
  })
  while (heap.size) {
    const e = heap.pop()
    const source = sources[e.source]!
    const b = e.node * LOD_NODE_STRIDE
    const childCount = source.nodes[b + 3]!
    if (childCount === 0 || e.priority < lodPixels) {
      finalize(e.source, e.node)
      continue
    }
    const first = source.nodes[b + 2]!
    const count = source.nodes[b + 1]!
    let add = 0
    const shown: number[] = []
    for (let c = first; c < first + childCount; c++) {
      if (visible(e.source, c)) {
        shown.push(c)
        add += source.nodes[c * LOD_NODE_STRIDE + 1]!
      }
    }
    if (total - count + add > budget) {
      finalize(e.source, e.node)
      continue
    }
    total += add - count
    for (const c of shown) heap.push({ source: e.source, node: c, priority: priorityOf(e.source, c) })
  }
  // Runs in order of start, merged (fewer, longer loops in the sorter).
  for (let s = 0; s < runs.length; s++) {
    const list = runs[s]!
    const pairs: [number, number][] = []
    for (let i = 0; i < list.length; i += 2) pairs.push([list[i]!, list[i + 1]!])
    pairs.sort((a, b) => a[0] - b[0])
    const merged: number[] = []
    for (const [st, ct] of pairs) {
      const m = merged.length
      if (m >= 2 && merged[m - 2]! + merged[m - 1]! === st) merged[m - 1] = merged[m - 1]! + ct
      else merged.push(st, ct)
    }
    runs[s] = merged
  }
  return { runs, total, visited }
}

/**
 * Outlines of planned collider shapes (colliders.ts) as line segments, for
 * drawing what is physical where no physics world runs (the editor's
 * "colliders" pictures). Flat scenes get the shape's silhouette seen along
 * -Z; 3D scenes a light wireframe (box edges, three rings for a ball, rings
 * and sides for capsules and cylinders). Pure: local space around the
 * shape's center, so it is unit tested.
 */
import type { ShapeDesc } from './colliders'

const RING = 24

function ring(out: number[], r: number, plane: 'xy' | 'xz' | 'zy', c: [number, number, number] = [0, 0, 0], from = 0, to = Math.PI * 2, steps = RING): void {
  const point = (a: number): [number, number, number] => {
    const u = Math.cos(a) * r
    const v = Math.sin(a) * r
    return plane === 'xy' ? [c[0] + u, c[1] + v, c[2]] : plane === 'xz' ? [c[0] + u, c[1], c[2] + v] : [c[0], c[1] + v, c[2] + u]
  }
  for (let i = 0; i < steps; i++) out.push(...point(from + ((to - from) * i) / steps), ...point(from + ((to - from) * (i + 1)) / steps))
}

function rect(out: number[], hx: number, hy: number): void {
  out.push(-hx, -hy, 0, hx, -hy, 0, hx, -hy, 0, hx, hy, 0, hx, hy, 0, -hx, hy, 0, -hx, hy, 0, -hx, -hy, 0)
}

function boxEdges(out: number[], hx: number, hy: number, hz: number): void {
  const c = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ]
  for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]] as const) out.push(...c[a]!, ...c[b]!)
}

/** 2D convex hull (monotone chain) of points, counter-clockwise. */
function hull2(points: [number, number][]): [number, number][] {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (p.length < 3) return p
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: [number, number][] = []
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop()
    lower.push(q)
  }
  const upper: [number, number][] = []
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop()
    upper.push(q)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

function bounds(points: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < points.length; i += 3) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k]!, points[i + k]!)
    max[k] = Math.max(max[k]!, points[i + k]!)
  }
  return { min, max }
}

/** Line segments (x, y, z pairs) outlining a shape around its center. */
export function shapeSegments(shape: ShapeDesc, planar: boolean): number[] {
  const out: number[] = []
  switch (shape.kind) {
    case 'cuboid':
    case 'roundCuboid': {
      const r = shape.kind === 'roundCuboid' ? shape.radius : 0
      if (planar) rect(out, shape.hx + r, shape.hy + r)
      else boxEdges(out, shape.hx + r, shape.hy + r, shape.hz + r)
      break
    }
    case 'ball':
      ring(out, shape.radius, 'xy')
      if (!planar) {
        ring(out, shape.radius, 'xz')
        ring(out, shape.radius, 'zy')
      }
      break
    case 'capsule': {
      const { halfHeight: h, radius: r } = shape
      out.push(-r, -h, 0, -r, h, 0, r, -h, 0, r, h, 0)
      ring(out, r, 'xy', [0, h, 0], 0, Math.PI, RING / 2)
      ring(out, r, 'xy', [0, -h, 0], Math.PI, Math.PI * 2, RING / 2)
      if (!planar) {
        out.push(0, -h, -r, 0, h, -r, 0, -h, r, 0, h, r)
        ring(out, r, 'xz', [0, h, 0])
        ring(out, r, 'xz', [0, -h, 0])
        ring(out, r, 'zy', [0, h, 0], 0, Math.PI, RING / 2)
        ring(out, r, 'zy', [0, -h, 0], Math.PI, Math.PI * 2, RING / 2)
      }
      break
    }
    case 'cylinder':
    case 'cone': {
      const { halfHeight: h, radius: r } = shape
      const top = shape.kind === 'cone' ? 0 : r
      if (planar) {
        out.push(-r, -h, 0, r, -h, 0, r, -h, 0, top, h, 0, top, h, 0, -top, h, 0, -top, h, 0, -r, -h, 0)
        break
      }
      ring(out, r, 'xz', [0, -h, 0])
      if (top) ring(out, top, 'xz', [0, h, 0])
      for (const [x, z] of [[r, 0], [-r, 0], [0, r], [0, -r]] as const) out.push(x, -h, z, (x / r) * top, h, (z / r) * top)
      break
    }
    case 'hull': {
      if (planar) {
        const pts: [number, number][] = []
        for (let i = 0; i + 2 < shape.points.length; i += 3) pts.push([shape.points[i]!, shape.points[i + 1]!])
        const h = hull2(pts)
        for (let i = 0; i < h.length; i++) {
          const a = h[i]!
          const b = h[(i + 1) % h.length]!
          out.push(a[0], a[1], 0, b[0], b[1], 0)
        }
      } else {
        const { min, max } = bounds(shape.points)
        const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
        const start = out.length
        boxEdges(out, (max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2)
        for (let i = start; i < out.length; i += 3) for (let k = 0; k < 3; k++) out[i + k]! += c[k]!
      }
      break
    }
    case 'trimesh': {
      const v = shape.vertices
      const idx = shape.indices
      // Big meshes: their bounds (a level mesh's every edge would hide the picture).
      if (idx.length > 3 * 4000) {
        const { min, max } = bounds(v)
        const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
        const start = out.length
        if (planar) rect(out, (max[0] - min[0]) / 2, (max[1] - min[1]) / 2)
        else boxEdges(out, (max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2)
        for (let i = start; i < out.length; i += 3) for (let k = 0; k < 3; k++) out[i + k]! += c[k]!
        break
      }
      for (let t = 0; t + 2 < idx.length; t += 3) {
        for (const [a, b] of [[idx[t]!, idx[t + 1]!], [idx[t + 1]!, idx[t + 2]!], [idx[t + 2]!, idx[t]!]] as [number, number][]) {
          out.push(v[a * 3]!, v[a * 3 + 1]!, planar ? 0 : v[a * 3 + 2]!, v[b * 3]!, v[b * 3 + 1]!, planar ? 0 : v[b * 3 + 2]!)
        }
      }
      break
    }
  }
  return out
}

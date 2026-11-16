/**
 * A small glTF 2.0 (.glb) writer for models the engine makes in code: meshes
 * with blended skin weights (up to four bones per vertex), a skeleton of
 * plain nodes and animations sampled from functions.
 */
export const FLOAT = 5126
export const UNSIGNED_BYTE = 5121
export const UNSIGNED_SHORT = 5123
export const UNSIGNED_INT = 5125

export const round = (v: number, d = 1e5) => Math.round(v * d) / d

type Typed = Float32Array | Uint8Array | Uint16Array | Uint32Array

export interface GltfJson {
  asset: Record<string, unknown>
  scene: number
  scenes: { nodes: number[] }[]
  nodes: Record<string, unknown>[]
  meshes: unknown[]
  materials: unknown[]
  accessors: Record<string, unknown>[]
  bufferViews: unknown[]
  buffers: unknown[]
  skins?: unknown[]
  animations?: unknown[]
  extras?: Record<string, unknown>
}

export class GlbWriter {
  json: GltfJson
  private chunks: Uint8Array[] = []
  private length = 0

  constructor(generator: string) {
    this.json = { asset: { version: '2.0', generator }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] }
  }

  private view(typed: Typed, target?: number): number {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)
    const pad = (4 - (this.length % 4)) % 4
    if (pad) {
      this.chunks.push(new Uint8Array(pad))
      this.length += pad
    }
    const view: Record<string, number> = { buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength }
    if (target) view.target = target
    this.chunks.push(bytes.slice())
    this.length += bytes.byteLength
    this.json.bufferViews.push(view)
    return this.json.bufferViews.length - 1
  }

  accessor(typed: Typed, type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4', componentType: number, options: { target?: number; minmax?: boolean; normalized?: boolean } = {}): number {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]
    const accessor: Record<string, unknown> = { bufferView: this.view(typed, options.target), componentType, count: typed.length / size, type }
    if (options.normalized) accessor.normalized = true
    if (options.minmax) {
      const min = new Array<number>(size).fill(Infinity)
      const max = new Array<number>(size).fill(-Infinity)
      for (let i = 0; i < typed.length; i++) {
        const c = i % size
        min[c] = Math.min(min[c]!, typed[i]!)
        max[c] = Math.max(max[c]!, typed[i]!)
      }
      accessor.min = min.map((v) => round(v, 1e6))
      accessor.max = max.map((v) => round(v, 1e6))
    }
    this.json.accessors.push(accessor)
    return this.json.accessors.length - 1
  }

  node(node: Record<string, unknown>): number {
    this.json.nodes.push(node)
    return this.json.nodes.length - 1
  }

  glb(): Uint8Array {
    const bin = new Uint8Array(this.length)
    let o = 0
    for (const c of this.chunks) {
      bin.set(c, o)
      o += c.byteLength
    }
    const json = this.json as unknown as Record<string, unknown>
    json.buffers = [{ byteLength: bin.byteLength }]
    for (const key of Object.keys(json)) if (Array.isArray(json[key]) && (json[key] as unknown[]).length === 0) delete json[key]
    const text = new TextEncoder().encode(JSON.stringify(json))
    const jp = Math.ceil(text.byteLength / 4) * 4
    const bp = Math.ceil(bin.byteLength / 4) * 4
    const total = 12 + 8 + jp + 8 + bp
    const out = new Uint8Array(total)
    const dv = new DataView(out.buffer)
    dv.setUint32(0, 0x46546c67, true)
    dv.setUint32(4, 2, true)
    dv.setUint32(8, total, true)
    dv.setUint32(12, jp, true)
    dv.setUint32(16, 0x4e4f534a, true)
    out.fill(0x20, 20, 20 + jp)
    out.set(text, 20)
    dv.setUint32(20 + jp, bp, true)
    dv.setUint32(24 + jp, 0x004e4942, true)
    out.set(bin, 28 + jp)
    return out
  }
}

/** sRGB "#rrggbb" -> linear [r, g, b]. */
export function linearColor(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }) as [number, number, number]
}

const DEG = Math.PI / 180

/** A quaternion [x, y, z, w] from XYZ Euler degrees (three.js order). */
export function quatXYZ(xd: number, yd: number, zd: number): [number, number, number, number] {
  const x = (xd * DEG) / 2
  const y = (yd * DEG) / 2
  const z = (zd * DEG) / 2
  const c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z)
  const s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z)
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]
}

/**
 * Writes a one-mesh .glb again as separate, named parts (pure, unit tested):
 * same look, same place, same materials and textures, one node per thing
 * found by `loosePieces`. The parts are then ordinary parts of a model, so
 * each can be an object of its own (`model.part`). The original file is
 * never changed.
 */
import { sanitizeNodeName, splitGltf, type GltfDocument } from '../motion/glb'
import { loosePieces, type LooseOptions, type LoosePiece } from './pieces'

export interface SplitGlb {
  bytes: Uint8Array
  /** In the file's order: the ground first, then the biggest. */
  parts: { name: string; ground: boolean; triangles: number }[]
}

interface Primitive {
  attributes: Record<string, number>
  indices?: number
  material?: number
  mode?: number
  targets?: unknown[]
  extensions?: Record<string, unknown>
}
type Json = GltfDocument & {
  meshes?: { name?: string; primitives: Primitive[] }[]
  images?: { bufferView?: number; uri?: string }[]
  extensions?: Record<string, unknown>
}

const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }

type Mat = number[]
const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function multiply(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!
  return out
}

function matrixOf(node: { matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }): Mat {
  if (node.matrix) return node.matrix
  const [x, y, z, w] = (node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]
  const [sx, sy, sz] = (node.scale ?? [1, 1, 1]) as [number, number, number]
  const [tx, ty, tz] = (node.translation ?? [0, 0, 0]) as [number, number, number]
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ]
}

/** Bytes of one accessor, tightly packed. */
function packed(json: Json, bin: Uint8Array, index: number): { data: Uint8Array; element: number; accessor: Record<string, unknown> & { count: number; componentType: number; type: string } } {
  const accessor = json.accessors?.[index] as (Record<string, unknown> & { count: number; componentType: number; type: string; bufferView?: number; byteOffset?: number; sparse?: unknown }) | undefined
  const view = accessor?.bufferView === undefined ? undefined : json.bufferViews?.[accessor.bufferView]
  if (!accessor || !view || accessor.sparse) throw new Error('its shape is stored in a way that cannot be taken apart here')
  const element = (WIDTH[accessor.type] ?? 0) * (BYTES[accessor.componentType] ?? 0)
  const stride = view.byteStride || element
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  if (!element || view.buffer !== 0 || start + stride * (accessor.count - 1) + element > bin.byteLength) throw new Error('the file is damaged')
  const data = new Uint8Array(accessor.count * element)
  for (let i = 0; i < accessor.count; i++) data.set(bin.subarray(start + i * stride, start + i * stride + element), i * element)
  return { data, element, accessor }
}

function numbers(data: Uint8Array, componentType: number, normalized: boolean): number[] {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const size = BYTES[componentType]!
  const out: number[] = []
  for (let at = 0; at < data.byteLength; at += size) {
    if (componentType === 5126) out.push(dv.getFloat32(at, true))
    else if (componentType === 5125) out.push(dv.getUint32(at, true))
    else if (componentType === 5123) out.push(normalized ? dv.getUint16(at, true) / 65535 : dv.getUint16(at, true))
    else if (componentType === 5122) out.push(normalized ? Math.max(-1, dv.getInt16(at, true) / 32767) : dv.getInt16(at, true))
    else if (componentType === 5121) out.push(normalized ? dv.getUint8(at) / 255 : dv.getUint8(at))
    else out.push(normalized ? Math.max(-1, dv.getInt8(at) / 127) : dv.getInt8(at))
  }
  return out
}

/** The path from a scene root to the mesh node to split (its index last). */
function meshNodePath(json: Json, part: string): number[] {
  const nodes = json.nodes ?? []
  const parent = new Map<number, number>()
  nodes.forEach((n, i) => n.children?.forEach((c) => parent.set(c, i)))
  const wanted = part.replace(/\/$/, '')
  let found = nodes.flatMap((n, i) => (n.mesh === undefined ? [] : [i]))
  if (wanted) found = found.filter((i) => sanitizeNodeName(nodes[i]!.name ?? '') === wanted)
  if (found.length !== 1) throw new Error(found.length ? 'it has several shapes' : 'its shape was not found in the file')
  const path = [found[0]!]
  while (parent.has(path[0]!)) path.unshift(parent.get(path[0]!)!)
  return path
}

/** Names for pieces: "Ground", "Piece 1", and "Piece 4", "Piece 4 (2)"... for ones that look the same. */
export function pieceNames(pieces: readonly Pick<LoosePiece, 'ground' | 'alike'>[]): string[] {
  const numberOf = new Map<number, number>()
  const seen = new Map<string, number>()
  let grounds = 0
  return pieces.map((p) => {
    if (p.ground) return ++grounds === 1 ? 'Ground' : `Ground ${grounds}`
    if (!numberOf.has(p.alike)) numberOf.set(p.alike, numberOf.size + 1)
    const base = `Piece ${numberOf.get(p.alike)}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base} (${n})`
  })
}

/**
 * The model's one mesh (or the mesh of `part`) as a new .glb of separate
 * parts. Throws a plain reason when it cannot be done; returns null when
 * everything in it touches (there is nothing to separate).
 */
export function splitLooseGlb(bytes: Uint8Array, part = '', options: LooseOptions = {}): SplitGlb | null {
  const { json: read, bin } = splitGltf(bytes)
  const json = read as Json
  if (!bin) throw new Error('only .glb files can be taken apart (export it as .glb)')
  if (JSON.stringify(json.extensionsUsed ?? []).match(/draco|meshopt/i)) throw new Error('the file is compressed (export it without compression)')
  const path = meshNodePath(json, part)
  const nodes = json.nodes!
  const source = nodes[path.at(-1)!]!
  const mesh = json.meshes?.[source.mesh!]
  if (!mesh) throw new Error('the file is damaged')
  const world = path.reduce<Mat>((m, i) => multiply(m, matrixOf(nodes[i]!)), IDENTITY)

  // Every triangle, in the file's own space (Y up), remembering which primitive it came from.
  const positions: number[] = []
  const indices: number[] = []
  const owner: number[] = []
  const primitives = mesh.primitives.map((primitive, p) => {
    if ((primitive.mode ?? 4) !== 4) throw new Error('it is not made of triangles')
    if (primitive.targets?.length) throw new Error('it changes shape while it plays')
    if (primitive.attributes.JOINTS_0 !== undefined) throw new Error('it is a character with bones')
    const attributes = Object.entries(primitive.attributes).map(([name, index]) => ({ name, ...packed(json, bin, index) }))
    const position = attributes.find((a) => a.name === 'POSITION')
    if (!position) throw new Error('the file is damaged')
    const at = numbers(position.data, position.accessor.componentType, position.accessor.normalized === true)
    const list = primitive.indices === undefined ? Array.from({ length: position.accessor.count }, (_, i) => i) : (() => {
      const read = packed(json, bin, primitive.indices)
      return numbers(read.data, read.accessor.componentType, false)
    })()
    const base = positions.length / 3
    for (let i = 0; i + 2 < at.length; i += 3) {
      const [x, y, z] = [at[i]!, at[i + 1]!, at[i + 2]!]
      for (let r = 0; r < 3; r++) positions.push(world[r]! * x + world[4 + r]! * y + world[8 + r]! * z + world[12 + r]!)
    }
    const first = owner.length
    for (let i = 0; i + 2 < list.length; i += 3) {
      indices.push(base + list[i]!, base + list[i + 1]!, base + list[i + 2]!)
      owner.push(p)
    }
    return { primitive, attributes, list, first }
  })
  const pieces = loosePieces(positions, indices, options)
  if (pieces.length < 2) return null

  const chunks: Uint8Array[] = []
  let length = 0
  const bufferViews: Record<string, unknown>[] = []
  const accessors: Record<string, unknown>[] = []
  const store = (data: Uint8Array, target?: number): number => {
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.byteLength, ...(target ? { target } : {}) })
    chunks.push(data)
    length += data.byteLength
    const pad = (4 - (length % 4)) % 4
    if (pad) chunks.push(new Uint8Array(pad))
    length += pad
    return bufferViews.length - 1
  }
  const names = pieceNames(pieces)
  const meshes = pieces.map((piece) => {
    const byPrimitive = new Map<number, number[]>()
    for (const t of piece.triangles) {
      const list = byPrimitive.get(owner[t]!)
      if (list) list.push(t)
      else byPrimitive.set(owner[t]!, [t])
    }
    return {
      primitives: [...byPrimitive].sort((a, b) => a[0] - b[0]).map(([p, triangles]) => {
        const { primitive, attributes, list, first } = primitives[p]!
        const renumbered = new Map<number, number>()
        const kept: number[] = []
        const index = new Uint32Array(triangles.length * 3)
        triangles.forEach((t, i) => {
          for (let k = 0; k < 3; k++) {
            const old = list[(t - first) * 3 + k]!
            let next = renumbered.get(old)
            if (next === undefined) {
              renumbered.set(old, (next = kept.length))
              kept.push(old)
            }
            index[i * 3 + k] = next
          }
        })
        const out: Record<string, number> = {}
        for (const { name, data, element, accessor } of attributes) {
          // Vertex data starts every element on 4 bytes (glTF asks for it).
          const stride = Math.ceil(element / 4) * 4
          const compact = new Uint8Array(kept.length * stride)
          kept.forEach((old, i) => compact.set(data.subarray(old * element, (old + 1) * element), i * stride))
          const view = store(compact, 34962)
          if (stride !== element) bufferViews[view]!.byteStride = stride
          const described: Record<string, unknown> = { bufferView: view, componentType: accessor.componentType, count: kept.length, type: accessor.type }
          if (accessor.normalized) described.normalized = true
          if (name === 'POSITION') {
            const values = numbers(data, accessor.componentType, false)
            const min = [Infinity, Infinity, Infinity]
            const max = [-Infinity, -Infinity, -Infinity]
            for (const old of kept) {
              for (let a = 0; a < 3; a++) {
                min[a] = Math.min(min[a]!, values[old * 3 + a]!)
                max[a] = Math.max(max[a]!, values[old * 3 + a]!)
              }
            }
            Object.assign(described, { min, max })
          }
          out[name] = accessors.push(described) - 1
        }
        const small = kept.length <= 65535 ? new Uint16Array(index) : index
        const view = store(new Uint8Array(small.buffer), 34963)
        const indicesAt = accessors.push({ bufferView: view, componentType: kept.length <= 65535 ? 5123 : 5125, count: index.length, type: 'SCALAR' }) - 1
        return { attributes: out, indices: indicesAt, ...(primitive.material !== undefined ? { material: primitive.material } : {}) }
      }),
    }
  })
  const images = json.images?.map((image) => {
    if (image.bufferView === undefined) return image
    const view = json.bufferViews![image.bufferView]!
    return { ...image, bufferView: store(bin.slice(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)) }
  })

  // The nodes above the mesh keep their place and turn; the parts hang from the last one.
  const outNodes: Record<string, unknown>[] = path.map((index, depth) => {
    const { name, translation, rotation, scale, matrix } = nodes[index]!
    return Object.fromEntries(Object.entries({ name: name ? `${name} (whole)` : undefined, translation, rotation, scale, matrix, children: depth < path.length - 1 ? [depth + 1] : pieces.map((_, i) => path.length + i) }).filter(([, v]) => v !== undefined))
  })
  names.forEach((name, i) => outNodes.push({ name, mesh: i }))
  const keep = Object.fromEntries(['materials', 'textures', 'samplers', 'extensionsRequired'].flatMap((key) => (json[key] === undefined ? [] : [[key, json[key]]])))
  const used = (json.extensionsUsed ?? []).filter((name) => name !== 'KHR_lights_punctual')
  const out = {
    asset: { version: '2.0', generator: 'Foliage' },
    ...keep,
    ...(used.length ? { extensionsUsed: used } : {}),
    ...(images ? { images } : {}),
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: outNodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  }
  return { bytes: writeGlb(out, chunks, length), parts: pieces.map((p, i) => ({ name: names[i]!, ground: p.ground, triangles: p.triangles.length })) }
}

function writeGlb(json: unknown, chunks: readonly Uint8Array[], length: number): Uint8Array {
  let text = new TextEncoder().encode(JSON.stringify(json))
  const pad = (4 - (text.byteLength % 4)) % 4
  if (pad) {
    const padded = new Uint8Array(text.byteLength + pad).fill(0x20)
    padded.set(text)
    text = padded
  }
  const out = new Uint8Array(28 + text.byteLength + length)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, out.byteLength, true)
  dv.setUint32(12, text.byteLength, true)
  dv.setUint32(16, 0x4e4f534a, true)
  out.set(text, 20)
  dv.setUint32(20 + text.byteLength, length, true)
  dv.setUint32(24 + text.byteLength, 0x004e4942, true)
  let at = 28 + text.byteLength
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}

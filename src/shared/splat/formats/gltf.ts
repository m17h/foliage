/**
 * glTF with `KHR_gaussian_splatting` (ratified 2026; PlayCanvas, Cesium,
 * Babylon.js and three.js read it): primitives whose attributes are
 * POSITION, KHR_gaussian_splatting:SCALE (linear), :ROTATION (x y z w),
 * :OPACITY (linear), :SH_DEGREE_0_COEF_0 (base colour as SH) and optional
 * :SH_DEGREE_n_COEF_k (higher-order colour). Every such primitive of the
 * default scene is read with its node's transform applied (glTF is y up,
 * metres). `.glb` and `.gltf` with embedded (data:) buffers are read; a
 * `.gltf` with separate .bin files gives a clear message.
 */
import { SH_C0, concatClouds, createCloud, shCoeffCount, transformCloud, type SplatCloud } from '../data'
import { SplatFileError, asView, checkCount, normalizeQuat, type ReadSplatOptions, type SplatFileInfo } from './common'

const EXT = 'KHR_gaussian_splatting'

interface Accessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }
interface BufferView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }
interface Node { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }
interface Gltf {
  asset?: { version?: string }
  scene?: number
  scenes?: { nodes?: number[] }[]
  nodes?: Node[]
  meshes?: { primitives: { attributes: Record<string, number>; extensions?: Record<string, unknown> }[] }[]
  accessors?: Accessor[]
  bufferViews?: BufferView[]
  buffers?: { uri?: string; byteLength: number }[]
  extensionsRequired?: string[]
}

const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }

export function looksLikeGlb(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46
}

function parseContainer(bytes: Uint8Array, name: string): { json: Gltf; bin: Uint8Array | null } {
  if (looksLikeGlb(bytes)) {
    const v = asView(bytes)
    const length = Math.min(bytes.byteLength, v.getUint32(8, true))
    let o = 12
    let json: Gltf | null = null
    let bin: Uint8Array | null = null
    while (o + 8 <= length) {
      const len = v.getUint32(o, true)
      const type = v.getUint32(o + 4, true)
      const chunk = bytes.subarray(o + 8, o + 8 + len)
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk)) as Gltf
      else if (type === 0x004e4942) bin = chunk
      o += 8 + len
    }
    if (!json) throw new SplatFileError(`"${name}" is a .glb without its JSON part: the file is damaged.`)
    return { json, bin }
  }
  try {
    return { json: JSON.parse(new TextDecoder().decode(bytes)) as Gltf, bin: null }
  } catch {
    throw new SplatFileError(`"${name}" is not valid glTF (neither .glb nor JSON).`)
  }
}

function base64(uri: string): Uint8Array {
  const data = uri.slice(uri.indexOf(',') + 1)
  const text = typeof atob === 'function' ? atob(data) : (globalThis as { Buffer?: { from(s: string, e: string): { toString(e: string): string } } }).Buffer!.from(data, 'base64').toString('binary')
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  return out
}

/** Column-major 4x4 from a glTF node. */
function nodeMatrix(n: Node): number[] {
  if (n.matrix) return n.matrix.slice()
  const [tx, ty, tz] = n.translation ?? [0, 0, 0]
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1]
  const [sx, sy, sz] = n.scale ?? [1, 1, 1]
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, (2 * (x! * y! + w! * z!)) * sx!, (2 * (x! * z! - w! * y!)) * sx!, 0,
    (2 * (x! * y! - w! * z!)) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, (2 * (y! * z! + w! * x!)) * sy!, 0,
    (2 * (x! * z! + w! * y!)) * sz!, (2 * (y! * z! - w! * x!)) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ]
}

function mul(a: number[], b: number[]): number[] {
  const o = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!
  return o
}

const isIdentity = (m: number[]) => m.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-9)

export function readGltfSplat(bytes: Uint8Array, name: string, options: ReadSplatOptions = {}): { cloud: SplatCloud; info: SplatFileInfo } {
  const { json, bin } = parseContainer(bytes, name)
  const unsupported = (json.extensionsRequired ?? []).filter((e) => e !== EXT && e !== 'KHR_mesh_quantization')
  if (unsupported.length) {
    throw new SplatFileError(`"${name}" needs ${unsupported.join(', ')}, which Foliage does not read for splats. Export it uncompressed, or as .spz or .ply.`)
  }
  const buffers = (json.buffers ?? []).map((b, i) => {
    if (b.uri === undefined) {
      if (!bin) throw new SplatFileError(`"${name}" refers to a binary part it does not have: the file is damaged.`)
      return bin
    }
    if (b.uri.startsWith('data:')) return base64(b.uri)
    throw new SplatFileError(`"${name}" keeps its data in "${b.uri}" (buffer ${i}). Export it as a single .glb, or as .spz or .ply.`)
  })
  const accessor = (index: number | undefined, label: string): { read(i: number, c: number): number; count: number; size: number } => {
    const a = index === undefined ? undefined : json.accessors?.[index]
    if (!a) throw new SplatFileError(`"${name}" has no ${label} data for a splat primitive.`)
    const size = SIZES[a.type] ?? 1
    if (a.bufferView === undefined) return { read: () => 0, count: a.count, size }
    const view = json.bufferViews![a.bufferView]!
    const buffer = buffers[view.buffer]!
    const elem = { 5126: 4, 5121: 1, 5120: 1, 5123: 2, 5122: 2, 5125: 4 }[a.componentType] ?? 4
    const stride = view.byteStride ?? elem * size
    const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
    if (base + stride * (a.count - 1) + elem * size > buffer.byteLength) throw new SplatFileError(`"${name}" is cut short in its ${label} data.`)
    const dv = asView(buffer)
    const n = a.normalized
    const get: (o: number) => number =
      a.componentType === 5126 ? (o) => dv.getFloat32(o, true)
      : a.componentType === 5121 ? (o) => (n ? dv.getUint8(o) / 255 : dv.getUint8(o))
      : a.componentType === 5120 ? (o) => (n ? Math.max(-1, dv.getInt8(o) / 127) : dv.getInt8(o))
      : a.componentType === 5123 ? (o) => (n ? dv.getUint16(o, true) / 65535 : dv.getUint16(o, true))
      : a.componentType === 5122 ? (o) => (n ? Math.max(-1, dv.getInt16(o, true) / 32767) : dv.getInt16(o, true))
      : (o) => dv.getUint32(o, true)
    return { read: (i, c) => get(base + i * stride + c * elem), count: a.count, size }
  }
  const clouds: SplatCloud[] = []
  const visit = (index: number, parent: number[]) => {
    const node = json.nodes?.[index]
    if (!node) return
    const world = mul(parent, nodeMatrix(node))
    const mesh = node.mesh === undefined ? undefined : json.meshes?.[node.mesh]
    for (const prim of mesh?.primitives ?? []) {
      if (!prim.extensions?.[EXT]) continue
      const at = prim.attributes
      const pos = accessor(at.POSITION, 'POSITION')
      const count = pos.count
      checkCount(count, name)
      const scale = accessor(at[`${EXT}:SCALE`], 'SCALE')
      const rot = accessor(at[`${EXT}:ROTATION`], 'ROTATION')
      const op = accessor(at[`${EXT}:OPACITY`], 'OPACITY')
      const dc = accessor(at[`${EXT}:SH_DEGREE_0_COEF_0`], 'SH_DEGREE_0_COEF_0')
      let degree = 0
      while (degree < 3 && at[`${EXT}:SH_DEGREE_${degree + 1}_COEF_0`] !== undefined) degree++
      if (options.skipSH) degree = 0
      const cloud = createCloud(count, degree)
      for (let i = 0; i < count; i++) {
        for (let a = 0; a < 3; a++) {
          cloud.positions[i * 3 + a] = pos.read(i, a)
          cloud.scales[i * 3 + a] = scale.read(i, a)
          cloud.colors[i * 3 + a] = 0.5 + SH_C0 * dc.read(i, a)
        }
        for (let a = 0; a < 4; a++) cloud.rotations[i * 4 + a] = rot.read(i, a)
        normalizeQuat(cloud.rotations, i)
        cloud.opacities[i] = Math.min(1, Math.max(0, op.read(i, 0)))
      }
      if (cloud.sh) {
        const n = shCoeffCount(degree)
        let k = 0
        for (let d = 1; d <= degree; d++) {
          for (let c = 0; c < 2 * d + 1; c++, k++) {
            const acc = accessor(at[`${EXT}:SH_DEGREE_${d}_COEF_${c}`], `SH degree ${d}`)
            for (let i = 0; i < count; i++) for (let ch = 0; ch < 3; ch++) cloud.sh.coeffs[(i * n + k) * 3 + ch] = acc.read(i, ch)
          }
        }
      }
      clouds.push(isIdentity(world) ? cloud : transformCloud(cloud, world))
    }
    for (const child of node.children ?? []) visit(child, world)
  }
  const sceneNodes = json.scenes?.[json.scene ?? 0]?.nodes ?? (json.nodes ?? []).map((_, i) => i)
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  for (const n of sceneNodes) visit(n, identity)
  if (!clouds.length) throw new SplatFileError(`"${name}" is a glTF file without Gaussian splats (no ${EXT} primitive). Add it as a 3D model instead.`)
  options.onProgress?.(1)
  return { cloud: clouds.length === 1 ? clouds[0]! : concatClouds(clouds), info: { format: 'gltf', upHint: 'y', notes: ['glTF KHR_gaussian_splatting'] } }
}

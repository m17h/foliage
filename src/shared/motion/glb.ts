/**
 * Reads animation libraries straight from glTF bytes, without three.js
 * loaders and without touching meshes or textures: the skeleton (every node
 * with its rest transform) and, on demand, one clip at a time. A library
 * with 250 clips lists its clips from the JSON alone; a clip's keyframes are
 * decoded only when something plays, previews or bakes it.
 *
 * Node names follow three.js (`sanitizeName`), so tracks bind to the bones
 * of a model loaded by GLTFLoader.
 *
 * Supported: float keyframes and normalized integer rotations
 * (KHR_mesh_quantization), LINEAR / STEP / CUBICSPLINE (the spline's tangents
 * are dropped: played linearly). Not supported (reported, not thrown):
 * meshopt-compressed or sparse animation data.
 */

/** Same rule as three's PropertyBinding.sanitizeNodeName. */
export function sanitizeNodeName(name: string): string {
  return name.replace(/\s/g, '_').replace(/[[\]\.:\/]/g, '')
}

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]

/** One node of a skeleton (or any node of the file), parents always before children. */
export interface RigNode {
  /** three's spelling of the node name ("UpperArm.L" becomes "UpperArmL"). */
  name: string
  /** Index of the parent in the same list, -1 at the top. */
  parent: number
  /** Rest transform relative to the parent. */
  t: Vec3
  r: Quat
  s: Vec3
  /** A joint of a skin, or a node a clip animates. */
  bone: boolean
}

export interface Rig {
  nodes: RigNode[]
}

export type TrackPath = 'position' | 'quaternion' | 'scale'

export interface MotionTrack {
  /** Rig node name (three's spelling). */
  node: string
  path: TrackPath
  times: Float32Array
  values: Float32Array
  /** Hold each key until the next (glTF STEP). */
  step?: boolean
}

export interface MotionClip {
  name: string
  /** Seconds. */
  duration: number
  tracks: MotionTrack[]
}

export interface ClipHeader {
  name: string
  duration: number
  /** Index in the file's animations. */
  index: number
}

interface Accessor {
  bufferView?: number
  byteOffset?: number
  componentType: number
  normalized?: boolean
  count: number
  type: string
  max?: number[]
  sparse?: unknown
}
interface BufferView {
  buffer: number
  byteOffset?: number
  byteLength: number
  byteStride?: number
  extensions?: Record<string, unknown>
}
interface NodeJson {
  name?: string
  children?: number[]
  translation?: number[]
  rotation?: number[]
  scale?: number[]
  matrix?: number[]
  mesh?: number
}
interface AnimationJson {
  name?: string
  channels: { sampler: number; target: { node?: number; path: string } }[]
  samplers: { input: number; output: number; interpolation?: string }[]
}
export interface GltfDocument {
  asset?: { version?: string; generator?: string; extras?: Record<string, unknown> }
  scene?: number
  scenes?: { nodes?: number[] }[]
  nodes?: NodeJson[]
  skins?: { joints: number[]; skeleton?: number }[]
  animations?: AnimationJson[]
  accessors?: Accessor[]
  bufferViews?: BufferView[]
  buffers?: { byteLength: number; uri?: string }[]
  extensionsUsed?: string[]
  extensionsRequired?: string[]
  [key: string]: unknown
}

const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }

/** Splits a .glb into its JSON and binary chunk, or reads a .gltf's JSON. Throws plain messages. */
export function splitGltf(bytes: Uint8Array): { json: GltfDocument; bin: Uint8Array | null } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength >= 20 && dv.getUint32(0, true) === GLB_MAGIC) {
    const total = Math.min(dv.getUint32(8, true), bytes.byteLength)
    let offset = 12
    let json: GltfDocument | null = null
    let bin: Uint8Array | null = null
    while (offset + 8 <= total) {
      const length = dv.getUint32(offset, true)
      const type = dv.getUint32(offset + 4, true)
      const start = offset + 8
      if (start + length > total) throw new Error('the file is cut short')
      const chunk = bytes.subarray(start, start + length)
      if (type === JSON_CHUNK && !json) json = JSON.parse(new TextDecoder().decode(chunk)) as GltfDocument
      else if (type === BIN_CHUNK && !bin) bin = chunk
      offset = start + length + ((4 - (length % 4)) % 4)
    }
    if (!json) throw new Error('the file has no glTF description')
    return { json, bin }
  }
  const text = new TextDecoder().decode(bytes).replace(/^﻿/, '')
  try {
    return { json: JSON.parse(text) as GltfDocument, bin: null }
  } catch {
    throw new Error('it is not a glTF file')
  }
}

/** Topmost nodes of the default scene (all parentless nodes when there is no scene list). */
function sceneRoots(json: GltfDocument): number[] {
  const nodes = json.nodes ?? []
  const scene = json.scenes?.[json.scene ?? 0]
  if (scene?.nodes?.length) return scene.nodes
  const child = new Set<number>()
  for (const n of nodes) for (const c of n.children ?? []) child.add(c)
  return nodes.map((_, i) => i).filter((i) => !child.has(i))
}

function trsFromMatrix(m: number[]): { t: Vec3; r: Quat; s: Vec3 } {
  // Column-major 4x4 without shear.
  const sx = Math.hypot(m[0]!, m[1]!, m[2]!)
  const sy = Math.hypot(m[4]!, m[5]!, m[6]!)
  const sz = Math.hypot(m[8]!, m[9]!, m[10]!)
  const r00 = m[0]! / sx, r10 = m[1]! / sx, r20 = m[2]! / sx
  const r01 = m[4]! / sy, r11 = m[5]! / sy, r21 = m[6]! / sy
  const r02 = m[8]! / sz, r12 = m[9]! / sz, r22 = m[10]! / sz
  const trace = r00 + r11 + r22
  let q: Quat
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    q = [(r21 - r12) * s, (r02 - r20) * s, (r10 - r01) * s, 0.25 / s]
  } else if (r00 > r11 && r00 > r22) {
    const s = 2 * Math.sqrt(1 + r00 - r11 - r22)
    q = [0.25 * s, (r01 + r10) / s, (r02 + r20) / s, (r21 - r12) / s]
  } else if (r11 > r22) {
    const s = 2 * Math.sqrt(1 + r11 - r00 - r22)
    q = [(r01 + r10) / s, 0.25 * s, (r12 + r21) / s, (r02 - r20) / s]
  } else {
    const s = 2 * Math.sqrt(1 + r22 - r00 - r11)
    q = [(r02 + r20) / s, (r12 + r21) / s, 0.25 * s, (r10 - r01) / s]
  }
  return { t: [m[12]!, m[13]!, m[14]!], r: q, s: [sx, sy, sz] }
}

/**
 * A glTF file opened as an animation source: its rig and its clip list.
 * `clip(i)` decodes one animation (cached by the caller if wanted).
 */
export class GltfMotionSource {
  readonly json: GltfDocument
  readonly rig: Rig
  readonly clips: ClipHeader[]
  /** Why clips cannot be decoded (compressed animation data), or null. */
  readonly unsupported: string | null
  /** Rig index of each glTF node index (-1 for nodes outside the default scene). */
  private readonly rigIndex: number[]
  private readonly buffers: (Uint8Array | null)[]

  /** `buffers`: the binary of each glTF buffer (the GLB chunk for buffer 0 of a .glb). */
  constructor(json: GltfDocument, buffers: (Uint8Array | null)[]) {
    this.json = json
    this.buffers = buffers
    const nodes = json.nodes ?? []
    const joints = new Set<number>()
    for (const skin of json.skins ?? []) for (const j of skin.joints ?? []) joints.add(j)
    for (const a of json.animations ?? []) for (const c of a.channels ?? []) if (c.target.node !== undefined) joints.add(c.target.node)
    // Depth-first from the scene roots: parents before children.
    const rigNodes: RigNode[] = []
    const rigIndex = nodes.map(() => -1)
    const used = new Map<string, number>()
    const unique = (raw: string) => {
      const name = sanitizeNodeName(raw)
      const n = used.get(name)
      if (n === undefined) {
        used.set(name, 0)
        return name
      }
      used.set(name, n + 1)
      return `${name}_${n + 1}`
    }
    const visit = (i: number, parent: number) => {
      const node = nodes[i]
      if (!node || rigIndex[i] !== -1) return
      const trs = node.matrix ? trsFromMatrix(node.matrix) : null
      rigIndex[i] = rigNodes.length
      rigNodes.push({
        name: unique(node.name ?? ''),
        parent,
        t: trs?.t ?? ((node.translation as Vec3 | undefined)?.slice() as Vec3) ?? [0, 0, 0],
        r: trs?.r ?? ((node.rotation as Quat | undefined)?.slice() as Quat) ?? [0, 0, 0, 1],
        s: trs?.s ?? ((node.scale as Vec3 | undefined)?.slice() as Vec3) ?? [1, 1, 1],
        bone: joints.has(i),
      })
      const self = rigIndex[i]!
      for (const c of node.children ?? []) visit(c, self)
    }
    for (const root of sceneRoots(json)) visit(root, -1)
    this.rigIndex = rigIndex
    this.rig = { nodes: rigNodes }
    const accessors = json.accessors ?? []
    this.clips = (json.animations ?? []).map((a, index) => {
      let duration = 0
      for (const s of a.samplers ?? []) duration = Math.max(duration, accessors[s.input]?.max?.[0] ?? 0)
      return { name: a.name?.trim() || `Animation ${index + 1}`, duration: Math.round(duration * 1000) / 1000, index }
    })
    const compressed = (json.bufferViews ?? []).some((v) => v.extensions && ('EXT_meshopt_compression' in v.extensions || 'KHR_meshopt_compression' in v.extensions))
    this.unsupported = compressed ? 'its data is meshopt-compressed (export the library without compression)' : null
  }

  /** Opens .glb bytes (or a .gltf whose buffers are embedded as data: URIs). */
  static fromBytes(bytes: Uint8Array): GltfMotionSource {
    const { json, bin } = splitGltf(bytes)
    const buffers = (json.buffers ?? []).map((b, i) => {
      if (i === 0 && bin && !b.uri) return bin
      if (b.uri?.startsWith('data:')) return decodeDataUri(b.uri)
      return null
    })
    return new GltfMotionSource(json, buffers)
  }

  /** URIs of external buffers this source needs (a .gltf with a .bin beside it). */
  get externalBuffers(): { index: number; uri: string }[] {
    return (this.json.buffers ?? []).flatMap((b, index) => (b.uri && !b.uri.startsWith('data:') && !this.buffers[index] ? [{ index, uri: b.uri }] : []))
  }

  setBuffer(index: number, bytes: Uint8Array): void {
    this.buffers[index] = bytes
  }

  /** Clip header by name: exact, then ignoring case and the characters three removes. */
  find(name: string): ClipHeader | null {
    const exact = this.clips.find((c) => c.name === name)
    if (exact) return exact
    const key = sanitizeNodeName(name).toLowerCase()
    return this.clips.find((c) => sanitizeNodeName(c.name).toLowerCase() === key) ?? null
  }

  /** Decodes one animation into plain tracks. Throws a plain message when it cannot. */
  clip(index: number): MotionClip {
    if (this.unsupported) throw new Error(`the library can't be read: ${this.unsupported}`)
    const a = this.json.animations?.[index]
    const header = this.clips[index]
    if (!a || !header) throw new Error(`no animation ${index}`)
    const tracks: MotionTrack[] = []
    for (const channel of a.channels ?? []) {
      const nodeIndex = channel.target.node
      if (nodeIndex === undefined) continue
      const ri = this.rigIndex[nodeIndex] ?? -1
      if (ri < 0) continue
      const path = channel.target.path === 'translation' ? 'position' : channel.target.path === 'rotation' ? 'quaternion' : channel.target.path === 'scale' ? 'scale' : null
      if (!path) continue
      const sampler = a.samplers[channel.sampler]
      if (!sampler) continue
      const times = this.read(sampler.input)
      let values = this.read(sampler.output)
      const size = path === 'quaternion' ? 4 : 3
      if (sampler.interpolation === 'CUBICSPLINE') {
        // [in-tangent, value, out-tangent] per key: keep the values.
        const out = new Float32Array(times.length * size)
        for (let k = 0; k < times.length; k++) out.set(values.subarray((k * 3 + 1) * size, (k * 3 + 2) * size), k * size)
        values = out
      }
      if (values.length < times.length * size) continue
      tracks.push({ node: this.rig.nodes[ri]!.name, path, times, values: values.length === times.length * size ? values : values.slice(0, times.length * size), step: sampler.interpolation === 'STEP' || undefined })
    }
    return { name: header.name, duration: header.duration, tracks }
  }

  /** Accessor data as floats (normalized integers mapped to -1..1 / 0..1). */
  private read(index: number): Float32Array {
    const accessor = this.json.accessors?.[index]
    if (!accessor) throw new Error(`missing accessor ${index}`)
    if (accessor.sparse) throw new Error('sparse animation data is not supported')
    const width = COMPONENTS[accessor.type] ?? 1
    const out = new Float32Array(accessor.count * width)
    if (accessor.bufferView === undefined) return out
    const view = this.json.bufferViews?.[accessor.bufferView]
    if (!view) throw new Error(`missing buffer view ${accessor.bufferView}`)
    const buffer = this.buffers[view.buffer]
    if (!buffer) throw new Error('the library needs a .bin file that is not loaded')
    const componentSize = accessor.componentType === 5126 || accessor.componentType === 5125 ? 4 : accessor.componentType === 5122 || accessor.componentType === 5123 ? 2 : 1
    const stride = view.byteStride && view.byteStride > 0 ? view.byteStride : width * componentSize
    const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
    if (base + stride * (accessor.count - 1) + width * componentSize > buffer.byteLength) throw new Error('animation data runs past the end of its buffer')
    const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    const n = accessor.normalized
    for (let i = 0; i < accessor.count; i++) {
      for (let c = 0; c < width; c++) {
        const at = base + i * stride + c * componentSize
        let v: number
        switch (accessor.componentType) {
          case 5126: v = dv.getFloat32(at, true); break
          case 5120: v = dv.getInt8(at); if (n) v = Math.max(v / 127, -1); break
          case 5121: v = dv.getUint8(at); if (n) v /= 255; break
          case 5122: v = dv.getInt16(at, true); if (n) v = Math.max(v / 32767, -1); break
          case 5123: v = dv.getUint16(at, true); if (n) v /= 65535; break
          case 5125: v = dv.getUint32(at, true); break
          default: throw new Error(`unknown component type ${accessor.componentType}`)
        }
        out[i * width + c] = v
      }
    }
    return out
  }
}

function decodeDataUri(uri: string): Uint8Array | null {
  const comma = uri.indexOf(',')
  if (comma < 0 || !uri.slice(0, comma).includes('base64')) return null
  const text = uri.slice(comma + 1)
  if (typeof atob === 'function') {
    const bin = atob(text)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  return null
}

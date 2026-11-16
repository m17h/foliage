/**
 * Reads the triangles of a collider that came with a splat (`*.collider.glb`:
 * made from the project's content, or a world-generation service's collider
 * mesh): every mesh primitive's positions and indices, through the node
 * transforms, joined into one soup. No materials, no compression (a
 * compressed collider is reported with a clear message). Pure and
 * synchronous.
 */

export interface GlbTriangles {
  positions: Float32Array
  indices: Uint32Array
}

interface GltfJson {
  scene?: number
  scenes?: { nodes?: number[] }[]
  nodes?: { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[]
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[]
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }[]
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
  extensionsUsed?: string[]
}

function compose(t: number[] | undefined, r: number[] | undefined, s: number[] | undefined): number[] {
  const [x, y, z, w] = r ?? [0, 0, 0, 1]
  const [sx, sy, sz] = s ?? [1, 1, 1]
  const [tx, ty, tz] = t ?? [0, 0, 0]
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, 2 * (x! * y! + w! * z!) * sx!, 2 * (x! * z! - w! * y!) * sx!, 0,
    2 * (x! * y! - w! * z!) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, 2 * (y! * z! + w! * x!) * sy!, 0,
    2 * (x! * z! + w! * y!) * sz!, 2 * (y! * z! - w! * x!) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ]
}

function mul(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0
    for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!
    out[c * 4 + r] = s
  }
  return out
}

export function readGlbTriangles(bytes: Uint8Array): GlbTriangles {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('The collider is not a binary glTF (.glb) file.')
  let o = 12
  let json: GltfJson | null = null
  let bin: Uint8Array | null = null
  while (o + 8 <= bytes.byteLength) {
    const len = dv.getUint32(o, true)
    const type = dv.getUint32(o + 4, true)
    const data = bytes.subarray(o + 8, o + 8 + len)
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data)) as GltfJson
    else if (type === 0x004e4942) bin = data
    o += 8 + len
  }
  if (!json) throw new Error('The collider .glb has no JSON chunk.')
  const compressed = (json.extensionsUsed ?? []).filter((e) => /draco|meshopt/i.test(e))
  if (compressed.length) throw new Error(`The collider .glb is compressed (${compressed.join(', ')}); save it uncompressed, or build the collision from the splat instead.`)
  const pos: number[] = []
  const idx: number[] = []
  const accessorData = (i: number): { data: Float32Array | Uint32Array | Uint16Array | Uint8Array; size: number; count: number } => {
    const a = json!.accessors?.[i]
    if (!a || a.bufferView === undefined || !bin) throw new Error('The collider .glb has an accessor without data.')
    const view = json!.bufferViews![a.bufferView]!
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] ?? 1
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const ctor = a.componentType === 5126 ? Float32Array : a.componentType === 5125 ? Uint32Array : a.componentType === 5123 ? Uint16Array : Uint8Array
    const stride = view.byteStride && view.byteStride !== size * ctor.BYTES_PER_ELEMENT ? view.byteStride : 0
    const slice = bin.slice(start, start + (stride ? stride * a.count : a.count * size * ctor.BYTES_PER_ELEMENT))
    if (!stride) return { data: new ctor(slice.buffer, 0, a.count * size), size, count: a.count }
    const out = new ctor(a.count * size)
    const sdv = new DataView(slice.buffer)
    for (let k = 0; k < a.count; k++) for (let c = 0; c < size; c++) {
      const at = k * stride + c * ctor.BYTES_PER_ELEMENT
      out[k * size + c] = ctor === Float32Array ? sdv.getFloat32(at, true) : ctor === Uint32Array ? sdv.getUint32(at, true) : ctor === Uint16Array ? sdv.getUint16(at, true) : sdv.getUint8(at)
    }
    return { data: out, size, count: a.count }
  }
  const visit = (n: number, parent: number[]) => {
    const node = json!.nodes?.[n]
    if (!node) return
    const local = node.matrix ? node.matrix : compose(node.translation, node.rotation, node.scale)
    const m = mul(parent, local)
    if (node.mesh !== undefined) {
      for (const prim of json!.meshes?.[node.mesh]?.primitives ?? []) {
        if (prim.mode !== undefined && prim.mode !== 4) continue
        const p = prim.attributes.POSITION
        if (p === undefined) continue
        const P = accessorData(p)
        const base = pos.length / 3
        for (let k = 0; k < P.count; k++) {
          const x = P.data[k * 3]!, y = P.data[k * 3 + 1]!, z = P.data[k * 3 + 2]!
          pos.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!)
        }
        if (prim.indices !== undefined) {
          const I = accessorData(prim.indices)
          for (let k = 0; k < I.count; k++) idx.push(I.data[k]! + base)
        } else for (let k = 0; k < P.count; k++) idx.push(base + k)
      }
    }
    for (const c of node.children ?? []) visit(c, m)
  }
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? json.nodes?.map((_, i) => i) ?? []
  for (const r of roots) visit(r, identity)
  if (!idx.length) throw new Error('The collider .glb has no triangles.')
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) }
}

/**
 * PLY splats: the format of the original 3D Gaussian splatting trainers
 * (INRIA 3DGS, gsplat, Nerfstudio, Brush, Postshot...).
 *
 * One `vertex` element with float properties x y z, f_dc_0..2 (base colour as
 * SH), f_rest_0..44 (optional higher-order colour, channel-major), opacity
 * (logit), scale_0..2 (log), rot_0..3 (w x y z, unnormalised); optional
 * nx ny nz are ignored. Binary little/big endian and ASCII are read; any
 * property type is accepted. A plain coloured point cloud (x y z red green
 * blue) is read too, as small round splats. The "compressed PLY" of
 * SuperSplat/PlayCanvas (chunk + packed vertex elements) is read.
 */
import { SH_C0, createCloud, shCoeffCount, shDegreeFor, type SplatCloud } from '../data'
import {
  SplatFileError,
  asView,
  checkCount,
  normalizeQuat,
  progressTicker,
  sigmoid,
  logit,
  type ReadSplatOptions,
  type SplatFileInfo,
  type WriteSplatOptions,
} from './common'

type PlyType = 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'float32' | 'float64'

const TYPE_ALIASES: Record<string, PlyType> = {
  char: 'int8',
  int8: 'int8',
  uchar: 'uint8',
  uint8: 'uint8',
  short: 'int16',
  int16: 'int16',
  ushort: 'uint16',
  uint16: 'uint16',
  int: 'int32',
  int32: 'int32',
  uint: 'uint32',
  uint32: 'uint32',
  float: 'float32',
  float32: 'float32',
  double: 'float64',
  float64: 'float64',
}

const TYPE_SIZE: Record<PlyType, number> = {
  int8: 1,
  uint8: 1,
  int16: 2,
  uint16: 2,
  int32: 4,
  uint32: 4,
  float32: 4,
  float64: 8,
}

interface PlyProperty {
  name: string
  type: PlyType
  /** Set for `property list <countType> <itemType> name`. */
  list?: { countType: PlyType }
  offset: number
}

interface PlyElement {
  name: string
  count: number
  properties: PlyProperty[]
  stride: number
  hasList: boolean
}

interface PlyHeader {
  format: 'ascii' | 'binary_little_endian' | 'binary_big_endian'
  elements: PlyElement[]
  comments: string[]
  dataOffset: number
}

const MAGIC = [0x70, 0x6c, 0x79] // "ply"

export function looksLikePly(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === MAGIC[0] && bytes[1] === MAGIC[1] && bytes[2] === MAGIC[2] && (bytes[3] === 0x0a || bytes[3] === 0x0d)
}

function parseHeader(bytes: Uint8Array, name: string): PlyHeader {
  if (!looksLikePly(bytes)) throw new SplatFileError(`"${name}" does not start with "ply": it is not a PLY file.`)
  // Find "end_header" followed by a newline within the first 64 KB.
  const limit = Math.min(bytes.length, 65536)
  let text = ''
  for (let i = 0; i < limit; i++) text += String.fromCharCode(bytes[i]!)
  const m = /end_header\r?\n/.exec(text)
  if (!m) throw new SplatFileError(`"${name}" has no "end_header" line: the PLY header is damaged or the file is cut short.`)
  const dataOffset = m.index + m[0].length
  const lines = text.slice(0, m.index).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  let format: PlyHeader['format'] | null = null
  const elements: PlyElement[] = []
  const comments: string[] = []
  for (const line of lines.slice(1)) {
    const parts = line.split(/\s+/)
    const kw = parts[0]
    if (kw === 'format') {
      const f = parts[1]
      if (f !== 'ascii' && f !== 'binary_little_endian' && f !== 'binary_big_endian') {
        throw new SplatFileError(`"${name}" uses PLY format "${f}", which is unknown.`)
      }
      format = f
    } else if (kw === 'comment' || kw === 'obj_info') {
      comments.push(parts.slice(1).join(' '))
    } else if (kw === 'element') {
      const count = Number(parts[2])
      checkCount(count, name)
      elements.push({ name: parts[1] ?? '', count, properties: [], stride: 0, hasList: false })
    } else if (kw === 'property') {
      const el = elements[elements.length - 1]
      if (!el) throw new SplatFileError(`"${name}" has a PLY property before any element: the header is damaged.`)
      if (parts[1] === 'list') {
        const countType = TYPE_ALIASES[parts[2] ?? '']
        const type = TYPE_ALIASES[parts[3] ?? '']
        if (!countType || !type) throw new SplatFileError(`"${name}" has a PLY list property of unknown type: "${line}".`)
        el.properties.push({ name: parts[4] ?? '', type, list: { countType }, offset: -1 })
        el.hasList = true
      } else {
        const type = TYPE_ALIASES[parts[1] ?? '']
        if (!type) throw new SplatFileError(`"${name}" has a PLY property of unknown type: "${line}".`)
        el.properties.push({ name: parts[2] ?? '', type, offset: el.stride })
        el.stride += TYPE_SIZE[type]
      }
    }
  }
  if (!format) throw new SplatFileError(`"${name}" has no "format" line in its PLY header.`)
  return { format, elements, comments, dataOffset }
}

function reader(view: DataView, type: PlyType, little: boolean): (offset: number) => number {
  switch (type) {
    case 'int8':
      return (o) => view.getInt8(o)
    case 'uint8':
      return (o) => view.getUint8(o)
    case 'int16':
      return (o) => view.getInt16(o, little)
    case 'uint16':
      return (o) => view.getUint16(o, little)
    case 'int32':
      return (o) => view.getInt32(o, little)
    case 'uint32':
      return (o) => view.getUint32(o, little)
    case 'float32':
      return (o) => view.getFloat32(o, little)
    case 'float64':
      return (o) => view.getFloat64(o, little)
  }
}

/** Reads one element's rows into column arrays (only the named properties). */
type Columns = Map<string, Float32Array>

function readElementColumns(
  bytes: Uint8Array,
  header: PlyHeader,
  el: PlyElement,
  start: number,
  wanted: Set<string> | null,
  name: string,
  onProgress?: (f: number) => void,
): { columns: Columns; end: number } {
  const columns: Columns = new Map()
  const props = el.properties.filter((p) => !p.list && (!wanted || wanted.has(p.name)))
  for (const p of props) columns.set(p.name, new Float32Array(el.count))
  if (header.format === 'ascii') throw new Error('ascii handled elsewhere')
  if (el.hasList) {
    throw new SplatFileError(`"${name}" has list properties in element "${el.name}": this PLY is a mesh, not a splat.`)
  }
  const need = start + el.count * el.stride
  if (need > bytes.byteLength) {
    throw new SplatFileError(
      `"${name}" is cut short: it says it holds ${el.count.toLocaleString('en-US')} ${el.name} rows (${need.toLocaleString('en-US')} bytes) but has ${bytes.byteLength.toLocaleString('en-US')} bytes. Download or export it again.`,
    )
  }
  const view = asView(bytes)
  const little = header.format === 'binary_little_endian'
  const tick = progressTicker(el.count, onProgress)
  // Fast path: every wanted property float32 little-endian with 4-byte aligned stride.
  const allFloat = little && props.every((p) => p.type === 'float32') && (bytes.byteOffset + start) % 4 === 0 && el.stride % 4 === 0
  if (allFloat) {
    const f32 = new Float32Array(bytes.buffer, bytes.byteOffset + start, (el.count * el.stride) / 4)
    const s4 = el.stride / 4
    const cols = props.map((p) => [p.offset / 4, columns.get(p.name)!] as const)
    for (let i = 0; i < el.count; i++) {
      const base = i * s4
      for (const [o, arr] of cols) arr[i] = f32[base + o]!
      tick(i)
    }
  } else {
    const cols = props.map((p) => [p.offset, reader(view, p.type, little), columns.get(p.name)!] as const)
    for (let i = 0; i < el.count; i++) {
      const base = start + i * el.stride
      for (const [o, rd, arr] of cols) arr[i] = rd(base + o)
      tick(i)
    }
  }
  return { columns, end: need }
}

function readAscii(bytes: Uint8Array, header: PlyHeader, name: string): Map<string, Columns> {
  let text = ''
  const chunk = 1 << 15
  for (let i = header.dataOffset; i < bytes.length; i += chunk) {
    text += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)))
  }
  const tokens = text.split(/\s+/).filter(Boolean)
  let t = 0
  const out = new Map<string, Columns>()
  for (const el of header.elements) {
    const cols: Columns = new Map()
    for (const p of el.properties) if (!p.list) cols.set(p.name, new Float32Array(el.count))
    for (let i = 0; i < el.count; i++) {
      for (const p of el.properties) {
        if (p.list) {
          const n = Number(tokens[t++])
          t += n
          continue
        }
        const tok = tokens[t++]
        if (tok === undefined) {
          throw new SplatFileError(`"${name}" is cut short: element "${el.name}" ends after ${i} of ${el.count} rows.`)
        }
        cols.get(p.name)![i] = Number(tok)
      }
    }
    out.set(el.name, cols)
  }
  return out
}

/** Property names a 3DGS vertex element uses (for the fast path). */
function splatPropertyNames(el: PlyElement): Set<string> {
  const s = new Set<string>()
  for (const p of el.properties) {
    if (/^(x|y|z|f_dc_\d|f_rest_\d+|opacity|scale_\d|rot_\d|red|green|blue|alpha|r|g|b)$/.test(p.name)) s.add(p.name)
  }
  return s
}

export function readPly(bytes: Uint8Array, name: string, options: ReadSplatOptions = {}): { cloud: SplatCloud; info: SplatFileInfo } {
  const header = parseHeader(bytes, name)
  // Brush writes "Vertical axis: y"; trainers from the COLMAP world (3DGS, gsplat, Nerfstudio, Postshot) are y down.
  const vertical = header.comments.map((c) => /vertical axis:\s*([xyz])/i.exec(c)?.[1]?.toLowerCase()).find(Boolean)
  const info: SplatFileInfo = { format: 'ply', upHint: vertical ? (`${vertical}?` as 'y?') : '-y', notes: header.comments.slice(0, 4) }
  const names = header.elements.map((e) => e.name)
  if (names.includes('chunk') && names.includes('vertex')) {
    return { cloud: readCompressedPly(bytes, header, name, options), info: { ...info, notes: [...(info.notes ?? []), 'compressed PLY'] } }
  }
  const vertex = header.elements.find((e) => e.name === 'vertex')
  if (!vertex) throw new SplatFileError(`"${name}" has no "vertex" element: it is not a splat or point cloud PLY.`)
  if (names.includes('face') && !vertex.properties.some((p) => p.name === 'scale_0')) {
    throw new SplatFileError(`"${name}" is a mesh (it has faces), not a splat. Add it as a model instead.`)
  }
  let columns: Columns
  if (header.format === 'ascii') {
    columns = readAscii(bytes, header, name).get('vertex')!
  } else {
    // Skip elements before vertex.
    let offset = header.dataOffset
    for (const el of header.elements) {
      if (el === vertex) break
      if (el.hasList) throw new SplatFileError(`"${name}" has a list element "${el.name}" before its vertices: it is not a splat PLY.`)
      offset += el.count * el.stride
    }
    columns = readElementColumns(bytes, header, vertex, offset, splatPropertyNames(vertex), name, options.onProgress).columns
  }
  const col = (n: string) => columns.get(n)
  const x = col('x'), y = col('y'), z = col('z')
  if (!x || !y || !z) throw new SplatFileError(`"${name}" has no x, y, z vertex positions.`)
  const count = vertex.count
  const isSplat = !!col('scale_0') && !!col('f_dc_0') && !!col('opacity')
  let restN = 0
  while (col(`f_rest_${restN}`)) restN++
  const perChannel = Math.floor(restN / 3)
  const degree = options.skipSH || !isSplat ? 0 : shDegreeFor(perChannel)
  const cloud = createCloud(count, degree)
  const { positions, scales, rotations, colors, opacities } = cloud
  for (let i = 0; i < count; i++) {
    positions[i * 3] = x[i]!
    positions[i * 3 + 1] = y[i]!
    positions[i * 3 + 2] = z[i]!
  }
  if (isSplat) {
    const s0 = col('scale_0')!, s1 = col('scale_1') ?? s0, s2 = col('scale_2') ?? s0
    const r0 = col('rot_0'), r1 = col('rot_1'), r2 = col('rot_2'), r3 = col('rot_3')
    const d0 = col('f_dc_0')!, d1 = col('f_dc_1') ?? d0, d2 = col('f_dc_2') ?? d0
    const op = col('opacity')!
    for (let i = 0; i < count; i++) {
      scales[i * 3] = Math.exp(s0[i]!)
      scales[i * 3 + 1] = Math.exp(s1[i]!)
      scales[i * 3 + 2] = Math.exp(s2[i]!)
      if (r0 && r1 && r2 && r3) {
        rotations[i * 4] = r1[i]!
        rotations[i * 4 + 1] = r2[i]!
        rotations[i * 4 + 2] = r3[i]!
        rotations[i * 4 + 3] = r0[i]!
        normalizeQuat(rotations, i)
      }
      colors[i * 3] = 0.5 + SH_C0 * d0[i]!
      colors[i * 3 + 1] = 0.5 + SH_C0 * d1[i]!
      colors[i * 3 + 2] = 0.5 + SH_C0 * d2[i]!
      opacities[i] = sigmoid(op[i]!)
    }
    if (cloud.sh) {
      const n = shCoeffCount(cloud.sh.degree)
      const rest = Array.from({ length: perChannel * 3 }, (_, k) => col(`f_rest_${k}`)!)
      const out = cloud.sh.coeffs
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < n; k++) {
          for (let c = 0; c < 3; c++) out[(i * n + k) * 3 + c] = rest[c * perChannel + k]![i]!
        }
      }
    }
  } else {
    // A plain point cloud: small round splats sized from the average spacing.
    const red = col('red') ?? col('r'), green = col('green') ?? col('g'), blue = col('blue') ?? col('b')
    const maxC = red && red.some((v) => v > 1.0001) ? 255 : 1
    let size = 0.01
    if (count > 1) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity
      for (let i = 0; i < count; i++) {
        x0 = Math.min(x0, x[i]!); x1 = Math.max(x1, x[i]!)
        y0 = Math.min(y0, y[i]!); y1 = Math.max(y1, y[i]!)
        z0 = Math.min(z0, z[i]!); z1 = Math.max(z1, z[i]!)
      }
      const area = Math.max((x1 - x0) * (z1 - z0), (x1 - x0) * (y1 - y0), (y1 - y0) * (z1 - z0), 1e-6)
      size = Math.max(1e-4, Math.sqrt(area / count) * 0.6)
    }
    for (let i = 0; i < count; i++) {
      scales.fill(size, i * 3, i * 3 + 3)
      colors[i * 3] = red ? red[i]! / maxC : 0.8
      colors[i * 3 + 1] = green ? green[i]! / maxC : 0.8
      colors[i * 3 + 2] = blue ? blue[i]! / maxC : 0.8
      opacities[i] = 1
    }
    info.notes = [...(info.notes ?? []), 'point cloud (no splat shape data): drawn as small round splats']
    info.upHint = 'unknown'
  }
  options.onProgress?.(1)
  return { cloud, info }
}

// ------------------------------------------------------------- compressed PLY

/**
 * SuperSplat / PlayCanvas "compressed.ply": elements `chunk` (min/max per 256
 * splats), `vertex` (packed_position, packed_rotation, packed_scale,
 * packed_color as uint32) and optional `sh` (uchar per coefficient).
 */
function readCompressedPly(bytes: Uint8Array, header: PlyHeader, name: string, options: ReadSplatOptions): SplatCloud {
  if (header.format !== 'binary_little_endian') throw new SplatFileError(`"${name}" is a compressed PLY that is not little-endian binary.`)
  let offset = header.dataOffset
  const data = new Map<string, { columns: Columns; el: PlyElement }>()
  for (const el of header.elements) {
    const { columns, end } = readElementColumnsRaw(bytes, el, offset, name)
    data.set(el.name, { columns, el })
    offset = end
  }
  const chunk = data.get('chunk')!.columns
  const vtx = data.get('vertex')!
  const count = vtx.el.count
  const shEl = data.get('sh')
  const shProps = shEl ? shEl.el.properties.length : 0
  const degree = options.skipSH ? 0 : shDegreeFor(Math.floor(shProps / 3))
  const cloud = createCloud(count, degree)
  const pp = vtx.columns.get('packed_position')!, pr = vtx.columns.get('packed_rotation')!
  const ps = vtx.columns.get('packed_scale')!, pc = vtx.columns.get('packed_color')!
  if (!pp || !pr || !ps || !pc) throw new SplatFileError(`"${name}" is a compressed PLY without packed vertex data.`)
  const c = (n: string) => chunk.get(n) ?? new Float32Array(0)
  const minX = c('min_x'), minY = c('min_y'), minZ = c('min_z'), maxX = c('max_x'), maxY = c('max_y'), maxZ = c('max_z')
  const minSX = c('min_scale_x'), minSY = c('min_scale_y'), minSZ = c('min_scale_z')
  const maxSX = c('max_scale_x'), maxSY = c('max_scale_y'), maxSZ = c('max_scale_z')
  const hasColorRange = chunk.has('min_r')
  const minR = c('min_r'), minG = c('min_g'), minB = c('min_b'), maxR = c('max_r'), maxG = c('max_g'), maxB = c('max_b')
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t
  const u = (v: number, bits: number, shift: number) => ((v >>> shift) & ((1 << bits) - 1)) / ((1 << bits) - 1)
  const tick = progressTicker(count, options.onProgress)
  for (let i = 0; i < count; i++) {
    const ci = i >> 8
    const P = pp[i]! >>> 0
    cloud.positions[i * 3] = lerp(minX[ci]!, maxX[ci]!, u(P, 11, 21))
    cloud.positions[i * 3 + 1] = lerp(minY[ci]!, maxY[ci]!, u(P, 10, 11))
    cloud.positions[i * 3 + 2] = lerp(minZ[ci]!, maxZ[ci]!, u(P, 11, 0))
    const S = ps[i]! >>> 0
    cloud.scales[i * 3] = Math.exp(lerp(minSX[ci]!, maxSX[ci]!, u(S, 11, 21)))
    cloud.scales[i * 3 + 1] = Math.exp(lerp(minSY[ci]!, maxSY[ci]!, u(S, 10, 11)))
    cloud.scales[i * 3 + 2] = Math.exp(lerp(minSZ[ci]!, maxSZ[ci]!, u(S, 11, 0)))
    const C = pc[i]! >>> 0
    let r = u(C, 8, 24), g = u(C, 8, 16), b = u(C, 8, 8)
    if (hasColorRange) {
      r = lerp(minR[ci]!, maxR[ci]!, r)
      g = lerp(minG[ci]!, maxG[ci]!, g)
      b = lerp(minB[ci]!, maxB[ci]!, b)
    }
    cloud.colors[i * 3] = r
    cloud.colors[i * 3 + 1] = g
    cloud.colors[i * 3 + 2] = b
    cloud.opacities[i] = u(C, 8, 0)
    // Rotation: 2 bits largest index, 3 x 10 bits of the others in [-1/sqrt2, 1/sqrt2].
    const R = pr[i]! >>> 0
    const largest = R >>> 30
    const norm = Math.SQRT1_2 * 2
    const comps = [u(R, 10, 20), u(R, 10, 10), u(R, 10, 0)].map((v) => (v - 0.5) * norm)
    const q = [0, 0, 0, 0]
    let k = 0, sum = 0
    for (let j = 0; j < 4; j++) {
      if (j === largest) continue
      q[j] = comps[k++]!
      sum += q[j]! * q[j]!
    }
    q[largest] = Math.sqrt(Math.max(0, 1 - sum))
    // Stored order w x y z.
    cloud.rotations[i * 4] = q[1]!
    cloud.rotations[i * 4 + 1] = q[2]!
    cloud.rotations[i * 4 + 2] = q[3]!
    cloud.rotations[i * 4 + 3] = q[0]!
    tick(i)
  }
  if (cloud.sh && shEl) {
    const n = shCoeffCount(cloud.sh.degree)
    const per = Math.floor(shProps / 3)
    const cols = shEl.el.properties.map((p) => shEl.columns.get(p.name)!)
    for (let i = 0; i < count; i++) {
      for (let kk = 0; kk < n; kk++) {
        for (let ch = 0; ch < 3; ch++) {
          const v = cols[ch * per + kk]![i]!
          cloud.sh.coeffs[(i * n + kk) * 3 + ch] = (v / 255 - 0.5) * 8
        }
      }
    }
  }
  return cloud
}

function readElementColumnsRaw(bytes: Uint8Array, el: PlyElement, start: number, name: string): { columns: Columns; end: number } {
  if (el.hasList) throw new SplatFileError(`"${name}" has list properties in "${el.name}": not a splat PLY.`)
  const end = start + el.count * el.stride
  if (end > bytes.byteLength) throw new SplatFileError(`"${name}" is cut short in element "${el.name}". Export it again.`)
  const view = asView(bytes)
  const columns: Columns = new Map()
  for (const p of el.properties) {
    const arr = new Float32Array(el.count)
    const rd = reader(view, p.type, true)
    // uint32 values above 2^24 lose precision in a Float32Array: keep packed fields exact via a Uint32 view copy.
    if (p.type === 'uint32') {
      const exact = new Float64Array(el.count)
      for (let i = 0; i < el.count; i++) exact[i] = view.getUint32(start + i * el.stride + p.offset, true)
      columns.set(p.name, exact as unknown as Float32Array)
      continue
    }
    for (let i = 0; i < el.count; i++) arr[i] = rd(start + i * el.stride + p.offset)
    columns.set(p.name, arr)
  }
  return { columns, end }
}

// ---------------------------------------------------------------------- write

/** Writes the standard 3DGS PLY (binary little-endian float32), readable by every splat tool. */
export function writePly(cloud: SplatCloud, options: WriteSplatOptions = {}): Uint8Array {
  const withSH = options.sh !== false && !!cloud.sh
  const n = withSH ? shCoeffCount(cloud.sh!.degree) : 0
  const props = [
    'x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2',
    ...Array.from({ length: n * 3 }, (_, k) => `f_rest_${k}`),
    'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3',
  ]
  const header =
    'ply\nformat binary_little_endian 1.0\ncomment made by Foliage\n' +
    `element vertex ${cloud.count}\n` +
    props.map((p) => `property float ${p}\n`).join('') +
    'end_header\n'
  const headBytes = new TextEncoder().encode(header)
  const stride = props.length
  const out = new Uint8Array(headBytes.byteLength + cloud.count * stride * 4)
  out.set(headBytes, 0)
  const body = new DataView(out.buffer, headBytes.byteLength)
  const { positions: p, scales: s, rotations: r, colors: c, opacities: a } = cloud
  for (let i = 0; i < cloud.count; i++) {
    let o = i * stride * 4
    const put = (v: number) => {
      body.setFloat32(o, v, true)
      o += 4
    }
    put(p[i * 3]!); put(p[i * 3 + 1]!); put(p[i * 3 + 2]!)
    put(0); put(0); put(0)
    put((c[i * 3]! - 0.5) / SH_C0); put((c[i * 3 + 1]! - 0.5) / SH_C0); put((c[i * 3 + 2]! - 0.5) / SH_C0)
    if (withSH) {
      const sh = cloud.sh!.coeffs
      for (let ch = 0; ch < 3; ch++) for (let k = 0; k < n; k++) put(sh[(i * n + k) * 3 + ch]!)
    }
    put(logit(a[i]!))
    put(Math.log(Math.max(1e-12, s[i * 3]!))); put(Math.log(Math.max(1e-12, s[i * 3 + 1]!))); put(Math.log(Math.max(1e-12, s[i * 3 + 2]!)))
    put(r[i * 4 + 3]!); put(r[i * 4]!); put(r[i * 4 + 1]!); put(r[i * 4 + 2]!)
  }
  return out
}

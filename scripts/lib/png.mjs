// Minimal PNG reading (8-bit gray, gray+alpha, RGB, RGBA, palette; no interlace) and RGBA writing,
// for the scripts that look at what a project made (scripts/sprite-strips.mjs). No dependencies.
import { deflateSync, inflateSync } from 'node:zlib'

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Decodes a PNG buffer to { width, height, data: Uint8Array RGBA }. */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG')
  let pos = 8
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0
  let palette = null, trns = null
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const kind = buf.toString('latin1', pos + 4, pos + 8)
    const body = buf.subarray(pos + 8, pos + 8 + len)
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12] }
    else if (kind === 'PLTE') palette = body
    else if (kind === 'tRNS') trns = body
    else if (kind === 'IDAT') idat.push(body)
    else if (kind === 'IEND') break
    pos += 12 + len
  }
  if (interlace || (depth !== 8 && !((type === 3 || type === 0) && depth < 8))) throw new Error(`unsupported PNG (depth ${depth}, interlace ${interlace})`)
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]
  const raw0 = inflateSync(Buffer.concat(idat))
  // Fewer than 8 bits per pixel (palette and gray): unfiltered below as whole bytes, then unpacked.
  const packed = depth < 8
  const rowBytes = packed ? Math.ceil((width * depth) / 8) : width * channels
  const raw = raw0
  const stride = rowBytes
  const pixels = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = pixels.subarray(y * stride, (y + 1) * stride)
    const prev = y ? pixels.subarray((y - 1) * stride, y * stride) : null
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[i - channels] : 0
      const b = prev ? prev[i] : 0
      const c = prev && i >= channels ? prev[i - channels] : 0
      let v = line[i]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      out[i] = v & 255
    }
  }
  let px = pixels
  if (packed) {
    px = new Uint8Array(width * height)
    const per = 8 / depth, mask = (1 << depth) - 1
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const byte = pixels[y * rowBytes + Math.floor(x / per)]
      const v = (byte >> ((per - 1 - (x % per)) * depth)) & mask
      px[y * width + x] = type === 0 ? Math.round((v * 255) / mask) : v
    }
  }
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const pixelsAt = px
    const s = i * channels
    let r, g, b, al = 255
    if (type === 0) { r = g = b = pixelsAt[s] }
    else if (type === 4) { r = g = b = pixelsAt[s]; al = pixelsAt[s + 1] }
    else if (type === 2) { r = pixelsAt[s]; g = pixelsAt[s + 1]; b = pixelsAt[s + 2] }
    else if (type === 6) { r = pixelsAt[s]; g = pixelsAt[s + 1]; b = pixelsAt[s + 2]; al = pixelsAt[s + 3] }
    else { const k = pixelsAt[s]; r = palette[k * 3]; g = palette[k * 3 + 1]; b = palette[k * 3 + 2]; al = trns && k < trns.length ? trns[k] : 255 }
    data.set([r, g, b, al], i * 4)
  }
  return { width, height, data }
}

/** Encodes RGBA pixels as a PNG buffer. */
export function encodePng({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1)
  const chunk = (kind, body) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length, 0)
    head.write(kind, 4, 'latin1')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
    return Buffer.concat([head, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

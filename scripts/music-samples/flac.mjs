/** Reads FLAC files (RFC 9639), as much of the format as recordings use. `{ channels: [Int32Array…], rate, bits }`. */
import { createHash } from 'node:crypto'

export function readFlac(bytes) {
  if (bytes.toString('latin1', 0, 4) !== 'fLaC') throw new Error('Not a FLAC file.')
  let at = 4
  let info = null
  for (let last = false; !last; ) {
    last = (bytes[at] & 0x80) !== 0
    const type = bytes[at] & 0x7f
    const size = bytes.readUIntBE(at + 1, 3)
    if (type === 0) {
      const b = bytes.subarray(at + 4, at + 4 + size)
      info = { rate: (b[10] << 12) | (b[11] << 4) | (b[12] >> 4), channels: ((b[12] >> 1) & 7) + 1, bits: (((b[12] & 1) << 4) | (b[13] >> 4)) + 1, total: (b[13] & 15) * 2 ** 32 + b.readUInt32BE(14), md5: b.subarray(18, 34).toString('hex') }
    }
    at += 4 + size
  }
  if (!info?.total) throw new Error('This FLAC file does not say how long it is.')

  let bit = at * 8
  const read = (n) => {
    let v = 0
    while (n > 0) {
      const free = 8 - (bit & 7)
      const take = Math.min(free, n)
      v = v * 2 ** take + ((bytes[bit >> 3] >> (free - take)) & ((1 << take) - 1))
      bit += take
      n -= take
    }
    return v
  }
  const signed = (n) => {
    const v = read(n)
    return v >= 2 ** (n - 1) ? v - 2 ** n : v
  }
  const unary = () => {
    let n = 0
    while (true) {
      const rest = bytes[bit >> 3] & (0xff >> (bit & 7))
      if (rest === undefined) throw new Error('The FLAC file ends too early.')
      if (rest) {
        const zeros = Math.clz32(rest) - 24 - (bit & 7)
        bit += zeros + 1
        return n + zeros
      }
      n += 8 - (bit & 7)
      bit = ((bit >> 3) + 1) << 3
      if (bit >> 3 >= bytes.length) throw new Error('The FLAC file ends too early.')
    }
  }
  const residual = (out, order, size) => {
    const wide = read(2) === 1
    const parts = 2 ** read(4)
    let i = order
    for (let p = 0; p < parts; p++) {
      const k = read(wide ? 5 : 4)
      const end = ((p + 1) * size) / parts
      if (k === (wide ? 31 : 15)) {
        const raw = read(5)
        for (; i < end; i++) out[i] = raw ? signed(raw) : 0
      } else for (; i < end; i++) {
        const v = unary() * 2 ** k + read(k)
        out[i] = v % 2 ? -(v + 1) / 2 : v / 2
      }
    }
  }
  const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]]
  const subframe = (size, bits) => {
    read(1)
    const type = read(6)
    const wasted = read(1) ? unary() + 1 : 0
    const depth = bits - wasted
    const out = new Float64Array(size)
    if (type === 0) out.fill(signed(depth))
    else if (type === 1) for (let i = 0; i < size; i++) out[i] = signed(depth)
    else {
      const linear = type >= 32
      const order = linear ? type - 31 : type - 8
      if (!linear && (type < 8 || order > 4)) throw new Error('Unknown FLAC block.')
      for (let i = 0; i < order; i++) out[i] = signed(depth)
      let weights = FIXED[order]
      let shift = 0
      if (linear) {
        const precision = read(4) + 1
        shift = signed(5)
        weights = Array.from({ length: order }, () => signed(precision))
      }
      residual(out, order, size)
      const scale = 2 ** shift
      for (let i = order; i < size; i++) {
        let sum = 0
        for (let k = 0; k < order; k++) sum += weights[k] * out[i - 1 - k]
        out[i] += linear ? Math.floor(sum / scale) : sum
      }
    }
    if (wasted) for (let i = 0; i < size; i++) out[i] *= 2 ** wasted
    return out
  }

  const channels = Array.from({ length: info.channels }, () => new Int32Array(info.total))
  let done = 0
  while (done < info.total) {
    if (read(14) !== 0x3ffe) throw new Error('The FLAC file is damaged.')
    read(2)
    const sizeCode = read(4)
    const rateCode = read(4)
    const layout = read(4)
    read(4)
    // The frame's number, as long as its first byte says.
    let more = Math.clz32(~(read(8) << 24))
    while (more-- > 1) read(8)
    const size = sizeCode === 1 ? 192 : sizeCode < 6 ? 576 << (sizeCode - 2) : sizeCode === 6 ? read(8) + 1 : sizeCode === 7 ? read(16) + 1 : 256 << (sizeCode - 8)
    if (rateCode === 12) read(8)
    else if (rateCode > 12) read(16)
    read(8)
    const parts = layout < 8 ? Array.from({ length: layout + 1 }, () => subframe(size, info.bits)) : [subframe(size, info.bits + (layout === 9 ? 1 : 0)), subframe(size, info.bits + (layout === 9 ? 0 : 1))]
    if (layout >= 8) {
      const [a, b] = parts
      for (let i = 0; i < size; i++) {
        if (layout === 8) b[i] = a[i] - b[i]
        else if (layout === 9) a[i] += b[i]
        else {
          const mid = a[i] * 2 + (Math.abs(b[i]) % 2)
          a[i] = (mid + b[i]) / 2
          b[i] = (mid - b[i]) / 2
        }
      }
    }
    parts.forEach((p, c) => channels[c].set(done + size > info.total ? p.subarray(0, info.total - done) : p, done))
    done += size
    bit = Math.ceil(bit / 8) * 8 + 16
  }

  // The file carries a checksum of its own sound.
  if (!/^0+$/.test(info.md5)) {
    const wide = Math.ceil(info.bits / 8)
    const raw = Buffer.alloc(info.total * info.channels * wide)
    for (let i = 0, p = 0; i < info.total; i++) for (const c of channels) p = raw.writeIntLE(c[i], p, wide)
    if (createHash('md5').update(raw).digest('hex') !== info.md5) throw new Error('The FLAC file was not read correctly.')
  }
  return { channels, rate: info.rate, bits: info.bits }
}

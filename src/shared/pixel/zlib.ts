/**
 * zlib (RFC 1950/1951) compression and decompression in plain TypeScript.
 *
 * Pixel documents and their exported PNGs are encoded with this everywhere
 * they are made: the editor, tests and the paint-script sandbox. It needs no
 * Node or DOM APIs, is synchronous and deterministic (the same input always
 * gives the same bytes, so exports can be compared byte for byte).
 *
 * The compressor uses LZ77 with hash chains and lazy matching, and dynamic
 * Huffman blocks with length-limited codes (package-merge). On pixel art it
 * lands within a few percent of zlib level 9.
 */

// --- shared tables ---------------------------------------------------------------------

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

/** Length symbol (257..285) for a match length 3..258. */
const LENGTH_SYMBOL = new Uint16Array(259)
for (let s = 0; s < 29; s++) {
  const end = s === 28 ? 258 : LENGTH_BASE[s + 1]! - 1
  for (let l = LENGTH_BASE[s]!; l <= end; l++) LENGTH_SYMBOL[l] = s
}
LENGTH_SYMBOL[258] = 28

function distSymbol(d: number): number {
  let lo = 0
  let hi = 29
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (DIST_BASE[mid]! <= d) lo = mid
    else hi = mid - 1
  }
  return lo
}

export function adler32(data: Uint8Array): number {
  let a = 1
  let b = 0
  const n = data.length
  let i = 0
  while (i < n) {
    const end = Math.min(n, i + 3800)
    for (; i < end; i++) {
      a += data[i]!
      b += a
    }
    a %= 65521
    b %= 65521
  }
  return ((b << 16) | a) >>> 0
}

// --- inflate -----------------------------------------------------------------------------

interface Huffman {
  counts: Uint16Array
  symbols: Uint16Array
}

function buildHuffman(lengths: ArrayLike<number>, n: number): Huffman {
  const counts = new Uint16Array(16)
  for (let i = 0; i < n; i++) counts[lengths[i]!]!++
  counts[0] = 0
  const offs = new Uint16Array(16)
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1]! + counts[i - 1]!
  const symbols = new Uint16Array(n)
  for (let i = 0; i < n; i++) if (lengths[i]) symbols[offs[lengths[i]!]!++] = i
  return { counts, symbols }
}

class BitReader {
  pos = 0
  bit = 0
  bits = 0
  constructor(readonly data: Uint8Array) {}
  need(n: number): number {
    while (this.bits < n) {
      if (this.pos >= this.data.length) throw new Error('Compressed data ended too early.')
      this.bit |= this.data[this.pos++]! << this.bits
      this.bits += 8
    }
    const v = this.bit & ((1 << n) - 1)
    this.bit >>>= n
    this.bits -= n
    return v
  }
  decode(h: Huffman): number {
    let code = 0
    let first = 0
    let index = 0
    for (let len = 1; len < 16; len++) {
      code |= this.need(1)
      const count = h.counts[len]!
      if (code - count < first) return h.symbols[index + (code - first)]!
      index += count
      first += count
      first <<= 1
      code <<= 1
    }
    throw new Error('Invalid compressed data (bad Huffman code).')
  }
  align(): void {
    this.bit = 0
    this.bits = 0
  }
}

let fixedLit: Huffman | null = null
let fixedDist: Huffman | null = null
function fixedTables(): [Huffman, Huffman] {
  if (!fixedLit || !fixedDist) {
    const l = new Uint8Array(288)
    for (let i = 0; i < 144; i++) l[i] = 8
    for (let i = 144; i < 256; i++) l[i] = 9
    for (let i = 256; i < 280; i++) l[i] = 7
    for (let i = 280; i < 288; i++) l[i] = 8
    fixedLit = buildHuffman(l, 288)
    fixedDist = buildHuffman(new Uint8Array(30).fill(5), 30)
  }
  return [fixedLit, fixedDist]
}

class ByteSink {
  buf: Uint8Array
  len = 0
  constructor(size = 1024, readonly limit = Infinity) {
    this.buf = new Uint8Array(Math.max(16, size))
  }
  ensure(n: number): void {
    if (this.len + n > this.limit) throw new Error('Decompressed data is larger than allowed.')
    if (this.len + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.len + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.len))
    this.buf = next
  }
  push(b: number): void {
    this.ensure(1)
    this.buf[this.len++] = b
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.len)
  }
}

/** Decompresses a raw DEFLATE stream. `maxSize` guards against decompression bombs. */
export function inflateRaw(data: Uint8Array, maxSize = 512 * 1024 * 1024, sizeHint = 0): Uint8Array {
  const r = new BitReader(data)
  const out = new ByteSink(sizeHint || data.length * 4, maxSize)
  let last = 0
  while (!last) {
    last = r.need(1)
    const type = r.need(2)
    if (type === 0) {
      r.align()
      if (r.pos + 4 > data.length) throw new Error('Compressed data ended too early.')
      const len = data[r.pos]! | (data[r.pos + 1]! << 8)
      const nlen = data[r.pos + 2]! | (data[r.pos + 3]! << 8)
      if ((len ^ 0xffff) !== nlen) throw new Error('Invalid compressed data (stored block length).')
      r.pos += 4
      if (r.pos + len > data.length) throw new Error('Compressed data ended too early.')
      out.ensure(len)
      out.buf.set(data.subarray(r.pos, r.pos + len), out.len)
      out.len += len
      r.pos += len
      continue
    }
    let lit: Huffman
    let dist: Huffman
    if (type === 1) [lit, dist] = fixedTables()
    else if (type === 2) {
      const hlit = r.need(5) + 257
      const hdist = r.need(5) + 1
      const hclen = r.need(4) + 4
      const cl = new Uint8Array(19)
      for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]!] = r.need(3)
      const clh = buildHuffman(cl, 19)
      const lengths = new Uint8Array(hlit + hdist)
      for (let i = 0; i < hlit + hdist;) {
        const sym = r.decode(clh)
        if (sym < 16) lengths[i++] = sym
        else {
          let rep = 0
          let val = 0
          if (sym === 16) {
            if (i === 0) throw new Error('Invalid compressed data (repeat without a length).')
            val = lengths[i - 1]!
            rep = 3 + r.need(2)
          } else if (sym === 17) rep = 3 + r.need(3)
          else rep = 11 + r.need(7)
          if (i + rep > hlit + hdist) throw new Error('Invalid compressed data (too many lengths).')
          while (rep--) lengths[i++] = val
        }
      }
      lit = buildHuffman(lengths.subarray(0, hlit), hlit)
      dist = buildHuffman(lengths.subarray(hlit), hdist)
    } else throw new Error('Invalid compressed data (block type 3).')
    for (;;) {
      const sym = r.decode(lit)
      if (sym < 256) out.push(sym)
      else if (sym === 256) break
      else {
        const ls = sym - 257
        if (ls >= 29) throw new Error('Invalid compressed data (length symbol).')
        const len = LENGTH_BASE[ls]! + r.need(LENGTH_EXTRA[ls]!)
        const ds = r.decode(dist)
        if (ds >= 30) throw new Error('Invalid compressed data (distance symbol).')
        const d = DIST_BASE[ds]! + r.need(DIST_EXTRA[ds]!)
        if (d > out.len) throw new Error('Invalid compressed data (distance too far back).')
        out.ensure(len)
        const buf = out.buf
        let p = out.len
        for (let k = 0; k < len; k++, p++) buf[p] = buf[p - d]!
        out.len = p
      }
    }
  }
  return out.result()
}

/** Decompresses a zlib stream (2-byte header, DEFLATE data, Adler-32). */
export function inflate(data: Uint8Array, maxSize?: number, sizeHint?: number): Uint8Array {
  if (data.length < 6) throw new Error('Compressed data is too short.')
  const cmf = data[0]!
  const flg = data[1]!
  if ((cmf & 15) !== 8 || ((cmf << 8) | flg) % 31 !== 0) throw new Error('Not zlib data.')
  if (flg & 32) throw new Error('zlib preset dictionaries are not supported.')
  const out = inflateRaw(data.subarray(2), maxSize, sizeHint)
  return out
}

// --- deflate -----------------------------------------------------------------------------

class BitWriter {
  buf: Uint8Array
  len = 0
  bit = 0
  bits = 0
  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(64, size))
  }
  private grow(): void {
    const next = new Uint8Array(this.buf.length * 2)
    next.set(this.buf)
    this.buf = next
  }
  /** Writes `n` bits of `v`, least significant first. */
  put(v: number, n: number): void {
    this.bit |= v << this.bits
    this.bits += n
    while (this.bits >= 8) {
      if (this.len >= this.buf.length) this.grow()
      this.buf[this.len++] = this.bit & 255
      this.bit >>>= 8
      this.bits -= 8
    }
  }
  /** Writes a Huffman code (stored bit-reversed). */
  code(code: number, n: number): void {
    this.put(code, n)
  }
  flush(): void {
    if (this.bits > 0) this.put(0, 8 - this.bits)
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.len)
  }
}

interface PMNode {
  w: number
  leaf: number
  a: PMNode | null
  b: PMNode | null
}

/** Code lengths of at most `limit` bits for the given frequencies (package-merge). */
export function limitedCodeLengths(freqs: ArrayLike<number>, limit: number): Uint8Array {
  const n = freqs.length
  const lengths = new Uint8Array(n)
  const leaves: PMNode[] = []
  for (let i = 0; i < n; i++) if (freqs[i]! > 0) leaves.push({ w: freqs[i]!, leaf: i, a: null, b: null })
  if (leaves.length === 0) return lengths
  if (leaves.length === 1) {
    lengths[leaves[0]!.leaf] = 1
    return lengths
  }
  leaves.sort((x, y) => x.w - y.w || x.leaf - y.leaf)
  let list: PMNode[] = leaves
  for (let level = 1; level < limit; level++) {
    const packages: PMNode[] = []
    for (let i = 0; i + 1 < list.length; i += 2) {
      packages.push({ w: list[i]!.w + list[i + 1]!.w, leaf: -1, a: list[i]!, b: list[i + 1]! })
    }
    const merged: PMNode[] = []
    let i = 0
    let j = 0
    while (i < leaves.length || j < packages.length) {
      if (j >= packages.length || (i < leaves.length && leaves[i]!.w <= packages[j]!.w)) merged.push(leaves[i++]!)
      else merged.push(packages[j++]!)
    }
    list = merged
  }
  const take = 2 * leaves.length - 2
  const stack: PMNode[] = []
  for (let i = 0; i < take; i++) {
    stack.push(list[i]!)
    while (stack.length) {
      const node = stack.pop()!
      if (node.leaf >= 0) lengths[node.leaf]!++
      else {
        stack.push(node.a!)
        stack.push(node.b!)
      }
    }
  }
  return lengths
}

/** Canonical codes (bit-reversed for writing) from code lengths. */
function canonicalCodes(lengths: Uint8Array): Uint16Array {
  const counts = new Uint16Array(16)
  for (const l of lengths) counts[l]!++
  counts[0] = 0
  const next = new Uint16Array(16)
  let code = 0
  for (let bits = 1; bits < 16; bits++) {
    code = (code + counts[bits - 1]!) << 1
    next[bits] = code
  }
  const codes = new Uint16Array(lengths.length)
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i]!
    if (!len) continue
    let c = next[len]!++
    let rev = 0
    for (let k = 0; k < len; k++) {
      rev = (rev << 1) | (c & 1)
      c >>= 1
    }
    codes[i] = rev
  }
  return codes
}

const WINDOW = 32768
const HASH_BITS = 15
const HASH_SIZE = 1 << HASH_BITS
const MAX_MATCH = 258
const MIN_MATCH = 3
const BLOCK_SYMBOLS = 1 << 16

export interface DeflateOptions {
  /** 1 (fast) .. 9 (smallest). Default 6. */
  level?: number
}

/** Compresses to a raw DEFLATE stream. */
export function deflateRaw(data: Uint8Array, options: DeflateOptions = {}): Uint8Array {
  const level = Math.max(1, Math.min(9, Math.round(options.level ?? 6)))
  const maxChain = [0, 4, 8, 16, 32, 64, 128, 256, 1024, 4096][level]!
  const niceLength = [0, 16, 32, 64, 128, 128, 128, 258, 258, 258][level]!
  const lazy = level >= 4
  const w = new BitWriter(data.length / 2 + 64)
  const n = data.length
  const head = new Int32Array(HASH_SIZE).fill(-1)
  const prev = new Int32Array(WINDOW)
  // Symbols of the current block: literal (0..255) or length/distance pairs.
  const syms = new Uint16Array(BLOCK_SYMBOLS)
  const dists = new Uint16Array(BLOCK_SYMBOLS)
  let count = 0

  const hashAt = (i: number) => ((data[i]! << 10) ^ (data[i + 1]! << 5) ^ data[i + 2]!) & (HASH_SIZE - 1)
  const insert = (i: number) => {
    if (i + 2 >= n) return
    const h = hashAt(i)
    prev[i & (WINDOW - 1)] = head[h]!
    head[h] = i
  }
  const findMatch = (i: number, best: number): [number, number] => {
    if (i + 2 >= n) return [0, 0]
    let chain = maxChain
    let cand = head[hashAt(i)]!
    let bestLen = best
    let bestDist = 0
    const limit = Math.min(MAX_MATCH, n - i)
    while (cand >= 0 && i - cand <= WINDOW && chain-- > 0) {
      if (data[cand + bestLen] === data[i + bestLen] && data[cand] === data[i]) {
        let len = 0
        while (len < limit && data[cand + len] === data[i + len]) len++
        if (len > bestLen) {
          bestLen = len
          bestDist = i - cand
          if (len >= niceLength || len >= limit) break
        }
      }
      const p = prev[cand & (WINDOW - 1)]!
      if (p >= cand) break
      cand = p
    }
    return bestLen >= MIN_MATCH && bestDist > 0 ? [bestLen, bestDist] : [0, 0]
  }

  const flushBlock = (final: boolean) => writeBlock(w, syms, dists, count, final)

  let i = 0
  while (i < n) {
    let [len, dist] = findMatch(i, MIN_MATCH - 1)
    if (len && lazy && len < niceLength && i + 1 < n) {
      insert(i)
      const [len2, dist2] = findMatch(i + 1, len)
      if (len2 > len) {
        syms[count] = data[i]!
        dists[count++] = 0
        i++
        len = len2
        dist = dist2
        if (count >= BLOCK_SYMBOLS - 2) {
          flushBlock(false)
          count = 0
        }
        // The better match starts here; index every position it covers.
        for (let k = 0; k < len; k++) insert(i + k)
        syms[count] = len
        dists[count++] = dist
        i += len
        if (count >= BLOCK_SYMBOLS - 2) {
          flushBlock(false)
          count = 0
        }
        continue
      }
      for (let k = 1; k < len; k++) insert(i + k)
      syms[count] = len
      dists[count++] = dist
      i += len
    } else if (len) {
      for (let k = 0; k < len; k++) insert(i + k)
      syms[count] = len
      dists[count++] = dist
      i += len
    } else {
      insert(i)
      syms[count] = data[i]!
      dists[count++] = 0
      i++
    }
    if (count >= BLOCK_SYMBOLS - 2) {
      flushBlock(false)
      count = 0
    }
  }
  flushBlock(true)
  w.flush()
  return w.bytes()
}

function writeBlock(w: BitWriter, syms: Uint16Array, dists: Uint16Array, count: number, final: boolean): void {
  const litFreq = new Uint32Array(286)
  const distFreq = new Uint32Array(30)
  for (let k = 0; k < count; k++) {
    if (dists[k] === 0) litFreq[syms[k]!]!++
    else {
      litFreq[257 + LENGTH_SYMBOL[syms[k]!]!]!++
      distFreq[distSymbol(dists[k]!)]!++
    }
  }
  litFreq[256] = 1
  const litLen = limitedCodeLengths(litFreq, 15)
  const distLen = limitedCodeLengths(distFreq, 15)
  // At least one distance code must exist (some decoders insist on two).
  let distUsed = 0
  for (const l of distLen) if (l) distUsed++
  if (distUsed === 0) {
    distLen[0] = 1
    distLen[1] = 1
  } else if (distUsed === 1) {
    const only = distLen.findIndex((l) => l > 0)
    distLen[only === 0 ? 1 : 0] = 1
    distLen[only] = 1
  }
  let hlit = 286
  while (hlit > 257 && litLen[hlit - 1] === 0) hlit--
  let hdist = 30
  while (hdist > 1 && distLen[hdist - 1] === 0) hdist--

  // Run-length encode the code lengths.
  const all = new Uint8Array(hlit + hdist)
  all.set(litLen.subarray(0, hlit))
  all.set(distLen.subarray(0, hdist), hlit)
  const rle: number[] = []
  const extra: number[] = []
  for (let k = 0; k < all.length;) {
    const v = all[k]!
    let run = 1
    while (k + run < all.length && all[k + run] === v) run++
    if (v === 0 && run >= 3) {
      const take = Math.min(run, 138)
      if (take >= 11) {
        rle.push(18)
        extra.push(take - 11)
      } else {
        rle.push(17)
        extra.push(take - 3)
      }
      k += take
    } else if (v !== 0 && run >= 4) {
      rle.push(v)
      extra.push(0)
      const take = Math.min(run - 1, 6)
      rle.push(16)
      extra.push(take - 3)
      k += take + 1
    } else {
      rle.push(v)
      extra.push(0)
      k++
    }
  }
  const clFreq = new Uint32Array(19)
  for (const s of rle) clFreq[s]!++
  const clLen = limitedCodeLengths(clFreq, 7)
  let hclen = 19
  while (hclen > 4 && clLen[CL_ORDER[hclen - 1]!] === 0) hclen--
  const clCodes = canonicalCodes(clLen)
  const litCodes = canonicalCodes(litLen)
  const distCodes = canonicalCodes(distLen)

  w.put(final ? 1 : 0, 1)
  w.put(2, 2)
  w.put(hlit - 257, 5)
  w.put(hdist - 1, 5)
  w.put(hclen - 4, 4)
  for (let k = 0; k < hclen; k++) w.put(clLen[CL_ORDER[k]!]!, 3)
  for (let k = 0; k < rle.length; k++) {
    const s = rle[k]!
    w.code(clCodes[s]!, clLen[s]!)
    if (s === 16) w.put(extra[k]!, 2)
    else if (s === 17) w.put(extra[k]!, 3)
    else if (s === 18) w.put(extra[k]!, 7)
  }
  for (let k = 0; k < count; k++) {
    const d = dists[k]!
    if (d === 0) {
      const s = syms[k]!
      w.code(litCodes[s]!, litLen[s]!)
    } else {
      const len = syms[k]!
      const ls = LENGTH_SYMBOL[len]!
      w.code(litCodes[257 + ls]!, litLen[257 + ls]!)
      if (LENGTH_EXTRA[ls]) w.put(len - LENGTH_BASE[ls]!, LENGTH_EXTRA[ls]!)
      const ds = distSymbol(d)
      w.code(distCodes[ds]!, distLen[ds]!)
      if (DIST_EXTRA[ds]) w.put(d - DIST_BASE[ds]!, DIST_EXTRA[ds]!)
    }
  }
  w.code(litCodes[256]!, litLen[256]!)
}

/** Compresses to a zlib stream. */
export function deflate(data: Uint8Array, options: DeflateOptions = {}): Uint8Array {
  const raw = deflateRaw(data, options)
  const out = new Uint8Array(raw.length + 6)
  out[0] = 0x78
  out[1] = 0xda
  out.set(raw, 2)
  const a = adler32(data)
  out[raw.length + 2] = a >>> 24
  out[raw.length + 3] = (a >>> 16) & 255
  out[raw.length + 4] = (a >>> 8) & 255
  out[raw.length + 5] = a & 255
  return out
}

/**
 * Opus packets in an Ogg file (RFC 3533, RFC 7845): browsers encode and decode Opus in a worker
 * (WebCodecs) but do not write or read the file around it.
 */

const CRC = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1
    table[i] = r >>> 0
  }
  return table
})()

function crc(bytes: Uint8Array): number {
  let c = 0
  for (let i = 0; i < bytes.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ bytes[i]!) & 255]!) >>> 0
  return c
}

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0))

/** The header a decoder needs when the encoder gives none. */
export function opusHead(channels: number, preSkip: number): Uint8Array {
  const head = new Uint8Array(19)
  head.set(ascii('OpusHead'))
  const view = new DataView(head.buffer)
  view.setUint8(8, 1)
  view.setUint8(9, channels)
  view.setUint16(10, preSkip, true)
  view.setUint32(12, 48000, true)
  return head
}

function opusTags(): Uint8Array {
  const vendor = ascii('Foliage')
  const tags = new Uint8Array(8 + 4 + vendor.length + 4)
  tags.set(ascii('OpusTags'))
  new DataView(tags.buffer).setUint32(8, vendor.length, true)
  tags.set(vendor, 12)
  return tags
}

function page(packets: readonly Uint8Array[], granule: number, serial: number, sequence: number, flags: number): Uint8Array {
  const lacing: number[] = []
  for (const packet of packets) {
    for (let left = packet.length; ; left -= 255) {
      lacing.push(Math.min(255, left))
      if (left < 255) break
    }
  }
  const size = packets.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(27 + lacing.length + size)
  const view = new DataView(out.buffer)
  out.set(ascii('OggS'))
  view.setUint8(5, flags)
  view.setUint32(6, granule >>> 0, true)
  view.setUint32(10, Math.floor(granule / 2 ** 32), true)
  view.setUint32(14, serial, true)
  view.setUint32(18, sequence, true)
  view.setUint8(26, lacing.length)
  out.set(lacing, 27)
  let at = 27 + lacing.length
  for (const packet of packets) {
    out.set(packet, at)
    at += packet.length
  }
  view.setUint32(22, crc(out), true)
  return out
}

export interface OpusPacket {
  data: Uint8Array
  /** Samples at 48 kHz it holds. */
  samples: number
}

/** `samples`: how long the sound is, without the encoder's own delay (`preSkip` in the head). */
export function oggOpus(packets: readonly OpusPacket[], head: Uint8Array, samples: number): Uint8Array {
  const preSkip = new DataView(head.buffer, head.byteOffset).getUint16(10, true)
  const serial = 0x464f4c49
  const pages = [page([head], 0, serial, 0, 2), page([opusTags()], 0, serial, 1, 0)]
  let group: Uint8Array[] = []
  let segments = 0
  let granule = 0
  packets.forEach((packet, i) => {
    group.push(packet.data)
    segments += Math.floor(packet.data.length / 255) + 1
    granule += packet.samples
    const last = i === packets.length - 1
    // About a second per page; a page holds at most 255 segments.
    const next = packets[i + 1]
    if (last || group.length >= 50 || segments + Math.floor((next?.data.length ?? 0) / 255) + 1 > 255) {
      pages.push(page(group, last ? Math.min(granule, samples + preSkip) : granule, serial, pages.length, last ? 4 : 0))
      group = []
      segments = 0
    }
  })
  const out = new Uint8Array(pages.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const p of pages) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export interface OpusFile {
  /** The `OpusHead` a decoder is configured with. */
  head: Uint8Array
  channels: number
  packets: Uint8Array[]
  /** Samples to drop at the start: the encoder's own delay. */
  preSkip: number
  /** How long the sound is, in samples at 48 kHz. */
  samples: number
}

/** The packets of an Ogg file with one Opus stream. */
export function readOggOpus(file: Uint8Array): OpusFile {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const packets: Uint8Array[] = []
  let open: Uint8Array[] = []
  let granule = 0
  for (let at = 0; at + 27 <= file.length; ) {
    if (view.getUint32(at, false) !== 0x4f676753) throw new Error('Not an Ogg file.')
    const segments = view.getUint8(at + 26)
    granule = view.getUint32(at + 6, true) + view.getUint32(at + 10, true) * 2 ** 32
    let body = at + 27 + segments
    for (let i = 0; i < segments; i++) {
      const size = file[at + 27 + i]!
      if (size) open.push(file.subarray(body, body + size))
      body += size
      if (size === 255) continue
      const whole = open.length === 1 ? open[0]! : new Uint8Array(open.reduce((sum, p) => sum + p.length, 0))
      if (open.length > 1) open.reduce((to, p) => (whole.set(p, to), to + p.length), 0)
      packets.push(whole)
      open = []
    }
    at = body
  }
  const [head, , ...sound] = packets
  if (!head || new TextDecoder().decode(head.subarray(0, 8)) !== 'OpusHead') throw new Error('Not an Opus file.')
  const preSkip = new DataView(head.buffer, head.byteOffset).getUint16(10, true)
  return { head, channels: head[9]!, packets: sound, preSkip, samples: Math.max(0, granule - preSkip) }
}

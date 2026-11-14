import { describe, expect, it } from 'vitest'
import { encodePng, encodeZip } from '../fake/encode'
import { imageKind, imageSize } from './image'
import { readZip, safeEntryPath } from './zip'

const LIMITS = { maxEntries: 10, maxEntryBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 }

describe('ZIP reader (archive safety)', () => {
  it('reads stored and deflated entries', () => {
    const png = encodePng(4, 3, () => [255, 0, 0, 255])
    const zip = encodeZip([{ path: 'a/rotations/south.png', data: png }, { path: 'meta.json', data: Buffer.from('{"a":1}'), deflate: true }])
    const entries = readZip(zip, LIMITS)
    expect(entries.map((e) => e.path)).toEqual(['a/rotations/south.png', 'meta.json'])
    expect(imageKind(entries[0]!.data)).toBe('png')
    expect(imageSize(entries[0]!.data)).toEqual({ width: 4, height: 3 })
    expect(entries[1]!.data.toString()).toBe('{"a":1}')
  })

  it('refuses unsafe entry names', () => {
    for (const bad of ['../evil.png', '/abs.png', 'C:/x.png', 'a\\..\\b.png', 'a/../../b.png', './x.png', 'a//b.png', 'con<1>.png', 'x\u0000.png']) {
      expect(safeEntryPath(bad), bad).toBeNull()
      expect(() => readZip(encodeZip([{ path: bad, data: Buffer.from('x') }]), LIMITS), bad).toThrow()
    }
    expect(safeEntryPath('state/animations/walk/south/frame_000.png')).toBe('state/animations/walk/south/frame_000.png')
  })

  it('stops zip bombs and oversized archives', () => {
    const big = Buffer.alloc(4 * 1024 * 1024)
    // Declares 100 bytes but inflates to 4 MB: stopped at the declared size.
    expect(() => readZip(encodeZip([{ path: 'bomb.png', data: big, deflate: true, declaredSize: 100 }]), LIMITS)).toThrow(/larger than it claims|wrong size/)
    expect(() => readZip(encodeZip([{ path: 'big.png', data: Buffer.alloc(LIMITS.maxEntryBytes + 1) }]), LIMITS)).toThrow(/too large/)
    const many = Array.from({ length: 11 }, (_, i) => ({ path: `f${i}.png`, data: Buffer.from('x') }))
    expect(() => readZip(encodeZip(many), LIMITS)).toThrow(/at most 10/)
    expect(() => readZip(Buffer.from('PK\u0003\u0004 not really'), LIMITS)).toThrow()
  })

  it('refuses password-protected archives and detects tampering', () => {
    const zip = encodeZip([{ path: 'a.png', data: Buffer.from('hello') }])
    const flagged = Buffer.from(zip)
    flagged.writeUInt16LE(1 | 0x800, flagged.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 8)
    expect(() => readZip(flagged, LIMITS)).toThrow(/password/)
    const tampered = Buffer.from(zip)
    tampered[30 + 'a.png'.length] = 0x4a // first byte of the data
    expect(() => readZip(tampered, LIMITS)).toThrow(/checksum/)
  })
})

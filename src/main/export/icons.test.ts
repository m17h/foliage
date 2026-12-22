import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import * as ResEdit from 'resedit'
import { brandWindowsExe, readWindowsExeInfo, REMOVED_VERSION_STRINGS } from './exe-resources'
import { buildIcns, buildIco, defaultIconPngs, defaultIconRgba, encodePng, ICNS_SIZES, ICO_SIZES, pngSize, readIcnsTypes, readIcoSizes } from './icons'

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The pixels back out of a PNG made by encodePng (no filters, one IDAT). */
function decodeOwnPng(png: Uint8Array): Uint8Array {
  const buf = Buffer.from(png)
  const { width, height } = pngSize(png)!
  const idatLength = buf.readUInt32BE(33)
  expect(buf.toString('latin1', 37, 41)).toBe('IDAT')
  const rows = inflateSync(buf.subarray(41, 41 + idatLength))
  const out = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    expect(rows[y * (width * 4 + 1)]).toBe(0)
    out.set(rows.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)), y * width * 4)
  }
  return out
}

describe('icon images', () => {
  it('encodes RGBA pixels as a PNG that decodes to the same pixels', () => {
    const pixels = new Uint8Array(3 * 2 * 4).map((_, i) => (i * 37) % 256)
    const png = encodePng(pixels, 3, 2)
    expect(pngSize(png)).toEqual({ width: 3, height: 2 })
    expect(Array.from(decodeOwnPng(png))).toEqual(Array.from(pixels))
    expect(() => encodePng(pixels, 4, 4)).toThrow(/does not match/)
    expect(pngSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it('draws a neutral default icon: transparent corners, an opaque tile, a light mark in the middle', () => {
    for (const size of [16, 48, 256]) {
      const px = defaultIconRgba(size)
      const at = (x: number, y: number) => Array.from(px.subarray((y * size + x) * 4, (y * size + x) * 4 + 4))
      expect(at(0, 0)[3]).toBe(0)
      expect(at(size - 1, size - 1)[3]).toBe(0)
      const edge = at(Math.round(size * 0.12), Math.round(size / 2))
      expect(edge[3]).toBe(255)
      const mid = at(Math.round(size * 0.5), Math.round(size / 2))
      expect(mid[3]).toBe(255)
      // The mark is much lighter than the tile around it.
      expect(mid[0]! + mid[1]! + mid[2]!).toBeGreaterThan(edge[0]! + edge[1]! + edge[2]! + 200)
    }
  })
})

describe('Windows .ico and macOS .icns', () => {
  it('builds a multi-size .ico (16, 32, 48, 256) that Windows tools read back', () => {
    const images = defaultIconPngs(ICO_SIZES)
    const ico = buildIco([...images].reverse())
    expect(readIcoSizes(ico)).toEqual([16, 32, 48, 256])
    const parsed = ResEdit.Data.IconFile.from(ico)
    expect(parsed.icons.map((icon) => icon.width || 256)).toEqual([16, 32, 48, 256])
    expect(parsed.icons.map((icon) => icon.bitCount)).toEqual([32, 32, 32, 32])
    const raw = parsed.icons[3]!.data as unknown as { bin: ArrayBuffer }
    expect(Buffer.from(raw.bin).equals(Buffer.from(images.find((i) => i.size === 256)!.png))).toBe(true)
  })

  it('refuses images that are not square PNGs of their size', () => {
    expect(() => buildIco([])).toThrow()
    expect(() => buildIco([{ size: 32, png: encodePng(new Uint8Array(16 * 16 * 4), 16, 16) }])).toThrow(/32×32/)
    expect(() => buildIco([{ size: 512, png: encodePng(new Uint8Array(512 * 512 * 4), 512, 512) }])).toThrow()
    expect(() => buildIcns([{ size: 48, png: encodePng(new Uint8Array(48 * 48 * 4), 48, 48) }])).toThrow(/48×48/)
  })

  it('builds a .icns with one PNG entry per size', () => {
    const icns = buildIcns(defaultIconPngs(ICNS_SIZES))
    expect(readIcnsTypes(icns)).toEqual(['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09'])
    expect(Buffer.from(icns).readUInt32BE(4)).toBe(icns.length)
  })
})

const esbuildExe = resolve(import.meta.dirname, '../../../node_modules/@esbuild/win32-x64/esbuild.exe')

describe.skipIf(!existsSync(esbuildExe))('Windows program identity', () => {
  it('sets the icon and the version strings of a Windows program, and reads them back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'foliage-exe-'))
    temps.push(dir)
    const exe = join(dir, 'Capsule rings.exe')
    copyFileSync(esbuildExe, exe)
    const ico = buildIco(defaultIconPngs(ICO_SIZES))
    await brandWindowsExe(exe, { name: 'Capsule rings', ico })
    const info = await readWindowsExeInfo(exe)
    expect(info.strings).toMatchObject({ ProductName: 'Capsule rings', FileDescription: 'Capsule rings', OriginalFilename: 'Capsule rings.exe', ProductVersion: '1.0.0' })
    for (const key of REMOVED_VERSION_STRINGS) expect(info.strings[key]).toBeUndefined()
    expect(info.iconSizes).toEqual([16, 32, 48, 256])
    expect(pngSize(info.largestIcon!)).toEqual({ width: 256, height: 256 })
    // Branding again (an export into the same folder) replaces, not adds.
    await brandWindowsExe(exe, { name: 'Capsule rings 2', ico })
    const again = await readWindowsExeInfo(exe)
    expect(again.strings.ProductName).toBe('Capsule rings 2')
    expect(again.iconSizes).toEqual([16, 32, 48, 256])
  })
})

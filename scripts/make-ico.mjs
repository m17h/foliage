#!/usr/bin/env node
/**
 * Builds a Windows .ico from PNG files, with no dependencies: every entry is
 * stored as PNG data, which Windows Vista and later read at any size.
 *
 *   node scripts/make-ico.mjs out.ico icon-16.png icon-32.png icon-256.png ...
 *
 * Also importable: buildIco([{ size, data }]) returns the file as a Buffer.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Reads width and height from a PNG's IHDR chunk. */
export function pngSize(data) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (data.length < 24 || signature.some((b, i) => data[i] !== b)) throw new Error('Not a PNG file')
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
}

/** @param {{ data: Buffer }[]} images square PNGs, at most 256 px */
export function buildIco(images) {
  const entries = images
    .map(({ data }) => ({ data, ...pngSize(data) }))
    .sort((a, b) => a.width - b.width)
  for (const e of entries) {
    if (e.width !== e.height || e.width > 256) throw new Error(`ICO entries must be square and at most 256 px (got ${e.width}x${e.height})`)
  }
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(entries.length, 4)
  const directory = Buffer.alloc(16 * entries.length)
  let offset = header.length + directory.length
  entries.forEach((e, i) => {
    const at = i * 16
    directory[at] = e.width === 256 ? 0 : e.width // 0 means 256
    directory[at + 1] = e.height === 256 ? 0 : e.height
    directory[at + 2] = 0 // palette size
    directory[at + 3] = 0 // reserved
    directory.writeUInt16LE(1, at + 4) // color planes
    directory.writeUInt16LE(32, at + 6) // bits per pixel
    directory.writeUInt32LE(e.data.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += e.data.length
  })
  return Buffer.concat([header, directory, ...entries.map((e) => e.data)])
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [out, ...inputs] = process.argv.slice(2)
  if (!out || inputs.length === 0) {
    console.error('Usage: node scripts/make-ico.mjs out.ico a.png b.png ...')
    process.exit(1)
  }
  writeFileSync(out, buildIco(inputs.map((path) => ({ data: readFileSync(path) }))))
  console.log(`Wrote ${out} (${inputs.length} sizes)`)
}

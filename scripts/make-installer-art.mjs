#!/usr/bin/env node
/**
 * Draws the Windows installer's side picture (shown on the installer's and
 * uninstaller's first and last pages) from the Foliage tree:
 *
 *   resources/installer/sidebar.bmp   164 x 314, 24-bit BMP (what NSIS needs)
 *
 *   node scripts/make-installer-art.mjs
 *
 * The tree comes from resources/logo/foliage-mark-still.svg (made by
 * scripts/make-foliage-logo.mjs), drawn at a whole-number scale so its pixels
 * stay square, on the app's window color. Deterministic: running it again
 * gives the same file.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const WIDTH = 164
const HEIGHT = 314
/** The app's window color (WINDOW_BACKGROUND in src/main/index.ts). */
const BACKGROUND = '#0c0d10'
const SCALE = 4

const hex = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))

/**
 * Reads the logo SVGs' pixel rectangles: `<path fill d="Mx yhWvHh-Wz...">`
 * inside `<g>` groups that may carry `translate(x y)`. Returns { width, height, rects }.
 */
export function readPixelSvg(svg) {
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)
  if (!view) throw new Error('The logo SVG has no viewBox')
  const rects = []
  const offsets = [[0, 0]]
  for (const tag of svg.matchAll(/<(\/?)(g|path)\b([^>]*?)(\/?)>/g)) {
    const [, closing, name, attrs, selfClosing] = tag
    if (name === 'g') {
      if (closing) offsets.pop()
      else {
        const move = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(attrs)
        const [ox, oy] = offsets.at(-1)
        offsets.push(move ? [ox + Number(move[1]), oy + Number(move[2])] : [ox, oy])
        if (selfClosing) offsets.pop()
      }
      continue
    }
    if (closing) continue
    const fill = /fill="(#[0-9a-f]{6})"/i.exec(attrs)?.[1]
    const d = /\bd="([^"]*)"/.exec(attrs)?.[1]
    if (!fill || !d) continue
    const [ox, oy] = offsets.at(-1)
    for (const m of d.matchAll(/M(-?\d+) (-?\d+)h(\d+)v(\d+)h-\d+z/g)) {
      rects.push({ x: ox + Number(m[1]), y: oy + Number(m[2]), w: Number(m[3]), h: Number(m[4]), rgb: hex(fill) })
    }
  }
  return { width: Number(view[1]), height: Number(view[2]), rects }
}

/** 24-bit bottom-up BMP from a top-down RGB buffer. */
export function encodeBmp(width, height, rgb) {
  const stride = Math.ceil((width * 3) / 4) * 4
  const size = 54 + stride * height
  const out = Buffer.alloc(size)
  out.write('BM', 0, 'ascii')
  out.writeUInt32LE(size, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18)
  out.writeInt32LE(height, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(stride * height, 34)
  out.writeInt32LE(2835, 38)
  out.writeInt32LE(2835, 42)
  for (let y = 0; y < height; y++) {
    const row = 54 + (height - 1 - y) * stride
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      out[row + x * 3] = rgb[i + 2]
      out[row + x * 3 + 1] = rgb[i + 1]
      out[row + x * 3 + 2] = rgb[i]
    }
  }
  return out
}

function sidebar() {
  const mark = readPixelSvg(readFileSync(join(root, 'resources', 'logo', 'foliage-mark-still.svg'), 'utf8'))
  const rgb = Buffer.alloc(WIDTH * HEIGHT * 3)
  const bg = hex(BACKGROUND)
  for (let i = 0; i < WIDTH * HEIGHT; i++) rgb.set(bg, i * 3)
  const left = Math.floor((WIDTH - mark.width * SCALE) / 2)
  const top = 56
  for (const r of mark.rects) {
    for (let y = r.y * SCALE; y < (r.y + r.h) * SCALE; y++) {
      for (let x = r.x * SCALE; x < (r.x + r.w) * SCALE; x++) {
        const px = left + x
        const py = top + y
        if (px >= 0 && px < WIDTH && py >= 0 && py < HEIGHT) rgb.set(r.rgb, (py * WIDTH + px) * 3)
      }
    }
  }
  return encodeBmp(WIDTH, HEIGHT, rgb)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = join(root, 'resources', 'installer')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'sidebar.bmp'), sidebar())
  console.log('Wrote resources/installer/sidebar.bmp')
}

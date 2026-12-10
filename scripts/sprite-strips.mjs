#!/usr/bin/env node
/**
 * Contact sheets of every animated sprite a project has, to judge its animation by eye: one picture
 * per sprite (`<out>/<sprite path with dashes>.png`), one row per animation, each distinct drawing in
 * order, enlarged with hard pixels on a dark backdrop, plus `<out>/index.md` listing the rows (name,
 * drawings, fps, loop, frame size). Read only on the project.
 *
 *   node scripts/sprite-strips.mjs <project folder> <out folder> [--scale 3] [--max 12]
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { decodePng, encodePng } from './lib/png.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback }
const [project, out] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
if (!project || !out) { console.error('usage: node scripts/sprite-strips.mjs <project> <out> [--scale 3] [--max 12]'); process.exit(1) }
const scale = Math.max(1, Number(option('scale', '3')) || 3)
const maxPerRow = Math.max(2, Number(option('max', '12')) || 12)
const SKIP = new Set(['node_modules', '.git', '.foliage'])

function walk(dir, found = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, found)
    else if (name.endsWith('.sprite.json')) found.push(full)
  }
  return found
}

/** Frame rectangles of a sprite file: a grid (frameWidth/Height, margin, spacing) or a list. */
function frameRects(sprite, image) {
  const f = sprite.frames
  if (!f) return [{ x: 0, y: 0, w: image.width, h: image.height }]
  if (f.type === 'grid') {
    const m = f.margin ?? 0, s = f.spacing ?? 0
    const cols = Math.max(1, Math.floor((image.width - 2 * m + s) / (f.frameWidth + s)))
    const rows = Math.max(1, Math.floor((image.height - 2 * m + s) / (f.frameHeight + s)))
    const rects = []
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) rects.push({ x: m + c * (f.frameWidth + s), y: m + r * (f.frameHeight + s), w: f.frameWidth, h: f.frameHeight })
    return rects
  }
  if (Array.isArray(f.list ?? f.rects)) return (f.list ?? f.rects).map((r) => ({ x: r.x ?? r[0], y: r.y ?? r[1], w: r.w ?? r.width ?? r[2], h: r.h ?? r.height ?? r[3] }))
  return [{ x: 0, y: 0, w: image.width, h: image.height }]
}

/** The rows to draw: each animation's distinct drawings (direction variants as their own rows). */
function rowsOf(sprite, count) {
  const rows = []
  const add = (name, anim) => {
    const frames = (anim.frames ?? []).filter((f, i, a) => typeof f === 'number' && f !== a[i - 1])
    if (frames.length) rows.push({ name, frames, fps: anim.fps, loop: anim.loop, ticks: anim.frames.length })
  }
  for (const [name, anim] of Object.entries(sprite.animations ?? {})) {
    if (Array.isArray(anim.frames)) add(name, anim)
    for (const [dir, d] of Object.entries(anim.directions ?? {})) if (d && Array.isArray(d.frames)) add(`${name} ${dir}`, { ...anim, ...d })
  }
  if (!rows.length && count > 1) rows.push({ name: '(all frames)', frames: Array.from({ length: count }, (_, i) => i), fps: null, loop: null, ticks: count })
  return rows
}

const sprites = walk(project)
mkdirSync(out, { recursive: true })
const index = [`# Sprite strips: ${project}`, '']
for (const file of sprites) {
  let sprite
  try { sprite = JSON.parse(readFileSync(file, 'utf8')) } catch { continue }
  const imagePath = join(dirname(file), sprite.image ?? '')
  if (!sprite.image || !existsSync(imagePath)) continue
  let image
  try { image = decodePng(readFileSync(imagePath)) } catch (err) { index.push(`- ${relative(project, file)}: ${err.message}`); continue }
  const rects = frameRects(sprite, image)
  const rows = rowsOf(sprite, rects.length)
  if (!rows.length) continue
  // Trimmed to what any drawn frame covers (baked frames carry wide margins for swings and capes).
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1
  for (const f of new Set(rows.flatMap((r) => r.frames))) {
    const r = rects[f]
    if (!r) continue
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (image.data[((r.y + y) * image.width + r.x + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  }
  if (x1 < 0) continue
  for (const [i, r] of rects.entries()) rects[i] = { x: r.x + x0, y: r.y + y0, w: Math.min(r.w - x0, x1 - x0 + 1), h: Math.min(r.h - y0, y1 - y0 + 1) }
  const fw = Math.max(...rects.map((r) => r.w)), fh = Math.max(...rects.map((r) => r.h))
  const pad = 2
  const lines = rows.flatMap((row) => { const parts = []; for (let i = 0; i < row.frames.length; i += maxPerRow) parts.push(row.frames.slice(i, i + maxPerRow)); return parts })
  const cols = Math.max(...lines.map((l) => l.length))
  const W = (cols * (fw + pad) + pad) * scale, H = (lines.length * (fh + pad) + pad) * scale
  if (W * H > 40e6) { index.push(`- ${relative(project, file)}: too large to draw (${W}x${H})`); continue }
  const data = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) data.set([34, 36, 44, 255], i * 4)
  lines.forEach((line, li) => line.forEach((frame, ci) => {
    const r = rects[frame]
    if (!r) return
    const ox = (pad + ci * (fw + pad)) * scale, oy = (pad + li * (fh + pad)) * scale
    // A lighter cell so the frame's extent shows.
    for (let y = 0; y < fh * scale; y++) for (let x = 0; x < fw * scale; x++) data.set([48, 51, 62, 255], ((oy + y) * W + ox + x) * 4)
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      const s = ((r.y + y) * image.width + r.x + x) * 4
      const a = image.data[s + 3] / 255
      if (!a) continue
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const t = ((oy + y * scale + dy) * W + ox + x * scale + dx) * 4
        for (let k = 0; k < 3; k++) data[t + k] = Math.round(image.data[s + k] * a + data[t + k] * (1 - a))
      }
    }
  }))
  const name = relative(project, file).replace(/\.sprite\.json$/, '').replace(/[\\/]/g, '-')
  writeFileSync(join(out, `${name}.png`), encodePng({ width: W, height: H, data }))
  index.push(`## ${relative(project, file)} (${name}.png)`, `frame ${fw}x${fh}, ${sprite.pixelsPerUnit ?? '?'} px/unit`, ...rows.map((r) => `- ${r.name}: ${r.frames.length} drawings, ${r.ticks} ticks${r.fps ? ` at ${r.fps} fps` : ''}${r.loop === false ? ', once' : r.loop ? ', loops' : ''}`), '')
}
writeFileSync(join(out, 'index.md'), index.join('\n'))
console.log(`${sprites.length} sprite file(s); strips in ${out}`)

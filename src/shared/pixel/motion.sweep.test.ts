/// <reference types="node" />
/**
 * Opt-in sweep of the motion checks (A10-A14) over every animation we have,
 * to keep false positives down: kit sprites (every item with animations, both
 * looks, every view), the demos' sprite sheets, `motionPreset` and
 * `animateParts` output, and saved pixel documents in `.shots/`.
 *
 *   MOTION_SWEEP=1 npx vitest run src/shared/pixel/motion.sweep.test.ts --maxWorkers=1
 *
 * Writes the counts per source and every finding to `.shots/motion-sweep.txt`.
 * With MOTION_SWEEP_PROTOTYPE=<pixel-art-gen folder> it also reads the
 * prototype's wizard casts (the rejected one should be flagged, the redone
 * one should pass).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KIT2D_ITEMS, itemViews } from '../kit2d/catalog'
import { KIT_LOOK_IDS } from '../kit2d/looks'
import { buildKitSheet } from '../kit2d/item'
import { parseSpriteSheet, sheetFrames } from '../sprite'
import { animateParts, motionPreset } from './animate'
import { parseHex, type Rgba } from './color'
import { createPixelDoc, parsePixelDoc, type PixelDoc } from './format'
import { analyzeMotion, type MotionClip } from './motion'
import { applyPixelOps } from './ops'
import { buildPaletteModel } from './palette-model'
import { builtinPalette } from './palettes'
import { decodePng, encodePng, type RgbaImage } from './png'
import { renderPreview } from './render'
import { extractPalette, snapToPalette } from './quantize'

const RUN = process.env.MOTION_SWEEP === '1'
const root = resolve(__dirname, '../../..')

interface Tally { clips: number; findings: Map<string, number>; lines: string[] }
const tallies = new Map<string, Tally>()
/** Onion pictures of flagged clips (first few per source), to judge them by eye. */
const PICTURES = process.env.MOTION_SWEEP_PICTURES === '1'
const pictured = new Map<string, number>()
function picture(source: string, label: string, doc: PixelDoc, clip: MotionClip): void {
  if (!PICTURES || !clip.findings.length || (pictured.get(source) ?? 0) >= 12) return
  pictured.set(source, (pictured.get(source) ?? 0) + 1)
  const dir = join(root, '.shots/motion-sweep')
  mkdirSync(dir, { recursive: true })
  const img = renderPreview(doc, { mode: 'onion', frames: clip.frames.slice(0, 12), maxSize: 1400 })
  writeFileSync(join(dir, `${label.replace(/[^a-z0-9]+/gi, '_')}.png`), encodePng(img))
}
function record(source: string, label: string, clip: MotionClip, doc?: PixelDoc): void {
  if (doc) picture(source, label, doc, clip)
  const t: Tally = tallies.get(source) ?? { clips: 0, findings: new Map(), lines: [] }
  tallies.set(source, t)
  t.clips++
  for (const f of clip.findings) {
    t.findings.set(f.id, (t.findings.get(f.id) ?? 0) + 1)
    t.lines.push(`${label}: [${f.id}] ${f.message}`)
  }
}

/** RGBA frames of one size as an indexed one-layer document (exact colors when few, else 64 by k-means). */
function framesToDoc(images: RgbaImage[], durations: number[]): PixelDoc {
  const w = images[0]!.width
  const h = images[0]!.height
  const colors = new Map<number, Rgba>()
  for (const img of images) for (let i = 0; i < w * h; i++) {
    const o = i * 4
    if (img.data[o + 3]! < 128) continue
    const key = (img.data[o]! << 16) | (img.data[o + 1]! << 8) | img.data[o + 2]!
    if (!colors.has(key) && colors.size <= 255) colors.set(key, [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!, 255])
  }
  let palette: Rgba[]
  if (colors.size <= 200) palette = [...colors.values()]
  else {
    const all = new Uint8ClampedArray(w * h * 4 * images.length)
    images.forEach((img, k) => all.set(img.data, k * w * h * 4))
    palette = extractPalette({ width: w, height: h * images.length, data: all }, 64)
  }
  const doc = createPixelDoc({ width: w, height: h, palette: palette.map((c, i) => ({ name: `c${i + 1}`, color: `#${c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}` })), frames: images.length, layers: ['Art'] })
  doc.ramps = buildPaletteModel(palette).ramps.filter((r) => r.length > 1).map((r, i) => ({ name: `ramp${i + 1}`, colors: r }))
  doc.cels.l1 = images.map((img) => {
    const r = snapToPalette({ width: w, height: h, data: img.data }, palette, { alphaThreshold: 128 } as never)
    return r.data.some((v) => v) ? r.data : null
  })
  doc.frames = durations.map((d) => ({ duration: Math.max(10, Math.round(d)) }))
  return doc
}

function crop(img: RgbaImage, r: { x: number; y: number; width: number; height: number }): RgbaImage {
  const out = new Uint8ClampedArray(r.width * r.height * 4)
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    const s = ((r.y + y) * img.width + r.x + x) * 4
    out.set(img.data.subarray(s, s + 4), (y * r.width + x) * 4)
  }
  return { width: r.width, height: r.height, data: out }
}

/** Every animation of a sprite sheet, each as its own document and clip. */
function sheetClips(source: string, label: string, image: RgbaImage, sheet: ReturnType<typeof parseSpriteSheet> & { ok: true }): void {
  const rects = sheetFrames(sheet.sheet, image.width, image.height)
  for (const [name, a] of Object.entries(sheet.sheet.animations)) {
    const idx = a.frames.filter((f): f is number => typeof f === 'number' && f < rects.length)
    if (idx.length < 2) continue
    const doc = framesToDoc(idx.map((f) => crop(image, rects[f]!)), idx.map(() => 1000 / a.fps))
    record(source, `${label} ${name}`, analyzeMotion(doc, { name, loop: a.loop }, doc.frames.map((_, i) => i)), doc)
  }
}

function report(): string {
  const lines: string[] = ['Motion check sweep (A10 missing in-between, A11 part jump, A12 twitch, A13 no follow-through, A14 nothing held)', '']
  for (const [source, t] of tallies) {
    const counts = ['A10', 'A11', 'A12', 'A13', 'A14'].map((id) => `${id} ${t.findings.get(id) ?? 0}`).join(', ')
    lines.push(`${source}: ${t.clips} clips; ${counts}`)
  }
  lines.push('')
  for (const [source, t] of tallies) {
    if (!t.lines.length) continue
    lines.push(`--- ${source}`)
    lines.push(...t.lines)
  }
  return lines.join('\n')
}

describe.skipIf(!RUN)('motion checks: false-positive sweep', () => {
  it('kit sprites', () => {
    for (const def of KIT2D_ITEMS) {
      if (!def.anims || !Object.values(def.anims).some((a) => a.frames > 1)) continue
      for (const look of KIT_LOOK_IDS) for (const view of itemViews(def)) {
        const sheet = buildKitSheet(def, look, view)
        const parsed = { ok: true as const, sheet: sheet.sheet }
        sheetClips('kit sprites', `${def.id}/${look}/${view}`, { width: sheet.image.width, height: sheet.image.height, data: new Uint8ClampedArray(sheet.image.data.buffer, sheet.image.data.byteOffset, sheet.image.data.length) }, parsed as never)
      }
    }
  }, 900_000)

  it('demo sprite sheets', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.sprite.json') ? [p] : []
    })
    for (const file of walk(join(root, 'src/demos'))) {
      const parsed = parseSpriteSheet(readFileSync(file, 'utf8'))
      if (!parsed.ok || !Object.keys(parsed.sheet.animations).length) continue
      const imagePath = join(file, '..', parsed.sheet.image)
      if (!existsSync(imagePath)) continue
      sheetClips('demo sheets', file.slice(root.length + 1), decodePng(readFileSync(imagePath)), parsed)
    }
  })

  it('motionPreset and animateParts output', () => {
    const pal = builtinPalette('meadow')!
    for (const size of [16, 32, 48]) {
      const base = createPixelDoc({ width: size, height: size, palette: pal.colors, ramps: pal.ramps, layers: ['Body', 'Head', 'Arm'], base: 'p' })
      const s = size / 16
      const drawn = applyPixelOps(base, [
        { op: 'rect', x: 5 * s, y: 7 * s, w: 6 * s, h: 8 * s, color: 'leaf3', layer: 'Body' },
        { op: 'outline', color: 1, layer: 'Body' },
        { op: 'circle', cx: 8 * s, cy: 5 * s, r: 3 * s, color: 'skin2', layer: 'Head' },
        { op: 'outline', color: 1, layer: 'Head' },
        { op: 'rect', x: 11 * s, y: 8 * s, w: 2 * s, h: 5 * s, color: 'skin1', layer: 'Arm' },
        { op: 'updateLayer', layer: 'Arm', tags: ['part:arm'] },
        { op: 'updateLayer', layer: 'Head', tags: ['part:head'] },
      ]).doc
      for (const preset of ['bob', 'breathe', 'squash-hop', 'sway', 'shake', 'spin', 'float'] as const) {
        for (const frames of [4, 6, 8, 12]) for (const amount of [1, 2]) {
          for (const tracks of [['Body', 'Head', 'Arm'], ['Head'], ['Arm']]) {
            const res = animateParts(drawn, { from: 0, frames, name: preset, loop: preset !== 'squash-hop', duration: 100, tracks: tracks.map((layer) => ({ layer, keys: motionPreset(preset, frames, amount) })) })
            const clip = res.doc.animations.find((a) => a.name === preset)!
            record('motionPreset/animateParts', `${size}px ${preset} ${frames}f x${amount} [${tracks.join(',')}]`, analyzeMotion(res.doc, clip, res.frames), res.doc)
          }
        }
      }
    }
  }, 600_000)

  it('saved pixel documents', () => {
    const walk = (dir: string): string[] => !existsSync(dir) ? [] : readdirSync(dir).flatMap((n) => {
      if (n === 'node_modules' || n === 'build' || n === 'user-data') return []
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.pixel.json') ? [p] : []
    })
    for (const file of walk(join(root, '.shots'))) {
      const parsed = parsePixelDoc(readFileSync(file, 'utf8'))
      if (!parsed.ok) continue
      const doc = parsed.doc
      const clips = doc.animations.length ? doc.animations : doc.frames.length > 1 ? [{ name: 'frames', from: 0, to: doc.frames.length - 1, loop: true, direction: 'forward' as const }] : []
      for (const a of clips) {
        const ids = Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i)
        if (ids.length < 2) continue
        record('saved documents', `${file.slice(root.length + 1)} ${a.name}`, analyzeMotion(doc, a, ids), doc)
      }
    }
  })

  it.skipIf(!process.env.MOTION_SWEEP_PROTOTYPE)('the prototype\'s wizard casts (true positives)', () => {
    const base = process.env.MOTION_SWEEP_PROTOTYPE!
    const KEYS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
    const load = (file: string, name: string) => {
      const s = JSON.parse(readFileSync(file, 'utf8')) as { w: number; h: number; palette: string[]; anims: { name: string; loop: boolean; frames: { ms: number; rows: string[] }[] }[] }
      const a = s.anims.find((x) => x.name === name)!
      const doc = createPixelDoc({ width: s.w, height: s.h, palette: s.palette.map((c, i) => ({ name: `c${i + 1}`, color: c })), frames: a.frames.length, layers: ['Art'] })
      doc.ramps = buildPaletteModel(s.palette.map((c) => parseHex(c))).ramps.filter((r) => r.length > 1).map((r, i) => ({ name: `ramp${i + 1}`, colors: r }))
      doc.cels.l1 = a.frames.map((f) => {
        const data = new Uint8Array(s.w * s.h)
        f.rows.forEach((row, y) => [...row].forEach((ch, x) => {
          const k = KEYS.indexOf(ch)
          if (k >= 0) data[y * s.w + x] = k + 1
        }))
        return data
      })
      doc.frames = a.frames.map((f) => ({ duration: f.ms }))
      return analyzeMotion(doc, { name, loop: a.loop }, doc.frames.map((_, i) => i))
    }
    const rejected = load(join(base, 'projects/wizard/sprite.json'), 'attack')
    const redone = load(join(base, 'projects/wizard-cast/sprite.json'), 'attack')
    record('prototype (rejected cast)', 'wizard attack', rejected)
    record('prototype (redone cast)', 'wizard-cast attack', redone)
    const biggest = (c: MotionClip) => Math.max(...c.steps.map((s) => s.changed))
    tallies.get('prototype (rejected cast)')!.lines.push(`biggest step ${biggest(rejected)} px, usual ${rejected.usual}`)
    tallies.get('prototype (redone cast)')!.lines.push(`biggest step ${biggest(redone)} px, usual ${redone.usual}`)
  })

  it('writes the report', () => {
    const text = report()
    writeFileSync(join(root, '.shots/motion-sweep.txt'), text)
    console.log(text.split('\n').slice(0, 12).join('\n'))
    expect(tallies.size).toBeGreaterThan(0)
  })
})

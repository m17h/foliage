/**
 * Visual bench (not a regular test): renders rotation sweeps and animations
 * into contact sheets under .shots/rig-bench for looking at.
 *
 *   RIG_BENCH=1 npx vitest run src/main/rig-dev/bench.test.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, it } from 'vitest'
import { RigComposer } from '../../shared/rig/compose'
import { restState } from '../../shared/rig/evaluate'
import { contactSheet, type ContactFrame } from '../../shared/rig/contact'
import { readRig, type RigDoc } from '../../shared/rig/format'
import type { PixelImage } from '../../shared/rig/image'
import { encodePng } from '../../shared/pixel/png'
import { rasterTuning } from '../../shared/rig/raster'
import { art } from '../../shared/rig/testing'

const out = resolve('.shots/rig-bench')
const save = (name: string, image: PixelImage) => {
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, `${name}.png`), encodePng(image))
}

const PAL = { o: '#1c1626', c: '#3b8f86', d: '#286660', l: '#5fbba8', s: '#f4c9a0', k: '#d39673', b: '#c8d0e0', g: '#8a90a8', h: '#d8a94e', w: '#ffffff' }

// An arm without outline (the composer adds it): 2 px wide sleeve, hand at the end.
const arm = art(['ll', 'lc', 'lc', 'lc', 'lc', 'lc', 'cd', 'ss', 'sk'], PAL)
// Same arm with its own outline baked in.
const armOutlined = art(['oooo', 'ollo', 'olco', 'olco', 'olco', 'olco', 'olco', 'ocdo', 'osso', 'osko', 'oooo'], PAL)
// A sword: 1 px blade with an edge highlight, crossguard, grip.
const sword = art(['.w.', '.b.', '.b.', '.b.', '.b.', '.b.', '.b.', '.g.', 'hhh', '.d.', '.d.'], PAL)

function sweep(name: string, image: PixelImage, pivot: [number, number], outline: 'none' | 'character' | 'parts', method: 'clean' | 'nearest') {
  const raw = {
    size: [24, 24],
    origin: [12, 12],
    outline: { mode: outline, color: '#1c1626' },
    normals: 'none',
    parts: [{ name: 'limb', image: 'limb', pivot, at: [0, 0] }],
  }
  const parsed = readRig(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  const rig: RigDoc = parsed.rig
  const composer = new RigComposer(() => image)
  const frames: ContactFrame[] = []
  for (let a = 0; a < 360; a += 15) {
    const pose = { limb: { ...restState(rig.parts[0]!), rot: a } }
    frames.push({ image: composer.compose(rig, pose, { method }).color, label: String(a) })
  }
  save(name, contactSheet(frames, { columns: 12, scale: 5, title: name }))
  save(name + '-zoom', contactSheet(frames.slice(1, 7), { columns: 6, scale: 12, title: name }))
}

describe.skipIf(!process.env.RIG_BENCH)('rig bench', () => {
  it('rotation sweeps', () => {
    for (const [method, min] of [['nearest', 7], ['clean', 5], ['clean', 7], ['clean', 8]] as const) {
      rasterTuning.opaqueMin = min
      const tag = method === 'clean' ? `clean${min}` : method
      sweep(`sweep-arm-character-${tag}`, arm, [1, 1], 'character', method)
      sweep(`sweep-arm-baked-${tag}`, armOutlined, [2, 2], 'none', method)
      sweep(`sweep-sword-${tag}`, sword, [1.5, 9.5], 'character', method)
    }
    rasterTuning.opaqueMin = 5
  })
})

describe.skipIf(!process.env.RIG_BENCH)('hero bench', () => {
  it('compares the layered hero with the hand-coded frames', async () => {
    const { loadRig } = await import('../../shared/rig/load')
    const { diskRigIO, readPng } = await import('./disk')
    const { cropImage } = await import('../../shared/rig/image')
    const root = resolve('src/test-projects/lantern-platformer/assets')
    const io = diskRigIO(root)
    const loaded = await loadRig('characters/hero.rig.json', io)
    if (loaded.warnings.length) console.log('warnings', loaded.warnings)
    const composer = new RigComposer(loaded.lookup)
    const sheet = composer.composeSheet(loaded.rig, loaded.animations)
    console.log('hero sheet', sheet.frameCount, 'frames in', Math.round(sheet.stats.ms), 'ms')
    const original = await readPng(join(root, 'sprites/hero.png'))
    const clipFrames = (name: string) => sheet.clips[name]!.frames.map((i) => cropImage(sheet.image, (i % sheet.columns) * 24, Math.floor(i / sheet.columns) * 24, 24, 24))
    const originalRanges: Record<string, [number, number]> = { idle: [0, 4], run: [4, 12], jump: [12, 14], fall: [14, 16] }
    const frames: ContactFrame[] = []
    for (const [name, [a, b]] of Object.entries(originalRanges)) {
      for (let i = a; i < b; i++) frames.push({ image: cropImage(original, i * 24, 0, 24, 24), label: `${name} ${i - a} old` })
    }
    const columns = 16
    const ours: ContactFrame[] = []
    for (const name of Object.keys(originalRanges)) clipFrames(name).forEach((image, i) => ours.push({ image, label: `${name} ${i} new` }))
    save('hero-compare', contactSheet([...frames, ...ours], { columns, scale: 5, title: 'hero: hand-coded (top) vs layered (bottom)' }))
    const pick = (i: number) => [frames[i]!, ours[i]!]
    save('hero-compare-zoom', contactSheet([...pick(0), ...pick(3), ...pick(4), ...pick(6), ...pick(12), ...pick(14)], { columns: 6, scale: 10, title: 'old / new' }))
    const extra: ContactFrame[] = []
    for (const name of ['attack', 'hurt']) clipFrames(name).forEach((image, i) => extra.push({ image, label: `${name} ${i}`, parts: sheet.clips[name]!.parts[i], parents: Object.fromEntries(loaded.rig.parts.map((p) => [p.name, p.parent])) }))
    save('hero-extra', contactSheet(extra, { columns: 10, scale: 6, title: 'hero: attack and hurt' }))
    save('hero-bones', contactSheet(extra, { columns: 10, scale: 6, bones: true, onion: true, title: 'hero: bones and onion skin' }))
  })
})

describe.skipIf(!process.env.RIG_BENCH)('motions bench', () => {
  it('starter motions on two characters', async () => {
    const { loadRig } = await import('../../shared/rig/load')
    const { diskRigIO } = await import('./disk')
    const { cropImage } = await import('../../shared/rig/image')
    const { starterMotions } = await import('../../shared/rig/motions')
    const root = resolve('src/test-projects/lantern-platformer/assets')
    for (const name of ['hero', 'warden']) {
      const loaded = await loadRig(`characters/${name}.rig.json`, diskRigIO(root))
      const animations = starterMotions(loaded.rig, loaded.lookup)
      const composer = new RigComposer(loaded.lookup)
      const rig = { ...loaded.rig, parts: loaded.rig.parts.map((p) => (p.name === 'item' ? { ...p, variant: 'sword' } : p)) }
      const sheet = composer.composeSheet(rig, animations)
      const [fw, fh] = rig.size
      for (const [anim, clip] of Object.entries(sheet.clips)) {
        const frames = clip.frames.map((i, step) => ({ image: cropImage(sheet.image, (i % sheet.columns) * fw, Math.floor(i / sheet.columns) * fh, fw, fh), label: `${step}${clip.events.filter(([s]) => s === step).map(([, e]) => ' ' + e).join('')}` }))
        save(`motion-${name}-${anim}`, contactSheet(frames, { columns: 8, scale: name === 'hero' ? 6 : 5, title: `${name} ${anim} (${clip.fps} fps)`, ground: rig.size[1] }))
      }
    }
  })
})

/** Flat sprites drawn as one image (not as parts), for the split bench. */
export const FOX = art([
  '..........................oo..',
  '.........................ooro.',
  '..oo....................oorroo',
  '.orro...................orrrrwo',
  'orrrro.................orrrrkro',
  'orrwrro...oooooooooooooorrrrrro',
  '.orrrrrooorrrrrrrrrrrrrrorrrwwo',
  '..orrrrrrrrrrrrrrrrrrrrrrrrwwo.',
  '...oorrrrrrrrrrrrrrrrrrrrrroo..',
  '.....orrrrrrrrrrrrrrrrrrrro....',
  '.....orrrrwwwwwwwwwwwwrrrro....',
  '.....orrwwwwwwwwwwwwwwwwrro....',
  '......orrowwwwwwwwwwworro......',
  '......orro.orro..orro.orro.....',
  '......orro.orro..orro.orro.....',
  '......orro.orro..orro.orro.....',
  '......okko.okko..okko.okko.....',
  '......oooo.oooo..oooo.oooo.....',
], { o: '#1c1626', r: '#d9752e', w: '#f2e2c6', k: '#45291f' })

export const SLIME = art([
  '.....oooooo.....',
  '...oollllllgoo..',
  '..olllllllllggo.',
  '.ollllllllllgggo',
  '.olllkllllkllggo',
  'ollllkllllkllggo',
  'olllllllllllgggo',
  'ollllllllllggggo',
  'oggggggggggggggo',
  '.oooooooooooooo.',
], { o: '#1c1626', l: '#7fe08a', g: '#3fa452', k: '#1c1626' })

describe.skipIf(!process.env.RIG_BENCH)('split bench', () => {
  it('turns flat sprites into layered characters', async () => {
    const { readPng } = await import('./disk')
    const { cropImage } = await import('../../shared/rig/image')
    const { splitSprite, rigFromSplit } = await import('../../shared/rig/split')
    const { starterMotions } = await import('../../shared/rig/motions')
    const { partsSheet, explodedView, jointChecks } = await import('../../shared/rig/inspect')
    const original = await readPng(resolve('src/test-projects/lantern-platformer/assets/sprites/hero.png'))
    const sprites: [string, PixelImage, 'humanoid' | 'quadruped' | 'blob'][] = [
      ['hero-frame', cropImage(original, 0, 0, 24, 24), 'humanoid'],
      ['fox', FOX, 'quadruped'],
      ['slime', SLIME, 'blob'],
    ]
    for (const [name, sprite] of sprites) save(`flat-${name}`, sprite)
    for (const [name, sprite, template] of sprites) {
      const split = splitSprite(sprite, { template })
      const images: Record<string, PixelImage> = {}
      for (const p of split.parts) images[p.name] = p.image
      const rig = rigFromSplit(split, Object.fromEntries(split.parts.map((p) => [p.name, p.name])))
      const lookup = (s: unknown) => images[s as string] ?? null
      const composer = new RigComposer(lookup)
      const rest = composer.compose(rig, (await import('../../shared/rig/evaluate')).restPose(rig), { normals: false }).color
      const { opaqueBounds } = await import('../../shared/rig/image')
      const ba = opaqueBounds(sprite)!
      const bb = opaqueBounds(rest)!
      const A = cropImage(sprite, ba.x, ba.y, Math.max(ba.width, bb.width), Math.max(ba.height, bb.height))
      const B = cropImage(rest, bb.x, bb.y, Math.max(ba.width, bb.width), Math.max(ba.height, bb.height))
      let diff = 0
      for (let i = 0; i < A.data.length; i += 4) if (A.data[i + 3] !== B.data[i + 3] || (A.data[i + 3] && (A.data[i] !== B.data[i] || A.data[i + 1] !== B.data[i + 1] || A.data[i + 2] !== B.data[i + 2]))) diff++
      if (process.env.RIG_DEBUG === name) { const { rows } = await import('../../shared/rig/testing'); const pal = { o: '#1c1626', l: '#7fe08a', g: '#3fa452', r: '#d9752e', w: '#f2e2c6', k: '#45291f' }; console.log([...rows(A, pal), '---', ...rows(B, pal)].join('\n')) }
      console.log(name, 'parts', split.parts.map((p) => `${p.name}(${p.filled} filled)`).join(' '), '| rest differs in', diff, 'px', '| notes', split.notes.join('; '))
      console.log(name, 'holes', jointChecks(rig, lookup).filter((j) => j.holes > 0).map((j) => `${j.part}@${j.angle}:${j.holes}`).join(' '))
      save(`split-${name}-parts`, partsSheet(split.parts, 8))
      save(`split-${name}-before-after`, contactSheet([{ image: sprite, label: 'original' }, { image: rest, label: 'rest pose' }, { image: explodedView(rig, lookup), label: 'exploded' }], { scale: 6, title: `${name}: original, recomposed, exploded` }))
      const anims = (await import('../../shared/rig/motions')).motionsForRig(rig, lookup)
      for (const anim of Object.keys(anims)) {
        const sheet = composer.composeSheet(rig, { [anim]: anims[anim]! })
        const clip = sheet.clips[anim]!
        const frames = clip.frames.map((i) => ({ image: cropImage(sheet.image, (i % sheet.columns) * rig.size[0], Math.floor(i / sheet.columns) * rig.size[1], rig.size[0], rig.size[1]) }))
        save(`split-${name}-${anim}`, contactSheet(frames, { scale: 6, columns: 8, title: `${name} ${anim} from one flat sprite` }))
      }
    }
  })
})

describe.skipIf(!process.env.RIG_BENCH)('looks bench', () => {
  it('second looks by swapping parts, held items, a second character', async () => {
    const { loadRig } = await import('../../shared/rig/load')
    const { diskRigIO } = await import('./disk')
    const { cropImage } = await import('../../shared/rig/image')
    const root = resolve('src/test-projects/lantern-platformer/assets')
    const frames: ContactFrame[] = []
    const looks: [string, string, Record<string, string>][] = [
      ['hero', 'plain', {}],
      ['hero', 'wool + hat', { scarf: 'wool', scarfTail1: 'wool', scarfTail2: 'wool', hat: 'pointed' }],
      ['hero', 'lantern', { item: 'lantern' }],
      ['hero', 'sword', { item: 'sword' }],
      ['warden', 'warden', { item: 'lantern' }],
    ]
    for (const [name, label, variants] of looks) {
      const loaded = await loadRig(`characters/${name}.rig.json`, diskRigIO(root))
      const sheet = new RigComposer(loaded.lookup).composeSheet(loaded.rig, loaded.animations, { overrides: { variants } })
      const [fw, fh] = loaded.rig.size
      for (const anim of ['idle', 'run', 'attack']) {
        const clip = sheet.clips[anim]!
        const i = clip.frames[anim === 'attack' ? 2 : 1]!
        const img = cropImage(sheet.image, (i % sheet.columns) * fw, Math.floor(i / sheet.columns) * fh, fw, fh)
        frames.push({ image: fw === 32 ? img : cropImage(img, -4, -8, 32, 32), label: `${label} ${anim}` })
      }
    }
    save('hero-looks', contactSheet(frames, { columns: 6, scale: 5, title: 'part swaps: looks, held items, a second character with the same animations' }))
  })
})

describe.skipIf(!process.env.RIG_BENCH)('performance bench', () => {
  it('48 x 48, 15 parts, 12 animations of 8 frames', async () => {
    const { createImage } = await import('../../shared/rig/image')
    const { motionsForRig } = await import('../../shared/rig/motions')
    const blob = (w: number, h: number, seed: number) => {
      const img = createImage(w, h)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4
        img.data.set([(seed * 50 + x * 9) & 255, (seed * 90 + y * 7) & 255, (seed * 30) & 255, 255], o)
      }
      return img
    }
    const names = ['torso', 'head', 'hat', 'armBack', 'forearmBack', 'armFront', 'forearmFront', 'item', 'thighBack', 'shinBack', 'footBack', 'thighFront', 'shinFront', 'footFront', 'cape1']
    const parents: Record<string, string | null> = { torso: null, head: 'torso', hat: 'head', armBack: 'torso', forearmBack: 'armBack', armFront: 'torso', forearmFront: 'armFront', item: 'forearmFront', thighBack: 'torso', shinBack: 'thighBack', footBack: 'shinBack', thighFront: 'torso', shinFront: 'thighFront', footFront: 'shinFront', cape1: 'torso' }
    const sizes: Record<string, [number, number]> = { torso: [12, 14], head: [12, 12], hat: [10, 5], item: [3, 14], footBack: [6, 3], footFront: [6, 3], cape1: [6, 12] }
    const images: Record<string, PixelImage> = {}
    names.forEach((n, i) => (images[n] = blob(...(sizes[n] ?? [4, 8]), i)))
    const at: Record<string, [number, number]> = { torso: [0, -16], head: [0, -14], hat: [0, -11], armBack: [-2, -12], forearmBack: [0, 7], armFront: [3, -12], forearmFront: [0, 7], item: [0, 7], thighBack: [-2, 0], shinBack: [0, 7], footBack: [0, 7], thighFront: [2, 0], shinFront: [0, 7], footFront: [0, 7], cape1: [-4, -12] }
    const parsed = readRig({ size: [48, 48], outline: { mode: 'character' }, parts: names.map((n, i) => ({ name: n, parent: parents[n], image: n, pivot: n === 'torso' ? [6, 14] : [((sizes[n] ?? [4])[0]) / 2, 0], at: at[n], order: i })) })
    if (!parsed.ok) throw new Error(parsed.error)
    const lookup = (s: unknown) => images[s as string] ?? null
    const motions = motionsForRig(parsed.rig, lookup)
    const animations: Record<string, import('../../shared/rig/format').RigAnimation> = {}
    for (const [n, a] of Object.entries(motions)) animations[n] = { ...a, frames: 8 }
    animations.walk2 = { ...animations.walk!, fps: 12 }
    animations.run2 = { ...animations.run!, fps: 16 }
    animations.attack2 = { ...animations.attack!, fps: 18 }
    const rig = { ...parsed.rig, animations }
    const composer = new RigComposer(lookup)
    let t = performance.now()
    const cold = composer.composeSheet(rig)
    const coldMs = performance.now() - t
    t = performance.now()
    composer.composeSheet(rig)
    const cachedMs = performance.now() - t
    const edited = { ...rig, animations: { ...rig.animations, walk: { ...rig.animations.walk!, poses: rig.animations.walk!.poses.map((p, i) => (i === 2 ? { ...p, parts: { ...p.parts, head: { rot: 8 } } } : p)) } } }
    t = performance.now()
    const one = composer.composeSheet(edited)
    const oneMs = performance.now() - t
    const fresh = new RigComposer(lookup)
    t = performance.now()
    fresh.composeSheet(edited)
    const coldAgain = performance.now() - t
    console.log(JSON.stringify({ animations: Object.keys(animations).length, frames: Object.values(cold.clips).reduce((n, c) => n + c.frames.length, 0), distinct: cold.frameCount, coldMs: Math.round(coldMs), cachedMs: Math.round(cachedMs * 10) / 10, oneKeyframeMs: Math.round(oneMs * 10) / 10, recomposed: one.stats.composed, coldSecondComposerMs: Math.round(coldAgain) }))
  })
})

describe.skipIf(!process.env.RIG_BENCH)('directions bench', () => {
  it('top-down Ranger in every direction', async () => {
    const { loadRig } = await import('../../shared/rig/load')
    const { diskRigIO } = await import('./disk')
    const { cropImage } = await import('../../shared/rig/image')
    const { mirrorImage } = await import('../../shared/rig/views')
    const root = resolve('.shots/rig-topdown/assets/ranger')
    for (const file of ['ranger', 'ranger-4', 'ranger-iso']) {
      const loaded = await loadRig(`${file}.rig.json`, diskRigIO(root))
      if (loaded.warnings.length) console.log(file, loaded.warnings)
      const sheet = new RigComposer(loaded.lookup).composeSheet(loaded.rig, loaded.animations)
      const [fw, fh] = loaded.rig.size
      const frameOf = (i: number) => cropImage(sheet.image, (i % sheet.columns) * fw, Math.floor(i / sheet.columns) * fh, fw, fh)
      const order = ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left']
      const dirs = order.filter((d) => sheet.directions.includes(d) || sheet.mirror[d])
      for (const anim of ['walk', 'idle', 'attack']) {
        const frames: ContactFrame[] = []
        for (const d of dirs) {
          const src = sheet.mirror[d] ?? d
          const clip = sheet.clips[`${anim}@${src}`] ?? sheet.clips[anim]!
          clip.frames.forEach((i, step) => frames.push({ image: sheet.mirror[d] ? mirrorImage(frameOf(i), loaded.rig.origin?.[0] ?? fw / 2) : frameOf(i), label: step === 0 ? d : String(step) }))
        }
        const per = sheet.clips[`${anim}@${dirs[0]}`]?.frames.length ?? sheet.clips[anim]!.frames.length
        save(`dir-${file}-${anim}`, contactSheet(frames, { columns: per, scale: 4, title: `${file} ${anim}: one row per direction (mirrored rows drawn flipped)` }))
      }
      console.log(file, 'frames', sheet.frameCount, 'ms', Math.round(sheet.stats.ms), 'directions', sheet.directions.join(','), 'mirror', JSON.stringify(sheet.mirror))
    }
  })
})

describe.skipIf(!process.env.RIG_BENCH)('checks bench', () => {
  it('motion checks on the demo characters, split sprites and the top-down ranger', async () => {
    const { loadRig } = await import('../../shared/rig/load')
    const { diskRigIO } = await import('./disk')
    const { motionWarnings } = await import('../../shared/rig/checks')
    const { splitSprite, rigFromSplit } = await import('../../shared/rig/split')
    const { motionsForRig } = await import('../../shared/rig/motions')
    const report = (label: string, warnings: string[]) => console.log(`${label}:\n${warnings.map((w) => '  - ' + w).join('\n') || '  (no warnings)'}`)
    const root = resolve('src/test-projects/lantern-platformer/assets')
    for (const name of ['hero', 'warden']) {
      const loaded = await loadRig(`characters/${name}.rig.json`, diskRigIO(root))
      report(name, motionWarnings(loaded.rig, loaded.animations, loaded.lookup))
      report(name + ' starter motions', motionWarnings(loaded.rig, motionsForRig(loaded.rig, loaded.lookup), loaded.lookup))
    }
    for (const [name, sprite, template] of [['fox', FOX, 'quadruped'], ['slime', SLIME, 'blob']] as const) {
      const split = splitSprite(sprite, { template })
      const images: Record<string, PixelImage> = Object.fromEntries(split.parts.map((p) => [p.name, p.image]))
      const rig = rigFromSplit(split, Object.fromEntries(split.parts.map((p) => [p.name, p.name])))
      const lookup = (s: unknown) => images[s as string] ?? null
      report(name, motionWarnings(rig, motionsForRig(rig, lookup), lookup))
    }
    const ranger = resolve('.shots/rig-topdown-scene/assets/ranger')
    const loaded = await loadRig('ranger.rig.json', diskRigIO(ranger)).catch(() => null)
    if (loaded) report('ranger', motionWarnings(loaded.rig, loaded.animations, loaded.lookup))
  })
})

describe.skipIf(!process.env.RIG_BENCH)('self-motion bench', () => {
  it('examples: chains, stepping legs and bending painted parts, baked and live', async () => {
    const { buildExample, RIG_EXAMPLES } = await import('../../shared/rig/examples')
    const { RigMotion } = await import('../../shared/rig/motion')
    const { restPose } = await import('../../shared/rig/evaluate')
    const { sourceKey } = await import('../../shared/rig/format')
    const lines: string[] = []
    for (const id of Object.keys(RIG_EXAMPLES) as (keyof typeof RIG_EXAMPLES)[]) {
      const { doc, images } = buildExample(id, id, id)
      const byKey = new Map(Object.entries(images))
      const composer = new RigComposer((s) => byKey.get(sourceKey(s)) ?? null)
      const started = performance.now()
      const sheet = composer.composeSheet(doc)
      lines.push(`${id}: sheet ${sheet.frameCount} frames in ${Math.round(performance.now() - started)} ms`)
      const scale = doc.style === 'smooth' ? 2 : 4
      for (const [name, clip] of Object.entries(sheet.clips)) {
        if (name.startsWith('_')) continue
        const frames: ContactFrame[] = clip.frames.map((f, i) => {
          const fw = sheet.frameWidth
          const fh = sheet.frameHeight
          const x = (f % sheet.columns) * fw
          const y = Math.floor(f / sheet.columns) * fh
          const img = { width: fw, height: fh, data: new Uint8ClampedArray(fw * fh * 4) }
          for (let r = 0; r < fh; r++) img.data.set(sheet.image.data.subarray(((y + r) * sheet.image.width + x) * 4, ((y + r) * sheet.image.width + x + fw) * 4), r * fw * 4)
          return { image: img, label: String(i) }
        })
        save(`motion-${id}-${name}`, contactSheet(frames.slice(0, 16), { columns: 8, scale, title: `${id} ${name}` }))
      }
      // Live: the object runs right then stops; 60 steps a second, every 4th shown.
      const ctx = composer.motionContext(doc)
      const motion = new RigMotion()
      const ground = (_x: number, _y: number) => (doc.origin ? doc.origin[1] : doc.size[1])
      const live: ContactFrame[] = []
      let ms = 0
      for (let i = 0; i < 96; i++) {
        const v = i < 56 ? 50 : 0
        const pose = restPose(ctx.expanded.rig)
        const t0 = performance.now()
        motion.step(ctx, pose, { dt: 1 / 60, carry: (x, y) => [x - v / 60, y], velocity: [v, 0], ground: doc.legs ? ground : null })
        const frame = composer.compose(doc, pose, { normals: false })
        ms += performance.now() - t0
        if (i % 4 === 0) live.push({ image: frame.color, label: String(i) })
      }
      lines.push(`${id}: live step + compose ${(ms / 96).toFixed(3)} ms per frame`)
      save(`motion-${id}-live`, contactSheet(live, { columns: 8, scale, title: `${id} live (moves right, then stops)` }))
    }
    // 20 live spiders at once.
    {
      const { doc, images } = buildExample('spider', 'spider', 'spider')
      const byKey = new Map(Object.entries(images))
      const composer = new RigComposer((s) => byKey.get(sourceKey(s)) ?? null)
      const ctx = composer.motionContext(doc)
      const crowd = Array.from({ length: 20 }, () => new RigMotion())
      const t0 = performance.now()
      for (let i = 0; i < 120; i++) {
        for (const [k, motion] of crowd.entries()) {
          const v = 20 + k * 3
          const pose = restPose(ctx.expanded.rig)
          motion.step(ctx, pose, { dt: 1 / 60, carry: (x, y) => [x - v / 60, y], velocity: [v, 0], ground: () => 34 })
          composer.compose(doc, pose, { normals: true, quickNormals: true })
        }
      }
      lines.push(`20 live spiders: ${((performance.now() - t0) / 120).toFixed(2)} ms per game frame`)
    }
    console.log(lines.join('\n'))
    writeFileSync(join(out, 'motion-timings.txt'), lines.join('\n'))
  })
})

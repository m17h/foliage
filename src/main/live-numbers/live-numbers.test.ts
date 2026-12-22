/**
 * Live numbers in the main process: which values of realistic game code are
 * found and what they are called, anchors that survive edits, writing one
 * value back without touching anything else, and the Play transform bundled
 * by the real esbuild (values change in the running code; errors still point
 * at the file; exported games never get it).
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import * as esbuild from 'esbuild'
import { LiveTable } from '../../runtime/live'
import { livePhase } from '../../runtime/live-phase'
import { SourceMapIndex } from '../game/sourcemap'
import { generateEntrySource } from '../game/entry'
import { scanLiveNumbers, type ScannedNumber } from './scan'
import { createLivePlugin, liveShape, transformLiveNumbers } from './transform'
import { rewriteLiveNumber } from './write'
import { inferRange, literalText, runtimeValue } from '@shared/live-numbers/format'

const HERO = `import * as THREE from 'three'
import { defineBehavior } from 'engine'

// Tuning (99 in a comment is not a value)
const JUMP_POWER = 7
const GRAVITY = -20
const SHOW_TRAIL = true
const TRAIL_COLOR = '#ff8800'
export const CONFIG = { speed: 4.5, dash: { distance: 3, cooldown: 0.8 } }
let score = 0
type Speed = 55 | 66
enum Mode { Walk = 77, Run = 88 }

export default defineBehavior({
  name: 'Hero',
  description: 'Runs and jumps.',
  params: { runSpeed: { type: 'number', default: 6, min: 0, max: 20 } },
  setup({ entity, game }) {
    const offset = new THREE.Vector3(0, 2, 0)
    const UP = new THREE.Vector3(0, 1, 0)
    let vy = 0
    let grounded = false
    const glow = new THREE.Color(0x44aa88)
    game.after(1.5, () => game.ui.message('Ready? Go!'))
    return {
      update(dt: number) {
        if (game.input.pressed('jump') && grounded) vy = JUMP_POWER
        vy += GRAVITY * dt
        for (let i = 0; i < 10; i++) score += 0
        const wobble = Math.sin(game.time.elapsed * 13.7) * 0.6
        if (entity.position.y < -30) entity.position.set(0, 5, 0)
        const items = [10, 20]
        const third = items[1]
        light.intensity = 2.5
        score += 10
        hud.textContent = 'Game over'
        if (score === 100) grounded = true
        const s = "12 in a string"
        const id = 'jump'
        switch (score) { case 42: break }
        const fixed = score.toFixed(4)
        const material = { color: 0xff0000, roughness: 0.35, emissive: '#112233' }
      },
    }
  },
})
`

const byLabel = (numbers: readonly ScannedNumber[]) => new Map(numbers.map((n) => [n.label, n]))

describe('finding live numbers', () => {
  const scan = scanLiveNumbers(HERO, 'behaviors/Hero.ts')
  const found = byLabel(scan.numbers)

  it('names the values Claude writes into code', () => {
    expect(scan.error).toBeUndefined()
    expect(found.get('Jump power')).toMatchObject({ kind: 'number', value: 7, reads: 'binding', section: '' })
    expect(found.get('Gravity')).toMatchObject({ value: -20, raw: '-20' })
    expect(found.get('Show trail')).toMatchObject({ kind: 'boolean', value: true })
    expect(found.get('Trail color')).toMatchObject({ kind: 'color', value: '#ff8800', colorStyle: 'hex' })
    expect(found.get('Speed')).toMatchObject({ value: 4.5, reads: 'binding' })
    expect(found.get('Cooldown')).toMatchObject({ value: 0.8 })
    expect(found.get('Delay (after)')).toMatchObject({ value: 1.5, section: 'Hero', reads: 'inline' })
    expect(found.get('Message text')).toMatchObject({ kind: 'text', value: 'Ready? Go!' })
    expect(found.get('Glow')).toMatchObject({ kind: 'color', value: '#44aa88', colorStyle: 'number' })
    expect(found.get('Intensity')).toMatchObject({ value: 2.5 })
    expect(found.get('Score step')).toMatchObject({ value: 10 })
    expect(found.get('HUD text')).toMatchObject({ kind: 'text', value: 'Game over' })
    expect(found.get('Roughness')).toMatchObject({ value: 0.35 })
    expect(found.get('Color')).toMatchObject({ kind: 'color', value: '#ff0000' })
    expect(found.get('Emissive')).toMatchObject({ kind: 'color', value: '#112233' })
    expect(found.get('Position Y limit')).toMatchObject({ value: -30, minor: true })
    expect(found.get('Wobble sway speed')).toMatchObject({ value: 13.7, minor: true })
  })

  it('groups vectors and leaves unit axes out', () => {
    const offset = scan.numbers.filter((n) => n.label === 'Offset')
    expect(offset.map((n) => [n.value, n.vector?.axis])).toEqual([[0, 0], [2, 1], [0, 2]])
    expect(new Set(offset.map((n) => n.vector?.key)).size).toBe(1)
    expect(offset.every((n) => n.min === offset[0]!.min && n.max === offset[0]!.max && n.min! < 0)).toBe(true)
    expect(scan.numbers.some((n) => n.label === 'UP' || n.label === 'Up')).toBe(false)
    expect(scan.numbers.filter((n) => n.label === 'Position').map((n) => n.value)).toEqual([0, 5, 0])
  })

  it('leaves out noise: params, indexes, loops, equality, cases, state, types, enums, strings, comments', () => {
    const values = scan.numbers.map((n) => n.value)
    for (const absent of [6, 99, 12, 42, 100, 55, 66, 77, 88, 4]) expect(values, String(absent)).not.toContain(absent)
    expect(values).not.toContain('jump')
    expect(values).not.toContain('Runs and jumps.')
    expect(values).not.toContain('Hero')
    expect(scan.numbers.some((n) => n.label === 'Score')).toBe(false) // let score = 0
    expect(scan.numbers.some((n) => n.label === 'Vy')).toBe(false) // let vy = 0
    expect(scan.numbers.some((n) => n.label === 'Grounded')).toBe(false) // state flag
    expect(scan.numbers.some((n) => n.label.startsWith('Run speed'))).toBe(false) // a declared parameter
    // items[1] is an index; the list's own numbers are values.
    expect(scan.numbers.filter((n) => n.label.startsWith('Items')).map((n) => n.value)).toEqual([10, 20])
  })

  it('reads plain JavaScript and JSX, and says why a broken file has none', () => {
    const js = scanLiveNumbers(`export const SPEED = 3\nexport function View() { return <div style={{ width: 120 }}>Hi</div> }\n`, 'game.jsx')
    expect(js.error).toBeUndefined()
    expect(js.numbers.map((n) => [n.label, n.value])).toEqual([['SPEED', 3].map((v, i) => (i === 0 ? 'Speed' : v)), ['Width', 120]])
    const broken = scanLiveNumbers('const A = (', 'game.ts')
    expect(broken.numbers).toEqual([])
    expect(broken.error).toBeTruthy()
  })

  it('says what a number in a formula does, and names the file\x27s own functions\x27 arguments', () => {
    const text = `function glow(target, strength) { return target * strength }
const SHADOW = [[0, 0.62], [0.55, 0.3]] // how dark it is, from the middle out
const SEAT = { x: 0, y: 0.1, r: 4 }
function update(dt) {
  // It breathes.
  entity.position.y = Math.sin(time * 1.4) * 0.14 + base
  const size = 0.55 + power * 0.18
  const near = 1 - Math.exp(-6 * dt)
  glow(lamp, 0.7)
  game.tween(entity.scale, 1, { seconds: 0.4, ease: 'backOut' })
}
`
    const numbers = scanLiveNumbers(text, 'game.ts').numbers
    const s = byLabel(numbers)
    expect(s.get('Position Y sway speed')).toMatchObject({ value: 1.4, minor: true, note: 'It breathes.' })
    expect(s.get('Position Y sway amount')?.value).toBe(0.14)
    expect(s.get('Size')?.value).toBe(0.55)
    expect(s.get('Size per power')?.value).toBe(0.18)
    expect(s.get('Near quickness')?.value).toBe(-6)
    expect(s.get('Strength (glow)')?.value).toBe(0.7)
    expect(s.get('Seat Y')?.value).toBe(0.1)
    // Each point of a list is one row; the comment beside it explains it.
    const points = numbers.filter((n) => n.vector)
    expect(points.map((n) => [n.vector!.label, n.vector!.axis, n.value])).toEqual([['Shadow 1', 0, 0], ['Shadow 1', 1, 0.62], ['Shadow 2', 0, 0.55], ['Shadow 2', 1, 0.3]])
    expect(points[0]!.note).toBe('how dark it is, from the middle out')
    // A curve is a choice with an anchor of its own: texts keep theirs.
    expect(s.get('Ease')).toMatchObject({ kind: 'text', value: 'backOut', ease: true, anchor: 'update.tween().ease@e0' })
    expect(s.get('Ease')!.words).toBeUndefined()
  })

  it('names from context: defaults, class fields, clamp, setTimeout, degToRad, comparisons', () => {
    const text = `class Spawner {
  rate = 0.25
  spawn(count = 4) { return Math.min(count, 12) }
}
const MAX_SLOPE = THREE.MathUtils.degToRad(50)
setTimeout(() => go(), 750)
const t = clamp(v, 0.2, 8)
if (player.hp <= 20) warn()
`
    const s = byLabel(scanLiveNumbers(text, 'game.ts').numbers)
    expect(s.get('Rate')?.value).toBe(0.25)
    expect(s.get('Count')?.value).toBe(4)
    expect(s.get('Value cap')).toBeUndefined()
    expect([...s.keys()].some((k) => k.endsWith('cap') && s.get(k)!.value === 12)).toBe(true)
    expect(s.get('Max slope')).toMatchObject({ value: 50, unit: '°' })
    expect(s.get('Delay (setTimeout)')).toMatchObject({ value: 750, unit: 'ms' })
    expect(s.get('T lowest')?.value).toBe(0.2)
    expect(s.get('T highest')?.value).toBe(8)
    expect(s.get('HP limit')?.value).toBe(20)
  })

  it('tells two values of the same name apart', () => {
    const text = `const PLAYER = { speed: 4 }\nconst ENEMY = { speed: 2.5 }\n`
    const labels = scanLiveNumbers(text, 'game.ts').numbers.map((n) => n.label)
    expect(labels).toEqual(['Player speed', 'Enemy speed'])
  })

  it('gives sensible ranges', () => {
    expect(inferRange(7, { label: 'Jump power', raw: '7' })).toEqual({ min: 0, max: 25, step: 0.1 })
    expect(inferRange(0.35, { label: 'Roughness', raw: '0.35' })).toMatchObject({ min: 0, step: 0.01 })
    expect(inferRange(0.8, { label: 'Volume', raw: '0.8' })).toEqual({ min: 0, max: 1, step: 0.01 })
    expect(inferRange(3, { label: 'Lives', raw: '3' }).step).toBe(1)
    expect(inferRange(45, { label: 'Turn angle', raw: '45' })).toMatchObject({ min: 0, max: 360, unit: '°' })
    expect(inferRange(-20, { label: 'Gravity', raw: '-20' }).max).toBe(0)
  })
})

describe('anchors', () => {
  const anchorsOf = (text: string) => new Map(scanLiveNumbers(text, 'behaviors/Hero.ts').numbers.map((n) => [n.label, n.anchor]))

  it('survive edits elsewhere in the file', () => {
    const before = anchorsOf(HERO)
    const edited = HERO
      .replace(`const GRAVITY = -20`, `const GRAVITY = -20\nconst EXTRA = 12 // added by Claude`)
      .replace(`    let vy = 0`, `    const halo = '#00ffcc'\n    let vy = 0`)
      .replace(`light.intensity = 2.5`, `light.intensity = 3.25`)
    const after = anchorsOf(edited)
    for (const label of ['Jump power', 'Gravity', 'Speed', 'Delay (after)', 'Glow', 'Wobble', 'Roughness', 'Trail color', 'Message text']) {
      expect(after.get(label), label).toBe(before.get(label))
    }
  })

  it('are unique within a file', () => {
    const scan = scanLiveNumbers(HERO, 'behaviors/Hero.ts')
    expect(new Set(scan.numbers.map((n) => n.id)).size).toBe(scan.numbers.length)
  })
})

describe('writing a value back', () => {
  const scan = scanLiveNumbers(HERO, 'behaviors/Hero.ts')
  const get = (label: string) => scan.numbers.find((n) => n.label === label)!
  const write = (text: string, label: string, value: number | string | boolean) => {
    const n = get(label)
    return rewriteLiveNumber(text, { file: 'behaviors/Hero.ts', anchor: n.anchor, kind: n.kind, expect: n.value, value, label: n.label, section: n.section })
  }

  it('changes exactly that literal and keeps everything else', () => {
    const r = write(HERO, 'Jump power', 9.5)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.text).toBe(HERO.replace('const JUMP_POWER = 7', 'const JUMP_POWER = 9.5'))
    expect([r.from, r.to]).toEqual(['7', '9.5'])
  })

  it('keeps CRLF line endings, quotes and hex style', () => {
    const crlf = HERO.replace(/\n/g, '\r\n')
    const r = write(crlf, 'Trail color', '#00aabb')
    expect(r.ok && r.text).toBe(crlf.replace(`'#ff8800'`, `'#00aabb'`))
    const g = write(HERO, 'Glow', '#123456')
    expect(g.ok && g.text.includes('new THREE.Color(0x123456)')).toBe(true)
    const t = write(HERO, 'Message text', "Let's go!")
    expect(t.ok && t.text.includes(`game.ui.message('Let\\'s go!')`)).toBe(true)
    const b = write(HERO, 'Show trail', false)
    expect(b.ok && b.text.includes('const SHOW_TRAIL = false')).toBe(true)
  })

  it('writes negative numbers safely', () => {
    const r = write(HERO, 'Gravity', -9.81)
    expect(r.ok && r.text.includes('const GRAVITY = -9.81')).toBe(true)
    const text = 'const A = 10\nconst B = A-4.5\n'
    const s = scanLiveNumbers(text, 'game.ts')
    expect(s.numbers.map((n) => n.label)).toContain('B')
    const n = s.numbers.find((x) => x.label === 'B')!
    const w = rewriteLiveNumber(text, { file: 'game.ts', anchor: n.anchor, kind: 'number', expect: 4.5, value: -2, label: 'B', section: '' })
    expect(w.ok && w.text).toBe('const A = 10\nconst B = A-(-2)\n')
  })

  it('finds the value again after Claude edited the file, by its anchor', () => {
    const edited = `// Claude added a header\n${HERO.replace('const GRAVITY = -20', 'const GRAVITY = -20\nconst FRICTION = 0.9')}`
    const r = write(edited, 'Jump power', 8)
    expect(r.ok && r.text.includes('const JUMP_POWER = 8')).toBe(true)
  })

  it('refuses, with why, when the value changed meanwhile or is gone', () => {
    const changed = write(HERO.replace('const JUMP_POWER = 7', 'const JUMP_POWER = 12'), 'Jump power', 8)
    expect(changed.ok).toBe(false)
    expect(!changed.ok && changed.error).toMatch(/"Jump power" is 12 in the code now/)
    const gone = write(HERO.replace('const JUMP_POWER = 7\n', ''), 'Jump power', 8)
    expect(!gone.ok && gone.error).toMatch(/isn't in behaviors\/Hero.ts anymore/)
    const broken = write(HERO.replace('const GRAVITY = -20', 'const GRAVITY = ('), 'Jump power', 8)
    expect(!broken.ok && broken.error).toMatch(/can't be read as code/)
  })

  it('refuses when the code changed so that two places look the same', () => {
    const text = `function a() { const SPEED = 3; return SPEED }\n`
    const s = scanLiveNumbers(text, 'game.ts')
    const n = s.numbers[0]!
    const twice = `function b() { const SPEED = 3; return SPEED }\nfunction c() { const SPEED = 3; return SPEED }\n`
    const r = rewriteLiveNumber(twice, { file: 'game.ts', anchor: n.anchor, kind: 'number', expect: 3, value: 5, label: n.label, section: '' })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/2 places now look like it/)
  })

  it('formats numbers without float noise', () => {
    expect(literalText({ kind: 'number', raw: '7', step: 0.1 }, 0.1 + 0.2)).toBe('0.3')
    expect(literalText({ kind: 'number', raw: '7', step: 1 }, 12)).toBe('12')
    expect(literalText({ kind: 'number', raw: '7', step: 0.01 }, -0)).toBe('0')
    expect(literalText({ kind: 'color', raw: "'#FFF'", colorStyle: 'hex-short' }, '#aabbcc')).toBe("'#ABC'")
    expect(literalText({ kind: 'color', raw: '"rgb(1, 2, 3)"', colorStyle: 'rgb' }, '#ff0080')).toBe('"rgb(255, 0, 128)"')
    expect(runtimeValue({ kind: 'color', raw: '0xff0000', colorStyle: 'number' }, '#00ff00')).toBe(0x00ff00)
  })
})

// --- the Play transform, bundled for real ------------------------------------------------------------

const temps: string[] = []
afterEach(() => {
  for (const path of temps.splice(0)) rmSync(path, { recursive: true, force: true })
  delete (globalThis as { __foliageLive?: unknown }).__foliageLive
  livePhase.frame = 0
  livePhase.depth = 0
})

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'foliage-live-'))
  temps.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const GAME = `export const SPEED = 4.5
export const CONFIG = { jump: 7, colors: ['#ff0000'] }
export function step(dt: number) {
  const drag = 0.25
  return SPEED * dt - drag
}
export function hello() { return 'Hello there!' === 'x' ? 0 : greet('Hello there!') }
function greet(message: string) { return message }
export function boom() {
  const power = 3
  throw new Error('boom ' + power)
}
`

async function bundle(root: string, live: boolean) {
  const plugin = createLivePlugin({ projectRoot: root, isProjectFile: (p) => resolve(p).startsWith(resolve(root)) })
  const result = await esbuild.build({
    entryPoints: [join(root, 'main.ts')],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'game',
    outfile: join(root, 'out.js'),
    sourcemap: 'external',
    sourcesContent: true,
    metafile: true,
    logLevel: 'silent',
    plugins: live ? [plugin.plugin] : [],
  })
  const js = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text
  const map = JSON.parse(result.outputFiles.find((f) => f.path.endsWith('.map'))!.text) as { sources: string[]; sourcesContent: string[]; mappings: string }
  const inputs = Object.keys(result.metafile.inputs).map((p) => p.replaceAll('\\', '/'))
  return { js, map, info: live ? plugin.info(Buffer.from(js), inputs) : null }
}

interface Game {
  SPEED: number
  CONFIG: { jump: number; colors: string[] }
  step(dt: number): number
  hello(): string
  boom(): never
}
const run = (js: string) => new Function(`${js}; return game`)() as Game

describe('the Play transform', () => {
  it('reads values from the table: unchanged until the editor changes them, then at once', async () => {
    const root = project({ 'main.ts': `export * from './game'\n`, 'game.ts': GAME })
    const { js, info } = await bundle(root, true)
    const table = new LiveTable()
    ;(globalThis as { __foliageLive?: LiveTable }).__foliageLive = table
    const game = run(js)
    expect(game.step(2)).toBe(8.75)
    expect(info!.values).toMatchObject({ 'game.ts#SPEED@n0': 4.5, 'game.ts#CONFIG.jump@n0': 7 })
    livePhase.frame = 5
    game.step(1)
    expect(table.set('game.ts#step.drag@n0', 0.5)).toBe('live')
    expect(game.step(2)).toBe(8.5)
    // A module-level name is assigned in place: every read (and other modules' imports) follow.
    expect(table.set('game.ts#SPEED@n0', 10)).toBe('binding')
    expect(game.SPEED).toBe(10)
    expect(game.step(1)).toBe(9.5)
    table.set('game.ts#CONFIG.jump@n0', 9)
    expect(game.CONFIG.jump).toBe(9)
    table.set('game.ts#CONFIG.colors.[0]@c0', '#00ff00')
    expect(game.CONFIG.colors[0]).toBe('#00ff00')
  })

  it('tells values read while starting from values read as the game plays', async () => {
    const root = project({ 'main.ts': `export * from './game'\n`, 'game.ts': GAME })
    const { js } = await bundle(root, true)
    const table = new LiveTable()
    ;(globalThis as { __foliageLive?: LiveTable }).__foliageLive = table
    const game = run(js)
    livePhase.depth = 1
    game.step(1)
    livePhase.depth = 0
    expect(table.reads('game.ts#step.drag@n0')).toBe('start')
    livePhase.frame = 3
    game.step(1)
    expect(table.reads('game.ts#step.drag@n0')).toBe('live')
    expect(table.reads('game.ts#boom.power@n0')).toBe('unread')
  })

  it('keeps errors pointing at the file as it is on disk', async () => {
    const root = project({ 'main.ts': `export * from './game'\n`, 'game.ts': GAME })
    const { js, map } = await bundle(root, true)
    const index = map.sources.findIndex((s) => s.endsWith('game.ts'))
    expect(map.sourcesContent[index]).toBe(GAME)
    // Where `throw` is in the bundle maps to where it is in game.ts.
    const lines = js.split('\n')
    const line = lines.findIndex((l) => l.includes('throw new Error'))
    const column = lines[line]!.indexOf('throw')
    // (1-based lines and columns.)
    const original = new SourceMapIndex(map).lookup(line + 1, column + 1)
    expect(original?.line).toBe(11)
    expect(original?.column).toBe(GAME.split('\n')[10]!.indexOf('throw') + 1)
    // A column after a replaced literal on its line is right too.
    const powerLine = lines.findIndex((l) => l.includes('power = __flv'))
    const semi = new SourceMapIndex(map).lookup(powerLine + 1, lines[powerLine]!.indexOf('power') + 1)
    expect([semi?.line, semi?.column]).toEqual([10, GAME.split('\n')[9]!.indexOf('power') + 1])
  })

  it('changes nothing for builds without it (exported games) and needs no table', async () => {
    const root = project({ 'main.ts': `export * from './game'\n`, 'game.ts': GAME })
    const plain = await bundle(root, false)
    expect(plain.js).not.toContain('__flv')
    expect(plain.js).not.toContain('__foliageLive')
    // Even a transformed bundle runs without the table (the literal is the fallback).
    const live = await bundle(root, true)
    expect(run(live.js).step(2)).toBe(8.75)
  })

  it('has the same shape when only live values differ', async () => {
    const a = await bundle(project({ 'main.ts': `export * from './game'\n`, 'game.ts': GAME }), true)
    const b = await bundle(project({ 'main.ts': `export * from './game'\n`, 'game.ts': GAME.replace('4.5', '6').replace("'#ff0000'", "'#00ff00'") }), true)
    const c = await bundle(project({ 'main.ts': `export * from './game'\n`, 'game.ts': GAME.replace('- drag', '+ drag') }), true)
    expect(a.js).not.toBe(b.js)
    expect(a.info!.shape).toBe(b.info!.shape)
    expect(a.info!.shape).not.toBe(c.info!.shape)
    expect(liveShape(Buffer.from('x(__flv(1, -2.5))'))).toBe(liveShape(Buffer.from('x(__flv(1, 7))')))
  })

  it('keeps the UTF-8 hash of untouched code and normalizes only live calls within the byte view', () => {
    const code = 'let 名 = __flv2(3, "🌱 café"); console.log("ゲーム", 名)'
    const bytes = Buffer.from('xx' + code + 'xx').subarray(2, -2)
    const normalized = 'let 名 = __flv2(3,_); console.log("ゲーム", 名)'
    expect(liveShape(bytes)).toBe(createHash('sha1').update(normalized).digest('hex'))
    expect(liveShape(Buffer.from(code.replace('ゲーム', '遊び')))).not.toBe(liveShape(bytes))
  })

  it('leaves a file with nothing to tune, or a #! line, as it is', () => {
    const text = '#!/usr/bin/env node\nconst A = 5\n'
    expect(transformLiveNumbers(text, scanLiveNumbers(text, 'a.ts'))).toBeNull()
    expect(transformLiveNumbers('export {}\n', scanLiveNumbers('export {}\n', 'a.ts'))).toBeNull()
    const named = 'const __flv = 1\nconst A = 5\n'
    expect(transformLiveNumbers(named, scanLiveNumbers(named, 'a.ts'))).toBeNull()
  })

  it('the Play entry loads the table before the project code; exports never do', () => {
    const base = { projectName: 'T', mainScene: 'scenes/main.scene.json', behaviorFiles: ['behaviors/A.ts'], entryFile: null }
    const play = generateEntrySource({ ...base, liveNumbers: true })
    expect(play.indexOf('foliage:runtime-live')).toBeGreaterThan(0)
    expect(play.indexOf('foliage:runtime-live')).toBeLessThan(play.indexOf('behaviors/A.ts'))
    expect(generateEntrySource(base)).not.toContain('runtime-live')
    // The export bundler never adds the live plugin.
    const exportBundle = readFileSync(join(import.meta.dirname, '../export/bundle.ts'), 'utf8')
    expect(exportBundle).not.toMatch(/live-numbers|createLivePlugin|liveNumbers: true/)
  })
})

describe('texts', () => {
  it('finds visible texts by their names, whatever their case, and leaves ids alone', () => {
    const text = `const GREETING = 'Ready? Go!'
const winMessage = 'You found every gem!'
const hint_text = 'Press E to open'
const EVENT = 'level-done'
const SPRITE = 'hero.png'
const name = 'Hero'
`
    const found = scanLiveNumbers(text, 'game.ts').numbers.map((n) => [n.label, n.value])
    expect(found).toEqual([['Greeting', 'Ready? Go!'], ['Win message', 'You found every gem!'], ['Hint text', 'Press E to open']])
  })
})

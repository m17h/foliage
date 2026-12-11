import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BlenderInstall } from '../../shared/blender'
import type { ProgramStatus } from '../../shared/connections'
import { isConvertibleModelPath, type ModelConversionsState } from '../../shared/model-convert'
import {
  chooseGlb, emptyConversions, glbCandidates, objMaterialLibraries, parseConversions, planConversion,
  type ConversionManifest, type ConversionRecord, type PlanFs,
} from './convert-plan'
import { placeConverted, projectPlanFs, runConversions, type ConvertJob, type ConvertRunResult } from './convert'
import { ModelConverter, isProjectRelative, needsBlenderMessage } from './converter'
import type { SpawnFn } from './process'

const install: BlenderInstall = { path: 'C:\\Blender\\blender.exe', version: '4.5.3 LTS', parts: [4, 5, 3], source: 'registry' }

let root: string
let work: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-convert-project-'))
  work = await mkdtemp(join(tmpdir(), 'foliage-convert-work-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(work, { recursive: true, force: true })
})

const put = async (rel: string, text: string, mtime?: number) => {
  const file = join(root, ...rel.split('/'))
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, text)
  if (mtime) await utimes(file, mtime / 1000, mtime / 1000)
}
const read = (rel: string) => readFile(join(root, ...rel.split('/')), 'utf8')
const exists = (rel: string) => stat(join(root, ...rel.split('/'))).then(() => true, () => false)

describe('which files', () => {
  it('converts .fbx, .obj and .dae, in any letter case, and nothing else', () => {
    for (const p of ['assets/hero.fbx', 'a/B.FBX', 'tree.obj', 'x/house.dae']) expect(isConvertibleModelPath(p)).toBe(true)
    for (const p of ['hero.glb', 'hero.gltf', 'hero.blend', 'hero.mtl', 'fbx', 'obj/readme.txt']) expect(isConvertibleModelPath(p)).toBe(false)
  })

  it('accepts only project-relative paths', () => {
    expect(isProjectRelative('assets/hero.fbx')).toBe(true)
    for (const p of ['', '../hero.fbx', 'a/../../b.fbx', '/abs/hero.fbx', 'C:/x/hero.fbx', 'a\\b.fbx', 'a//b.fbx']) expect(isProjectRelative(p)).toBe(false)
  })

  it('reads an .obj\'s material libraries next to it, never outside', () => {
    const text = '# made by hand\nmtllib pillar.mtl\nmtllib  ./more mats.mtl \nmtllib ../escape.mtl\nmtllib C:/abs.mtl\nv 0 0 0\n'
    expect(objMaterialLibraries('assets/props/pillar.obj', text)).toEqual(['assets/props/pillar.mtl', 'assets/props/more mats.mtl'])
    expect(objMaterialLibraries('pillar.obj', 'v 1 2 3\n')).toEqual([])
  })
})

describe('output naming', () => {
  it('puts the .glb beside the source, then avoids existing files and other sources\' outputs', async () => {
    expect(glbCandidates('assets/hero.fbx').slice(0, 3)).toEqual(['assets/hero.glb', 'assets/hero.fbx.glb', 'assets/hero.fbx 2.glb'])
    const fs = projectPlanFs(root)
    await put('assets/hero.fbx', 'fbx')
    expect(await chooseGlb('assets/hero.fbx', emptyConversions(), fs)).toBe('assets/hero.glb')
    // A hand-made hero.glb is never replaced.
    await put('assets/hero.glb', 'mine')
    expect(await chooseGlb('assets/hero.fbx', emptyConversions(), fs)).toBe('assets/hero.fbx.glb')
    // hero.obj in the same batch as hero.fbx: different names.
    await rm(join(root, 'assets', 'hero.glb'))
    expect(await chooseGlb('assets/hero.obj', emptyConversions(), fs, new Set(['assets/hero.glb']))).toBe('assets/hero.obj.glb')
    // Recorded for another source (even if deleted since): not reused.
    const m: ConversionManifest = { version: 1, files: { 'assets/hero.fbx': record({ glb: 'assets/hero.glb' }) } }
    expect(await chooseGlb('assets/hero.obj', m, fs)).toBe('assets/hero.obj.glb')
  })
})

function record(patch: Partial<ConversionRecord> = {}): ConversionRecord {
  return { glb: 'a.glb', size: 3, mtimeMs: 1000, hash: 'h', deps: {}, glbSize: 10, glbMtimeMs: 2000, glbHash: 'g', convertedAt: 1, notes: [], facts: null, ...patch }
}

/** A fake project: path -> { size, mtimeMs, hash }. */
function fakeFs(files: Record<string, { size: number; mtimeMs: number; hash: string }>, deps: Record<string, string[]> = {}): PlanFs & { hashed: string[] } {
  const hashed: string[] = []
  return {
    hashed,
    stat: async (rel) => (files[rel] ? { size: files[rel]!.size, mtimeMs: files[rel]!.mtimeMs } : null),
    hash: async (rel) => { hashed.push(rel); return files[rel]?.hash ?? null },
    deps: async (rel) => deps[rel] ?? [],
  }
}

describe('up to date or not', () => {
  const src = { size: 3, mtimeMs: 1000, hash: 'h' }
  const out = { size: 10, mtimeMs: 2000, hash: 'g' }
  const manifest = (patch: Partial<ConversionRecord> = {}): ConversionManifest => ({ version: 1, files: { 'a.fbx': record(patch) } })

  it('converts a new file', async () => {
    const plan = await planConversion('a.fbx', emptyConversions(), fakeFs({ 'a.fbx': src }))
    expect(plan).toMatchObject({ action: 'convert', reason: 'new', glb: 'a.glb', hash: 'h' })
  })

  it('is up to date without reading anything when size and time match', async () => {
    const fs = fakeFs({ 'a.fbx': src, 'a.glb': out })
    expect(await planConversion('a.fbx', manifest(), fs)).toMatchObject({ action: 'up-to-date', refreshed: false })
    expect(fs.hashed).toEqual([])
  })

  it('a touched but unchanged source stays up to date (and remembers the new time)', async () => {
    const fs = fakeFs({ 'a.fbx': { ...src, mtimeMs: 5000 }, 'a.glb': out })
    const plan = await planConversion('a.fbx', manifest(), fs)
    expect(plan).toMatchObject({ action: 'up-to-date', refreshed: true, record: { mtimeMs: 5000 } })
  })

  it('a changed source converts again', async () => {
    const plan = await planConversion('a.fbx', manifest(), fakeFs({ 'a.fbx': { size: 4, mtimeMs: 5000, hash: 'h2' }, 'a.glb': out }))
    expect(plan).toMatchObject({ action: 'convert', reason: 'changed', glb: 'a.glb', hash: 'h2' })
  })

  it('a changed .mtl converts an .obj again', async () => {
    const files = { 'a.obj': src, 'a.glb': out, 'a.mtl': { size: 1, mtimeMs: 1, hash: 'm2' } }
    const m: ConversionManifest = { version: 1, files: { 'a.obj': record({ deps: { 'a.mtl': 'm1' } }) } }
    expect(await planConversion('a.obj', m, fakeFs(files, { 'a.obj': ['a.mtl'] }))).toMatchObject({ action: 'convert', reason: 'changed', deps: { 'a.mtl': 'm2' } })
    const same: ConversionManifest = { version: 1, files: { 'a.obj': record({ deps: { 'a.mtl': 'm2' } }) } }
    expect(await planConversion('a.obj', same, fakeFs(files, { 'a.obj': ['a.mtl'] }))).toMatchObject({ action: 'up-to-date' })
  })

  it('keeps a .glb that was changed by hand, unless forced', async () => {
    const fs = fakeFs({ 'a.fbx': { size: 4, mtimeMs: 5000, hash: 'h2' }, 'a.glb': { size: 99, mtimeMs: 9000, hash: 'edited' } })
    expect(await planConversion('a.fbx', manifest(), fs)).toMatchObject({ action: 'kept', glb: 'a.glb' })
    expect(await planConversion('a.fbx', manifest(), fs, { force: true })).toMatchObject({ action: 'convert', reason: 'forced', glb: 'a.glb' })
  })

  it('a .glb only touched (same content) is still its own', async () => {
    const fs = fakeFs({ 'a.fbx': src, 'a.glb': { ...out, mtimeMs: 7777 } })
    expect(await planConversion('a.fbx', manifest(), fs)).toMatchObject({ action: 'up-to-date' })
  })

  it('reports a removed .glb and a removed source', async () => {
    expect(await planConversion('a.fbx', manifest(), fakeFs({ 'a.fbx': src }))).toMatchObject({ action: 'convert', reason: 'missing-output' })
    expect(await planConversion('a.fbx', manifest(), fakeFs({}))).toMatchObject({ action: 'missing' })
  })

  it('reads damaged or old records as never converted', () => {
    expect(parseConversions(null)).toEqual(emptyConversions())
    expect(parseConversions('{oops')).toEqual(emptyConversions())
    expect(parseConversions(JSON.stringify({ version: 1, files: { 'a.fbx': { glb: 'a.glb', hash: 'h' }, 'b.fbx': { nope: 1 } } })).files)
      .toEqual({ 'a.fbx': { glb: 'a.glb', hash: 'h', deps: {}, notes: [], facts: null } })
  })
})

// --- the Blender run (fake process) ---------------------------------------------------

class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  pid = 4242
  exitCode: number | null = null
  signalCode: string | null = null
  killed = false
  exit(code: number) {
    if (this.exitCode !== null) return
    this.exitCode = code
    this.stdout.end()
    this.stderr.end()
    setImmediate(() => this.emit('close', code, null))
  }
}

function fakeBlender(behave: (config: any) => Promise<number>, calls: { args: string[]; cwd: string }[] = []): SpawnFn {
  return ((_command: string, args: string[], options: any) => {
    const child = new FakeChild()
    calls.push({ args, cwd: options.cwd })
    setImmediate(async () => {
      const config = JSON.parse(await readFile(args[args.indexOf('--') + 1]!, 'utf8'))
      child.stdout.write('Blender 4.5.3 LTS\n')
      child.exit(await behave(config))
    })
    return child as unknown as ChildProcess
  }) as SpawnFn
}

const facts = { size: [0.5, 1.8, 0.3], base: 0, triangles: 12, meshes: 1, materials: 1, textures: 0, bones: 2, clips: [{ name: 'Walk', seconds: 1 }] }

/** Converts every job: writes "GLB:<source>" as the result, or fails sources containing "broken". */
const workingBlender = (calls?: { args: string[]; cwd: string }[]) => fakeBlender(async (config) => {
  const results = []
  for (const job of config.jobs) {
    if (/broken/.test(job.source)) { results.push({ id: job.id, ok: false, error: 'FBX version 5800 is not supported' }); continue }
    await writeFile(job.target, `GLB:${await readFile(job.source, 'utf8')}`)
    results.push({ id: job.id, ok: true, facts, notes: job.ext === '.obj' ? ['It was 180 units across, so it was read as centimeters.'] : [] })
  }
  await writeFile(config.report, JSON.stringify({ blender: '4.5.3 LTS', results }))
  return 0
}, calls)

describe('a conversion run', () => {
  it('starts Blender headless with the converter, one job per file, outputs in the run folder', async () => {
    await put('assets/hero.fbx', 'hero')
    await put('assets/props/rock.obj', 'rock')
    await put('assets/broken.fbx', 'x')
    const calls: { args: string[]; cwd: string }[] = []
    const jobs: ConvertJob[] = [
      { id: 'assets/hero.fbx', source: 'assets/hero.fbx', glb: 'assets/hero.glb' },
      { id: 'assets/props/rock.obj', source: 'assets/props/rock.obj', glb: 'assets/props/rock.glb' },
      { id: 'assets/broken.fbx', source: 'assets/broken.fbx', glb: 'assets/broken.glb' },
    ]
    const run = await runConversions(jobs, { install, projectDir: root, workRoot: work, spawnFn: workingBlender(calls) })
    expect(run.launchFailed).toBe(false)
    expect(run.results.map((r) => [r.id, r.ok])).toEqual([['assets/hero.fbx', true], ['assets/props/rock.obj', true], ['assets/broken.fbx', false]])
    expect(run.results[0]!.facts).toEqual({ size: [0.5, 1.8, 0.3], triangles: 12, bones: 2, clips: [{ name: 'Walk', seconds: 1 }], materials: 1, textures: 0 })
    expect(run.results[1]!.notes[0]).toMatch(/centimeters/)
    expect(run.results[2]!.error).toBe('FBX version 5800 is not supported')
    expect(run.results[0]!.file!.startsWith(run.runDir)).toBe(true)
    expect(await readFile(run.results[0]!.file!, 'utf8')).toBe('GLB:hero')
    // Nothing was written into the project by the run itself.
    expect(await exists('assets/hero.glb')).toBe(false)
    const args = calls[0]!.args
    expect(args.slice(0, 5)).toEqual(['--background', '--factory-startup', '--offline-mode', '--disable-autoexec', '-noaudio'])
    expect(args[args.indexOf('--python') + 1]).toMatch(/convert\.py$/)
  })

  it('a Blender that stops early fails every file with the reason', async () => {
    await put('a.fbx', 'a')
    const run = await runConversions([{ id: 'a.fbx', source: 'a.fbx', glb: 'a.glb' }], { install, projectDir: root, workRoot: work, spawnFn: fakeBlender(async () => 1) })
    expect(run.results[0]).toMatchObject({ ok: false })
    expect(run.results[0]!.error).toMatch(/stopped before it finished \(exit code 1\)/)
  })

  it('moves a result into the project, never over a file that appeared meanwhile', async () => {
    const file = join(work, 'r.glb')
    await writeFile(file, 'NEW')
    await placeConverted(file, root, 'assets/hero.glb', false)
    expect(await read('assets/hero.glb')).toBe('NEW')
    await writeFile(file, 'NEWER')
    await expect(placeConverted(file, root, 'assets/hero.glb', false)).rejects.toThrow(/appeared meanwhile/)
    expect(await read('assets/hero.glb')).toBe('NEW')
    await placeConverted(file, root, 'assets/hero.glb', true)
    expect(await read('assets/hero.glb')).toBe('NEWER')
    await expect(placeConverted(file, root, '../outside.glb', false)).rejects.toThrow(/outside the project/)
  })
})

// --- the background service -------------------------------------------------------------

const found = (): ProgramStatus => ({ id: 'blender', state: 'found', install, problem: null, choice: null, candidates: [], enabled: true, askBeforeRunning: false, checkedAt: 1 })
const missing = (): ProgramStatus => ({ ...found(), state: 'not-found', install: null, problem: 'Blender isn’t installed.' })

function converter(options: { blender?: () => ProgramStatus; spawn?: SpawnFn; sources?: string[] } = {}) {
  let status = options.blender ?? found
  const runs: ConvertJob[][] = []
  const states: ModelConversionsState[] = []
  const c = new ModelConverter({
    blender: async () => status(),
    run: async (jobs, projectDir, inst, signal): Promise<ConvertRunResult> => {
      runs.push(jobs)
      return runConversions(jobs, { install: inst, projectDir, workRoot: work, signal, spawnFn: options.spawn ?? workingBlender() })
    },
    place: placeConverted,
    planFs: projectPlanFs,
    readManifest: (dir) => readFile(join(dir, '.foliage', 'model-conversions.json'), 'utf8').catch(() => null),
    writeManifest: async (dir, text) => { await mkdir(join(dir, '.foliage'), { recursive: true }); await writeFile(join(dir, '.foliage', 'model-conversions.json'), text) },
    listSources: async () => (options.sources ?? ['assets/hero.fbx', 'assets/pillar.obj', 'assets/hero.glb', 'notes.txt']).filter(isConvertibleModelPath),
    disposeRun: (dir) => rm(dir, { recursive: true, force: true }),
    onChange: (s) => states.push(s),
    debounceMs: 5,
  })
  return { c, runs, states, setBlender: (fn: () => ProgramStatus) => { status = fn } }
}

describe('converting in the background', () => {
  it('converts files of a project when it opens, and not again when it is reopened unchanged', async () => {
    await put('assets/hero.fbx', 'hero', 1_700_000_000_000)
    await put('assets/pillar.obj', 'mtllib pillar.mtl\nv 0 0 0\n', 1_700_000_000_000)
    await put('assets/pillar.mtl', 'newmtl Stone\n')
    const { c, runs, states } = converter()
    await c.open(root)
    await c.idle()
    expect(runs.length).toBe(1)
    expect(await read('assets/hero.glb')).toBe('GLB:hero')
    expect(await read('assets/pillar.glb')).toMatch(/^GLB:mtllib/)
    expect(c.get('assets/hero.fbx')).toMatchObject({ state: 'done', glb: 'assets/hero.glb', message: 'Converted to hero.glb (1 animation).' })
    expect(c.get('assets/pillar.obj')!.notes[0]).toMatch(/centimeters/)
    expect(states.some((s) => s.items.some((i) => i.state === 'converting'))).toBe(true)
    const saved = JSON.parse(await readFile(join(root, '.foliage', 'model-conversions.json'), 'utf8'))
    expect(saved.files['assets/pillar.obj'].deps).toHaveProperty(['assets/pillar.mtl'])

    const again = converter()
    await again.c.open(root)
    await again.c.idle()
    expect(again.runs.length).toBe(0)
    expect(again.c.get('assets/hero.fbx')).toMatchObject({ state: 'done', glb: 'assets/hero.glb' })
  })

  it('converts a file that is added or changed, replacing its own earlier .glb', async () => {
    const { c, runs } = converter()
    await c.open(root)
    await c.idle()
    expect(runs.length).toBe(0)
    await put('assets/hero.fbx', 'v1')
    c.fileChanged({ path: 'assets/hero.fbx', kind: 'added', isDirectory: false })
    await c.idle()
    expect(await read('assets/hero.glb')).toBe('GLB:v1')
    await put('assets/hero.fbx', 'v2 is longer', Date.now() + 5000)
    c.fileChanged({ path: 'assets/hero.fbx', kind: 'changed', isDirectory: false })
    await c.idle()
    expect(await read('assets/hero.glb')).toBe('GLB:v2 is longer')
    expect(runs.length).toBe(2)
  })

  it('a project opened without any model files still converts one added later, and on request', async () => {
    // (It used to stay stuck: the empty first round finished before it was stored, so nothing ran again.)
    const { c } = converter({ sources: [] })
    await c.open(root)
    await put('assets/hero.fbx', 'later')
    c.fileChanged({ path: 'assets/hero.fbx', kind: 'added', isDirectory: false })
    await c.idle()
    expect(await read('assets/hero.glb')).toBe('GLB:later')
    expect(await c.convert('assets/hero.fbx')).toMatchObject({ state: 'done' })
  })

  it('never overwrites a .glb that was there first or changed by hand; "Convert again" does', async () => {
    await put('assets/hero.glb', 'hand made')
    await put('assets/hero.fbx', 'hero')
    const { c } = converter()
    await c.open(root)
    await c.idle()
    expect(await read('assets/hero.glb')).toBe('hand made')
    expect(c.get('assets/hero.fbx')).toMatchObject({ state: 'done', glb: 'assets/hero.fbx.glb' })
    // Edited by hand after converting: kept.
    await put('assets/hero.fbx.glb', 'edited in Blender by the user')
    await put('assets/hero.fbx', 'hero v2', Date.now() + 5000)
    c.fileChanged({ path: 'assets/hero.fbx', kind: 'changed', isDirectory: false })
    await c.idle()
    expect(c.get('assets/hero.fbx')).toMatchObject({ state: 'kept' })
    expect(await read('assets/hero.fbx.glb')).toBe('edited in Blender by the user')
    const forced = await c.convert('assets/hero.fbx', { force: true })
    expect(forced).toMatchObject({ state: 'done', glb: 'assets/hero.fbx.glb' })
    expect(await read('assets/hero.fbx.glb')).toBe('GLB:hero v2')
  })

  it('does not make a deleted .glb again by itself, but does on request', async () => {
    await put('assets/hero.fbx', 'hero')
    const { c, runs } = converter()
    await c.open(root)
    await c.idle()
    await rm(join(root, 'assets', 'hero.glb'))
    c.fileChanged({ path: 'assets/hero.glb', kind: 'removed', isDirectory: false })
    await c.idle()
    expect(runs.length).toBe(1)
    expect(c.get('assets/hero.fbx')).toMatchObject({ state: 'not-converted' })
    expect(await c.convert('assets/hero.fbx')).toMatchObject({ state: 'done' })
    expect(await exists('assets/hero.glb')).toBe(true)
  })

  it('without Blender, says so in plain words; once Blender is found, waiting files convert', async () => {
    await put('assets/hero.fbx', 'hero')
    const { c, runs, states, setBlender } = converter({ blender: missing })
    await c.open(root)
    await c.idle()
    expect(runs.length).toBe(0)
    const item = c.get('assets/hero.fbx')!
    expect(item.state).toBe('needs-blender')
    expect(item.message).toMatch(/^FBX models need Blender .*Settings → 3D tools/)
    // Where Foliage has its own copy, the file says it waits for that download instead.
    expect(needsBlenderMessage('assets/hero.fbx', { state: 'absent', version: '5.2.5 LTS', downloadBytes: 405_726_688, receivedBytes: 0, diskBytes: 1, error: null }))
      .toBe('Needs Foliage’s 3D tools to become a .glb (one download, about 390 MB); it converts by itself once they’re ready.')
    expect(states.at(-1)!.blenderReady).toBe(false)
    const asked = await c.convert('assets/hero.fbx')
    expect(asked.state).toBe('needs-blender')
    setBlender(found)
    await c.blenderChanged()
    await c.idle()
    expect(c.get('assets/hero.fbx')).toMatchObject({ state: 'done', glb: 'assets/hero.glb' })
    expect(states.at(-1)!.blenderReady).toBe(true)
  })

  it('reports a file Blender can\'t read, and forgets a removed source (its .glb stays)', async () => {
    await put('assets/broken.fbx', 'x')
    const { c } = converter()
    await c.open(root)
    const r = await c.convert('assets/broken.fbx')
    expect(r).toMatchObject({ state: 'failed' })
    expect(r.message).toBe('Couldn\'t convert it: FBX version 5800 is not supported')
    await put('assets/hero.fbx', 'hero')
    await c.convert('assets/hero.fbx')
    await rm(join(root, 'assets', 'hero.fbx'))
    c.fileChanged({ path: 'assets/hero.fbx', kind: 'removed', isDirectory: false })
    expect(c.get('assets/hero.fbx')).toBeNull()
    expect(await exists('assets/hero.glb')).toBe(true)
  })

  it('refuses paths outside the project and other file types', async () => {
    const { c } = converter()
    await c.open(root)
    expect((await c.convert('../x.fbx')).message).toMatch(/inside the project/)
    expect((await c.convert('hero.glb')).message).toMatch(/not an FBX, OBJ or Collada/)
  })
})

describe('one Blender at a time', () => {
  it('runs agent runs and conversions one after another, even when one fails', async () => {
    const { oneBlenderAtATime } = await import('./lock')
    const log: string[] = []
    const job = (name: string, ms: number, fail = false) => oneBlenderAtATime(async () => {
      log.push(`start ${name}`)
      await new Promise((r) => setTimeout(r, ms))
      log.push(`end ${name}`)
      if (fail) throw new Error(name)
      return name
    })
    const results = await Promise.allSettled([job('convert', 20, true), job('agent run', 5), job('convert 2', 1)])
    expect(log).toEqual(['start convert', 'end convert', 'start agent run', 'end agent run', 'start convert 2', 'end convert 2'])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
  })
})

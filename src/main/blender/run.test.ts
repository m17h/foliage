import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { blenderArgs, blenderEnv } from './command'
import { formatScriptError, scriptLog, SCRIPT_END, SCRIPT_START } from './output'
import { classifyChanges, diffSnapshots, MANIFEST_PATH, readManifest, replaceableOutputs, updateRecord } from './outputs'
import { runProcess, type SpawnFn } from './process'
import { disposeRun, runBlender } from './run'
import type { BlenderInstall } from '../../shared/blender'
import { LEGACY } from '../../shared/naming'

const install: BlenderInstall = { path: 'C:\\Blender\\blender.exe', version: '4.5.3 LTS', parts: [4, 5, 3], source: 'registry' }

/** A child process that does what `behave` says, then exits. */
function fakeSpawn(behave: (config: any, child: FakeChild) => Promise<void> | void, calls: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] = []): SpawnFn {
  return ((_command: string, args: string[], options: any) => {
    const child = new FakeChild()
    calls.push({ args, env: options.env, cwd: options.cwd })
    setImmediate(async () => {
      const config = JSON.parse(await readFile(args[args.indexOf('--') + 1]!, 'utf8'))
      await behave(config, child)
    })
    return child as unknown as ChildProcess
  }) as SpawnFn
}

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

async function report(config: any, patch: Record<string, unknown>) {
  const now = Date.now()
  await writeFile(config.report, JSON.stringify({ startedAt: now, scriptStartedAt: now, scriptEndedAt: now + 5, endedAt: now + 10, error: null, exports: [], saved: [], warnings: [], blocked: [], models: [], previewError: null, blender: '4.5.3 LTS', ...patch }))
}

let root: string
let work: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-blender-project-'))
  work = await mkdtemp(join(tmpdir(), 'foliage-blender-work-'))
  await writeFile(join(root, 'foliage.project.json'), '{}')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(work, { recursive: true, force: true })
})

describe('command and environment', () => {
  it('runs headless with factory settings, offline, no autoexec, an empty profile and a clean Python', () => {
    const paths = { runDir: 'R', profileDir: 'P', bootstrap: 'R/lib/bootstrap.py', config: 'R/run.json' }
    expect(blenderArgs(paths)).toEqual(['--background', '--factory-startup', '--offline-mode', '--disable-autoexec', '-noaudio', '--python-exit-code', '3', '--python', 'R/lib/bootstrap.py', '--', 'R/run.json'])
    const env = blenderEnv({ PATH: 'x', PYTHONPATH: 'evil', PYTHONHOME: 'h', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', BLENDER_USER_SCRIPTS: 'mine', SystemRoot: 'C:\\Windows' }, paths)
    expect(env).toMatchObject({ PATH: 'x', SystemRoot: 'C:\\Windows', PYTHONNOUSERSITE: '1', BLENDER_USER_SCRIPTS: join('P', 'scripts'), BLENDER_USER_CONFIG: join('P', 'config'), TEMP: join('R', 'tmp') })
    for (const key of ['PYTHONPATH', 'PYTHONHOME', 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) expect(env).not.toHaveProperty(key)
  })
})

describe('output', () => {
  it('keeps the script output, drops Blender noise, collapses repeats', () => {
    const stdout = ['Blender 4.5.3 LTS (hash 67807e1800cc built 2025-09-09)', 'Read prefs: x', SCRIPT_START, 'hello', 'step', 'step', 'step',
      '16:22:10 | INFO: Starting glTF 2.0 export', 'INFO Draco mesh compression is available, use library at C:\\x.dll', 'Exported assets/models/a.glb', SCRIPT_END,
      'Fra:1 Mem:12M | Rendering', 'Warning: something odd', 'Blender quit'].join('\r\n')
    expect(scriptLog(stdout, '')).toBe('hello\nstep  (×3)\nExported assets/models/a.glb\nWarning: something odd')
    expect(scriptLog('', 'x'.repeat(10_000), 500).length).toBeLessThan(600)
  })
  it('names the script line and the call chain', () => {
    const text = formatScriptError({ type: 'NameError', message: "name 'wod' is not defined", line: 3, code: 'foliage.box("a", material=wod)',
      frames: [{ file: 'assets/models/a.blender.py', line: 7, func: 'build', code: 'part()' }, { file: 'assets/models/a.blender.py', line: 3, func: 'part', code: 'foliage.box("a", material=wod)' }] }, 'a.blender.py')
    expect(text).toMatch(/^Line 3 of a\.blender\.py: NameError: name 'wod' is not defined\n {2}3 \| foliage\.box/)
    expect(text).toMatch(/a\.blender\.py line 7 in build: part\(\)/)
    const syntax = formatScriptError({ type: 'SyntaxError', message: "'(' was never closed", line: 2, code: 'foliage.box((1, 2', column: 8, frames: [] }, 'a.blender.py')
    expect(syntax).toContain('       ^')
  })
})

describe('outputs and the replace-only-own-files rule', () => {
  it('replaces only unchanged files the same script made, never others', async () => {
    await mkdir(join(root, 'assets/models'), { recursive: true })
    await writeFile(join(root, 'assets/models/sword.glb'), 'v1')
    await writeFile(join(root, 'assets/models/shield.glb'), 'theirs')
    let manifest = await readManifest(root)
    manifest = await updateRecord(root, manifest, 'assets/models/sword.blender.py', ['assets/models/sword.glb', 'assets/models/sword.blender.py'], [])
    expect(Object.keys(manifest.scripts['assets/models/sword.blender.py']!.outputs)).toEqual(['assets/models/sword.glb'])
    expect(await replaceableOutputs(root, manifest, 'assets/models/sword.blender.py')).toEqual(['assets/models/sword.glb'])
    expect(await replaceableOutputs(root, manifest, 'assets/models/shield.blender.py')).toEqual([])
    // Someone edited the file since: no longer replaceable.
    await writeFile(join(root, 'assets/models/sword.glb'), 'edited by hand')
    expect(await replaceableOutputs(root, manifest, 'assets/models/sword.blender.py')).toEqual([])
  })
  it('reads the record of a project not yet migrated from before the rename to Foliage (.agentic/blender.json)', async () => {
    await mkdir(join(root, LEGACY.projectDataDir), { recursive: true })
    const record = { version: 1, scripts: { 'assets/models/old.blender.py': { outputs: { 'assets/models/old.glb': 'abc' }, at: 1 } } }
    await writeFile(join(root, LEGACY.projectDataDir, 'blender.json'), JSON.stringify(record))
    expect(await readManifest(root)).toEqual(record)
    expect(MANIFEST_PATH).toBe('.foliage/blender.json')
  })
  it('sorts changes into produced, unexpected and removed', () => {
    const before = new Map([['a.glb', { size: 1, mtimeMs: 1 }], ['b.png', { size: 1, mtimeMs: 1 }], ['s.blender.py', { size: 1, mtimeMs: 1 }], ['gone.txt', { size: 1, mtimeMs: 1 }]])
    const after = new Map([['a.glb', { size: 2, mtimeMs: 2 }], ['b.png', { size: 1, mtimeMs: 3 }], ['s.blender.py', { size: 9, mtimeMs: 9 }], ['new.glb', { size: 1, mtimeMs: 1 }]])
    expect(classifyChanges(diffSnapshots(before, after), 's.blender.py', ['a.glb'])).toEqual({ produced: ['a.glb', 'new.glb'], unexpected: ['b.png'], removed: ['gone.txt'] })
  })
})

describe('process: time limit and cancellation', () => {
  it('kills the whole tree when the time limit passes', async () => {
    const killed: number[] = []
    const child = new FakeChild()
    const result = await runProcess('blender', [], { cwd: root, env: {}, timeoutMs: 30, spawnFn: (() => child) as unknown as SpawnFn,
      killTreeFn: async (c) => { killed.push(c.pid!); (c as unknown as FakeChild).exit(1) } })
    expect(result).toMatchObject({ stopped: 'timeout', exitCode: 1 })
    expect(killed).toEqual([4242])
  })
  it('kills the whole tree when cancelled', async () => {
    const controller = new AbortController()
    const child = new FakeChild()
    let killed = 0
    const pending = runProcess('blender', [], { cwd: root, env: {}, timeoutMs: 60_000, signal: controller.signal, spawnFn: (() => child) as unknown as SpawnFn,
      killTreeFn: async (c) => { killed++; (c as unknown as FakeChild).exit(1) } })
    child.stdout.write('working\n')
    setTimeout(() => controller.abort(), 10)
    expect(await pending).toMatchObject({ stopped: 'cancelled', stdout: 'working\n' })
    expect(killed).toBe(1)
  })
  it('reports a program that cannot start', async () => {
    const child = new FakeChild()
    const pending = runProcess('nope', [], { cwd: root, env: {}, timeoutMs: 1000, spawnFn: (() => child) as unknown as SpawnFn })
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn nope ENOENT'), { code: 'ENOENT' })))
    expect(await pending).toMatchObject({ spawnError: 'spawn nope ENOENT', stopped: null })
  })
})

describe('runBlender', () => {
  const deps = (spawnFn: SpawnFn) => ({ install, projectDir: root, workRoot: work, spawnFn, killTreeFn: async (c: ChildProcess) => { (c as unknown as FakeChild).exit(1) } })

  it('saves the script, runs it in the project, reports created then replaced files', async () => {
    const calls: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] = []
    const spawnFn = fakeSpawn(async (config, child) => {
      expect(config).toMatchObject({ scriptRel: 'assets/models/crate.blender.py', stem: 'crate', previews: true, protected: ['foliage.project.json', LEGACY.manifestFile, '.foliage', LEGACY.projectDataDir, '.git'] })
      await mkdir(join(root, 'assets/models'), { recursive: true })
      await writeFile(join(root, 'assets/models/crate.glb'), `glb ${Math.random()}`)
      await report(config, { exports: [{ path: 'assets/models/crate.glb', file: join(root, 'assets/models/crate.glb') }], replaceable: config.replaceable })
      child.stdout.write(`${SCRIPT_START}\nbuilt\n${SCRIPT_END}\n`)
      child.exit(0)
    }, calls)
    const first = await runBlender({ purpose: 'Make crate', scriptPath: 'assets/models/crate.blender.py', script: 'foliage.box()' }, deps(spawnFn))
    expect(first).toMatchObject({ ok: true, summary: 'Made assets/models/crate.glb.', files: { created: ['assets/models/crate.glb'], replaced: [] }, log: 'built' })
    expect(await readFile(join(root, 'assets/models/crate.blender.py'), 'utf8')).toBe('foliage.box()\n')
    expect(calls[0]!.cwd).toBe(root)
    const manifest = JSON.parse(await readFile(join(root, MANIFEST_PATH), 'utf8'))
    expect(Object.keys(manifest.scripts['assets/models/crate.blender.py'].outputs)).toEqual(['assets/models/crate.glb'])
    // Re-run (edited file, no script): replaces its own model instead of making "crate 2.glb".
    await writeFile(join(root, 'assets/models/crate.blender.py'), 'foliage.box(size=2)\n')
    const second = await runBlender({ purpose: 'Bigger', scriptPath: 'assets/models/crate.blender.py' }, deps(spawnFn))
    expect(second).toMatchObject({ ok: true, files: { created: [], replaced: ['assets/models/crate.glb'] }, summary: expect.stringMatching(/replacing the previous version/) })
    await disposeRun(second)
  })

  it('refuses paths outside the project and scripts it did not write', async () => {
    const never = fakeSpawn(() => { throw new Error('must not run') })
    expect(await runBlender({ purpose: 'x', scriptPath: '../evil.blender.py', script: 'x' }, deps(never))).toMatchObject({ ok: false, error: expect.stringMatching(/inside the project/) })
    expect(await runBlender({ purpose: 'x', scriptPath: 'C:\\temp\\evil.blender.py', script: 'x' }, deps(never))).toMatchObject({ ok: false, error: expect.stringMatching(/inside the project/) })
    expect(await runBlender({ purpose: 'x', scriptPath: 'assets/a.txt', script: 'x' }, deps(never))).toMatchObject({ ok: false, error: expect.stringMatching(/\.blender\.py/) })
    await writeFile(join(root, 'tool.blender.py'), '# hand-written')
    expect(await runBlender({ purpose: 'x', scriptPath: 'tool.blender.py', script: 'x' }, deps(never))).toMatchObject({ ok: false, error: expect.stringMatching(/wasn't written by a Blender run/) })
    expect(await readFile(join(root, 'tool.blender.py'), 'utf8')).toBe('# hand-written')
    expect(await runBlender({ purpose: 'x', scriptPath: 'missing.blender.py' }, deps(never))).toMatchObject({ ok: false, error: expect.stringMatching(/doesn't exist/) })
  })

  it('turns a Python error into the script line, and reports a timeout and a crash', async () => {
    const failing = fakeSpawn(async (config, child) => {
      await report(config, { error: { type: 'ZeroDivisionError', message: 'division by zero', line: 2, code: 'x = 1 / 0', frames: [] } })
      child.exit(0)
    })
    const error = await runBlender({ purpose: 'x', scriptPath: 'a.blender.py', script: 'y = 1\nx = 1 / 0' }, deps(failing))
    expect(error).toMatchObject({ ok: false, summary: 'Line 2 of a.blender.py: ZeroDivisionError: division by zero' })

    const hanging = fakeSpawn(() => undefined)
    const slow = await runBlender({ purpose: 'x', scriptPath: 'a.blender.py', timeoutSeconds: 5 }, { ...deps(hanging), now: Date.now })
    // timeoutSeconds is clamped to at least 5 s; the fake never exits, so the limit kills it.
    expect(slow).toMatchObject({ ok: false, stopped: 'timeout', error: expect.stringMatching(/time limit/) })

    const crash = fakeSpawn((_config, child) => { child.stderr.write('Segmentation fault\n'); child.exit(139) })
    expect(await runBlender({ purpose: 'x', scriptPath: 'a.blender.py' }, deps(crash))).toMatchObject({ ok: false, error: expect.stringMatching(/stopped before the script finished \(exit code 139\)[\s\S]*Segmentation fault/) })
  }, 15_000)

  it('warns about files changed that the script did not make', async () => {
    await writeFile(join(root, 'notes.txt'), 'mine')
    const sneaky = fakeSpawn(async (config, child) => {
      await writeFile(join(root, 'notes.txt'), 'overwritten by C code')
      await report(config, {})
      child.exit(0)
    })
    const result = await runBlender({ purpose: 'x', scriptPath: 'a.blender.py', script: 'pass' }, deps(sneaky))
    expect(result.files.unexpected).toEqual(['notes.txt'])
    expect(result.warnings.join(' ')).toMatch(/changed although this script did not make them/)
  })
})

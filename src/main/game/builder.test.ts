import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BuildResult } from '@shared/play'
import { BuildQueue, createEsbuildRunner, createPlayRunner, isCodeChange, type BuildRunner, type RawBuild } from './builder'
import { PlayRuntimeCache } from './play-cache'
import { SourceMapIndex } from './sourcemap'
import type { EnginePaths } from './engine-paths'
import { classifyImporter, gamePlugin, isEnginePackage, isInside, packageName } from './resolve'

const repo = resolve(import.meta.dirname, '../../..')
const temps: string[] = []
function dir(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'foliage-build-'))
  temps.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}
afterEach(() => {
  vi.useRealTimers()
  for (const path of temps.splice(0)) rmSync(path, { recursive: true, force: true })
})

/** A tiny engine runtime next to the repository's real shared folder and packages. */
function engine(): EnginePaths {
  const runtimeDir = dir({
    'boot.ts': `import { GAME_CHANNEL } from '@shared/play'\nexport function boot(options: unknown) { (globalThis as any).booted = [GAME_CHANNEL, options] }\n`,
    'index.ts': `export const defineBehavior = <T>(definition: T): T => definition\n`,
    'edit/host.ts': `export function createEditHost() { return 'edit host' }\n`,
  })
  return { runtimeDir, sharedDir: join(repo, 'src', 'shared'), nodeModulesDir: join(repo, 'node_modules') }
}

async function build(files: Record<string, string>) {
  const projectRoot = dir(files)
  const runner = createEsbuildRunner({ projectRoot, projectName: 'Test', mainScene: 'scenes/main.scene.json', engine: engine() })
  try {
    const raw = await runner.run()
    return { projectRoot, result: { ...raw, js: raw.js && new TextDecoder().decode(raw.js) } }
  } finally {
    await runner.dispose()
  }
}

describe('resolution rules', () => {
  it('names packages of bare specifiers only', () => {
    expect(packageName('three')).toBe('three')
    expect(packageName('three/addons/controls/OrbitControls.js')).toBe('three')
    expect(packageName('@dimforge/rapier3d-compat')).toBe('@dimforge/rapier3d-compat')
    expect(packageName('@scope')).toBeNull()
    for (const path of ['./a', '../b', '/abs', 'C:\\x', 'C:/x', 'https://cdn/x.js', 'data:text/javascript,1']) expect(packageName(path)).toBeNull()
    expect(isEnginePackage('three/addons/x.js')).toBe(true)
    expect(isEnginePackage('zod')).toBe(true)
    expect(isEnginePackage('lodash')).toBe(false)
  })

  it('classifies importers and checks containment', () => {
    const paths = { runtimeDir: '/e/runtime', sharedDir: '/e/shared', nodeModulesDir: '/e/node_modules' }
    const ctx = { projectRoot: '/p', engine: paths }
    expect(classifyImporter('/p/behaviors/a.ts', 'file', ctx)).toBe('project')
    expect(classifyImporter('/e/runtime/boot.ts', 'file', ctx)).toBe('engine')
    expect(classifyImporter('/e/node_modules/three/build/three.module.js', 'file', ctx)).toBe('engine')
    expect(classifyImporter('entry', 'foliage', ctx)).toBe('project')
    expect(classifyImporter('/elsewhere/x.ts', 'file', ctx)).toBe('other')
    expect(isInside('/p', '/p')).toBe(true)
    expect(isInside('/p', '/p2/x')).toBe(false)
    expect(isInside('/p', '/p/../q')).toBe(false)
  })
})

describe('Play runtime reuse', () => {
  function play(code: string) {
    const projectRoot = dir({ 'behaviors/Player.ts': code })
    const paths = engine()
    writeFileSync(join(paths.runtimeDir, 'live.ts'), 'globalThis.__foliageLive = { file: () => (_i, value) => value }')
    writeFileSync(join(paths.runtimeDir, 'boot.ts'), `
      import { Vector3 } from "three"
      export async function boot({ modules, loadEditHost }) {
        if (globalThis.edit) throw new Error("Edit host loaded too early")
        const player = modules[0].exports.default
        const edit = await loadEditHost()
        console.log(JSON.stringify([player.speed, player.position instanceof Vector3, edit.createEditHost()]))
      }
    `)
    writeFileSync(join(paths.runtimeDir, 'edit/host.ts'), `globalThis.edit = true; export function createEditHost() { return 'ready' }`)
    const runner = createPlayRunner({ projectRoot, projectName: 'Test', mainScene: 'main', engine: paths })
    return { projectRoot, runner }
  }

  it('rebuilds just the project, retaining live values, the shared Three module and lazy edit host', async () => {
    const code = (speed: number) => `import { defineBehavior } from 'engine'
      import { Vector3 } from 'three'
      const speed = ${speed}
      export default defineBehavior({ speed, position: new Vector3() })`
    const { runner, projectRoot } = play(code(7))
    try {
      const first = await runner.run()
      expect(first.errors).toEqual([])
      expect(first.runtime?.size).toBeGreaterThan(1)
      writeFileSync(join(projectRoot, 'behaviors/Player.ts'), code(9))
      const next = await runner.run()
      expect(next.runtime).toBe(first.runtime)
      expect(Object.values(next.live!.values)).toContain(9)
      expect(next.live?.shape).toBe(first.live?.shape)
      expect(next.inputs).toEqual(['behaviors/Player.ts'])
      expect(JSON.parse(new TextDecoder().decode(next.map!)).sources).toContain('behaviors/Player.ts')
      const out = dir({ 'package.json': '{"type":"module"}' })
      for (const [name, file] of next.runtime!) {
        expect(name).toMatch(/^play-(core|three|chunk)-[A-Z0-9]{8}\.js$/)
        if (name.startsWith('play-core-')) {
          const text = await file.bytes.text()
          const before = text.slice(0, text.indexOf('Edit host loaded too early')).split('\n')
          const index = new SourceMapIndex(JSON.parse(new TextDecoder().decode(file.map)))
          const position = index.lookup(before.length, before.at(-1)!.length + 1)!
          expect(index.sources[position.source]).toMatch(/boot\.ts$/)
          expect(position.line).toBe(4)
        }
        writeFileSync(join(out, name), new Uint8Array(await file.bytes.arrayBuffer()))
      }
      writeFileSync(join(out, 'game.js'), next.js!)
      const stdout = execFileSync(process.execPath, ['game.js'], { cwd: out, encoding: 'utf8', windowsHide: true })
      expect(JSON.parse(stdout)).toEqual([9, true, 'ready'])
    } finally {
      await runner.dispose()
    }
  })

  it.runIf(process.platform === 'win32' || process.platform === 'darwin')('shares only engine files across projects and invalidates after engine edits', async () => {
    const paths = engine()
    writeFileSync(join(paths.runtimeDir, 'live.ts'), 'export {}')
    const cache = new PlayRuntimeCache()
    const open = (code: string) => createPlayRunner({
      projectRoot: dir({ 'game.ts': code }), projectName: 'Test', mainScene: 'main', engine: paths,
    }, cache)
    const first = open('console.log("only-player-one")')
    const second = open('console.log("only-player-two")')
    const fallback = open("import {OrbitControls} from 'three/addons/controls/OrbitControls.js'; console.log(OrbitControls)")
    const fresh = open('console.log("third")')
    try {
      const [a, b] = await Promise.all([first.run(), second.run()])
      expect(a.runtime).toBeDefined()
      expect(a.runtime).toBe(b.runtime)
      const source = new TextDecoder().decode(b.js!)
      expect(source).toContain('only-player-two')
      expect(source).not.toContain('only-player-one')
      for (const file of b.runtime!.values()) {
        expect(await file.bytes.text()).not.toContain('only-player-')
        expect(new TextDecoder().decode(file.map)).not.toContain('only-player-')
      }
      expect((await fallback.run()).runtime).toBeUndefined()
      expect((await second.run()).runtime).toBe(a.runtime)
      writeFileSync(join(paths.runtimeDir, 'index.ts'), 'export const updatedRuntime = 7')
      await vi.waitFor(() => expect(cache.active).toBe(false))
      const updated = await fresh.run()
      expect(updated.runtime).toBeDefined()
      expect(updated.runtime).not.toBe(a.runtime)
      expect((await Promise.all([...updated.runtime!.values()].map(f => f.bytes.text()))).join('')).toContain('updatedRuntime')
    } finally {
      cache.clear()
      await Promise.all([first, second, fallback, fresh].map(r => r.dispose()))
    }
  })

  it('preserves project boundaries, diagnostics, and a single graph for three/addons', async () => {
    const { runner, projectRoot } = play(`import { GAME_CHANNEL } from '@shared/play'; console.log(GAME_CHANNEL)`)
    try {
      expect((await runner.run()).errors[0]?.text).toContain('internal to the engine')
      writeFileSync(join(projectRoot, 'behaviors/Player.ts'), 'import { notAnExport } from "engine"; console.log(notAnExport)')
      const bad = await runner.run()
      expect([...bad.errors, ...bad.warnings][0]?.text).toContain('notAnExport')
      writeFileSync(join(projectRoot, 'behaviors/Player.ts'), `import { OrbitControls } from 'three/addons/controls/OrbitControls.js'; console.log(OrbitControls)`)
      const result = await runner.run()
      expect(result.ok).toBe(true)
      expect(result.runtime).toBeUndefined()
      expect(new TextDecoder().decode(result.js!)).toContain('OrbitControls')
    } finally {
      await runner.dispose()
    }
  })
})

describe('esbuild runner', () => {
  it('resolves every generated import just once before use and refreshes errors on rebuild', async () => {
    const { context } = await import('esbuild')
    const files = ['behaviors/Jump.ts', 'behaviors/Climb.mjs', 'game.ts']
    const projectRoot = dir(Object.fromEntries(files.map(file => [file, `console.log("${file}")`])))
    const calls: string[] = []
    const ctx = await context({
      absWorkingDir: projectRoot, entryPoints: ['foliage:entry'], bundle: true, write: false, logLevel: 'silent',
      plugins: [{
        name: 'observe-entry-lookups',
        setup(builder) {
          builder.onResolve({ filter: /^\.\// }, args => {
            calls.push((args.pluginData ? 'lookup:' : 'use:') + args.path)
            return undefined
          })
        },
      }, gamePlugin({
        projectRoot, engine: engine(), entryFiles: () => files,
        entrySource: () => files.map(file => `require("./${file}")`).join('\n'),
      })],
    })
    try {
      const output = await ctx.rebuild()
      expect(output.outputFiles[0]?.text).toContain('behaviors/Climb.mjs')
      expect(calls.slice(0, files.length).sort()).toEqual(files.map(file => 'lookup:./' + file).sort())
      expect(calls.slice(files.length)).toEqual(files.map(file => 'use:./' + file))
      files.push('behaviors/New.ts')
      await expect(ctx.rebuild()).rejects.toThrow(/Could not resolve.*New\.ts/)
      writeFileSync(join(projectRoot, 'behaviors/New.ts'), 'console.log("added")')
      expect((await ctx.rebuild()).outputFiles[0]?.text).toContain('"added"')
    } finally {
      await ctx.dispose()
    }
  })

  it('still rejects an entry file resolved through a link outside the project', async () => {
    const { build } = await import('esbuild')
    const projectRoot = dir({})
    const outside = dir({ 'game.ts': 'console.log("outside")' })
    symlinkSync(outside, join(projectRoot, 'linked'), 'junction')
    await expect(build({
      absWorkingDir: projectRoot, entryPoints: ['foliage:entry'], bundle: true, write: false, logLevel: 'silent',
      plugins: [gamePlugin({
        projectRoot, engine: engine(), entryFiles: () => ['linked/game.ts'],
        entrySource: () => 'require("./linked/game.ts")',
      })],
    })).rejects.toThrow(/leaves the project folder/)
  })

  it('shares engine lookups within a pass, separating require from import and refreshing on rebuild', async () => {
    const { context } = await import('esbuild')
    const projectRoot = dir({
      'a.ts': 'import { Vector3 } from "three"; console.log(Vector3)',
      'b.ts': 'import { Vector2 } from "three"; console.log(Vector2, require("three").REVISION)',
    })
    const lookups: string[] = []
    const ctx = await context({
      absWorkingDir: projectRoot, entryPoints: ['foliage:entry'], bundle: true, write: false,
      plugins: [
        {
          name: 'count-engine-lookups',
          setup(build) {
            build.onResolve({ filter: /^three$/ }, (args) => {
              // Only the nested build.resolve calls use the engine package directory.
              if (args.resolveDir === repo) lookups.push(args.kind)
              return undefined
            })
          },
        },
        gamePlugin({ projectRoot, engine: engine(), entrySource: () => 'import "./a"; import "./b"' }),
      ],
    })
    try {
      for (let i = 0; i < 2; i++) {
        await ctx.rebuild()
        expect(lookups.splice(0).sort()).toEqual(['import-statement', 'require-call'])
      }
    } finally {
      await ctx.dispose()
    }
  })

  it('builds a project without behaviors or entry (it just renders the scene)', async () => {
    const { result } = await build({ 'foliage.project.json': '{}' })
    expect(result.ok).toBe(true)
    expect(result.behaviorFiles).toEqual([])
    expect(result.js).toContain('booted')
    expect(result.js).toContain('"scenes/main.scene.json"')
    const map = JSON.parse(new TextDecoder().decode(result.map!)) as { sources: string[] }
    expect(map.sources.some((s) => s.endsWith('boot.ts'))).toBe(true)
  })

  it('maps engine imports to the installed shared folder even with a project tsconfig and a shadow package', async () => {
    const { result } = await build({
      'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@shared/*': ['./fake/*'] } } }),
      'fake/play.ts': "export const GAME_CHANNEL = 'fake-channel'",
      'node_modules/@shared/play/index.js': "exports.GAME_CHANNEL = 'shadow-channel'",
    })
    expect(result.errors).toEqual([])
    expect(result.js).not.toMatch(/fake-channel|shadow-channel/)
    expect(JSON.parse(new TextDecoder().decode(result.map!)).sources).toContainEqual(expect.stringMatching(/shared\/play\.ts$/))
  })

  it('bundles behaviors, the entry, project imports and engine packages once', async () => {
    const { result, projectRoot } = await build({
      'behaviors/Spin.ts': `import { defineBehavior } from 'engine'\nimport { Vector3 } from 'three'\nimport { helper } from '../lib/helper'\nexport default defineBehavior({ name: 'Spin', v: new Vector3(), helper })\n`,
      'behaviors/Other.ts': `import * as THREE from 'three'\nimport { OrbitControls } from 'three/addons/controls/OrbitControls.js'\nexport default { THREE, OrbitControls }\n`,
      'lib/helper.ts': `export const helper = 42\n`,
      'game.ts': `export default () => {}\n`,
    })
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.behaviorFiles).toEqual(['behaviors/Other.ts', 'behaviors/Spin.ts'])
    expect(result.inputs).toEqual(expect.arrayContaining(['behaviors/Spin.ts', 'behaviors/Other.ts', 'lib/helper.ts', 'game.ts']))
    const map = JSON.parse(new TextDecoder().decode(result.map!)) as { sources: string[] }
    const threeCopies = new Set(map.sources.filter((s) => /three[\\/]build[\\/]three\.(core|module)\.js$/.test(s)).map((s) => resolve(projectRoot, s).replace(/three\.(core|module)\.js$/, '')))
    expect(threeCopies.size).toBe(1)
    expect([...threeCopies][0]).toContain(join(repo, 'node_modules', 'three'))
  })

  it('bundles 3D navigation (Recast, WebAssembly inside) once with the real runtime, evaluated only when first used', async () => {
    const projectRoot = dir({ 'foliage.project.json': '{}' })
    const runner = createEsbuildRunner({ projectRoot, projectName: 'Test', mainScene: 'scenes/main.scene.json', engine: { runtimeDir: join(repo, 'src', 'runtime'), sharedDir: join(repo, 'src', 'shared'), nodeModulesDir: join(repo, 'node_modules') } })
    const result = await runner.run().finally(() => runner.dispose())
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
    const map = JSON.parse(new TextDecoder().decode(result.map!)) as { sources: string[] }
    const wasm = map.sources.filter((s) => /@recast-navigation[\\/]wasm[\\/]dist[\\/]recast-navigation\.wasm-compat\.js$/.test(s))
    expect(wasm).toHaveLength(1)
    // Wrapped to run on first import() (runtime/nav/recast.ts), not when the game starts.
    const text = new TextDecoder().decode(result.js!)
    expect(text).toMatch(/var init_recast_navigation_wasm_compat = __esm\(/)
    // Play builds carry the code that edits the paused game (loaded when the editor first asks; exports never do).
    expect(text).toContain('foliage-edit-pick')
  })

  it('reports syntax errors with project file, line, column and line text', async () => {
    const { result } = await build({ 'behaviors/Broken.ts': `export const a = 1\nexport const b = (\n` })
    expect(result.ok).toBe(false)
    expect(result.js).toBeNull()
    expect(result.errors[0]).toMatchObject({ file: 'behaviors/Broken.ts', line: 3, column: 1 })
    expect(result.errors[0]!.text).toMatch(/Unexpected end of file/)
  })

  it('refuses imports that leave the project, absolute paths, engine internals and missing packages', async () => {
    const { result } = await build({
      'behaviors/Bad.ts': [
        `import a from '../../outside'`,
        `import b from 'definitely-not-installed-pkg'`,
        `import { GAME_CHANNEL } from '@shared/play'`,
        `import d from 'https://cdn.example.com/x.js'`,
        `console.log(a, b, GAME_CHANNEL, d)`,
      ].join('\n'),
    })
    expect(result.ok).toBe(false)
    const byLine = Object.fromEntries(result.errors.map((e) => [e.line, e]))
    expect(byLine[1]).toMatchObject({ file: 'behaviors/Bad.ts', text: expect.stringContaining('leaves the project folder') })
    expect(byLine[2]?.text).toContain('Package "definitely-not-installed-pkg" was not found')
    expect(byLine[3]?.text).toContain('internal to the engine')
    expect(byLine[4]?.text).toContain('absolute path or URL')
  })

  it('allows packages from the project’s own node_modules, but not ones found above the project', async () => {
    const { result } = await build({
      'node_modules/tiny-pkg/package.json': JSON.stringify({ name: 'tiny-pkg', main: 'index.js' }),
      'node_modules/tiny-pkg/index.js': `module.exports = 'tiny'\n`,
      'behaviors/Uses.ts': `import tiny from 'tiny-pkg'\nexport default tiny\n`,
    })
    expect(result.errors).toEqual([])
    expect(result.js).toContain(`"tiny"`)

    // A package installed in a folder above the project must not be picked up.
    const parent = dir({
      'node_modules/above-pkg/package.json': JSON.stringify({ name: 'above-pkg', main: 'index.js' }),
      'node_modules/above-pkg/index.js': `module.exports = 'above'\n`,
      'game/behaviors/Uses.ts': `import above from 'above-pkg'\nexport default above\n`,
    })
    const runner = createEsbuildRunner({ projectRoot: join(parent, 'game'), projectName: 'Nested', mainScene: 'm', engine: engine() })
    try {
      const nested = await runner.run()
      expect(nested.ok).toBe(false)
      expect(nested.errors[0]).toMatchObject({ file: 'behaviors/Uses.ts', line: 1, text: expect.stringContaining(`"above-pkg" was not found in the project's node_modules`) })
    } finally {
      await runner.dispose()
    }
  })
})

describe('change filter', () => {
  const change = (path: string, kind: 'added' | 'changed' | 'removed' = 'changed', isDirectory = false) => ({ path, kind, isDirectory })
  it('rebuilds for code and bundled files, never for scenes or assets', () => {
    const inputs = new Set(['behaviors/A.ts', 'data/config.json'])
    expect(isCodeChange(change('behaviors/A.ts'), inputs)).toBe(true)
    expect(isCodeChange(change('lib/new.ts', 'added'), inputs)).toBe(true)
    expect(isCodeChange(change('data/config.json'), inputs)).toBe(true)
    expect(isCodeChange(change('scenes/main.scene.json'), inputs)).toBe(false)
    expect(isCodeChange(change('assets/objects/kit/fence.object.json', 'added'), inputs)).toBe(true)
    expect(isCodeChange(change('assets/objects/crate.object.json', 'removed'), inputs)).toBe(true)
    expect(isCodeChange(change('assets/objects/crate.object.json'), inputs)).toBe(false)
    expect(isCodeChange(change('assets/tree.glb'), inputs)).toBe(false)
    expect(isCodeChange(change('assets/data.json'), inputs)).toBe(false)
    expect(isCodeChange(change('types/env.d.ts'), inputs)).toBe(false)
    expect(isCodeChange(change('.claude/hooks/x.js'), inputs)).toBe(false)
    expect(isCodeChange(change('.foliage/ENGINE_GUIDE.md'), inputs)).toBe(false)
    expect(isCodeChange(change('behaviors/sub', 'added', true), inputs)).toBe(true)
    expect(isCodeChange(change('data', 'removed', true), inputs)).toBe(true)
    expect(isCodeChange(change('assets', 'removed', true), inputs)).toBe(false)
  })
})

describe('build queue', () => {
  function fakeRunner() {
    const runs: Array<{ resolve: (raw: RawBuild) => void }> = []
    let active = 0
    let maxActive = 0
    const runner: BuildRunner = {
      run: () => new Promise<RawBuild>((resolve) => {
        active++
        maxActive = Math.max(maxActive, active)
        runs.push({ resolve: (raw) => { active--; resolve(raw) } })
      }),
      dispose: vi.fn(async () => undefined),
    }
    const finish = (index: number, js = `js${index}`) =>
      runs[index]!.resolve({ ok: true, errors: [], warnings: [], behaviorFiles: [], js: new TextEncoder().encode(js), map: new TextEncoder().encode('{}'), inputs: ['behaviors/A.ts'] })
    return { runner, runs, finish, maxActive: () => maxActive }
  }

  it('never runs two builds at once and delivers results in order', async () => {
    const fake = fakeRunner()
    let id = 0
    const ended: number[] = []
    const queue = new BuildQueue(fake.runner, { nextId: () => ++id, onEnd: (result) => ended.push(result.id) })
    const first = queue.request()
    const second = queue.request({ force: true })
    const third = queue.request({ force: true })
    await vi.waitFor(() => expect(fake.runs).toHaveLength(1))
    fake.finish(0)
    expect((await first).id).toBe(1)
    await vi.waitFor(() => expect(fake.runs).toHaveLength(2))
    fake.finish(1)
    const [a, b] = await Promise.all([second, third])
    // Requests made while a build ran share the next build.
    expect(a.id).toBe(2)
    expect(b.id).toBe(2)
    expect(ended).toEqual([1, 2])
    expect(fake.maxActive()).toBe(1)
  })

  it('returns the last result when nothing changed, and rebuilds when forced', async () => {
    const fake = fakeRunner()
    let id = 0
    const queue = new BuildQueue(fake.runner, { nextId: () => ++id })
    const first = queue.request()
    await vi.waitFor(() => expect(fake.runs).toHaveLength(1))
    fake.finish(0)
    const result = await first
    expect(await queue.request()).toBe(result)
    expect(fake.runs).toHaveLength(1)
    const forced = queue.request({ force: true })
    await vi.waitFor(() => expect(fake.runs).toHaveLength(2))
    fake.finish(1)
    expect((await forced).id).toBe(2)
  })

  it('debounces bursts of file changes into one build, ignoring scene edits', async () => {
    vi.useFakeTimers()
    const fake = fakeRunner()
    let id = 0
    const triggers: string[] = []
    const queue = new BuildQueue(fake.runner, { nextId: () => ++id, debounceMs: 100, onStart: (t) => triggers.push(t) })
    const open = queue.request({ trigger: 'open' })
    await vi.advanceTimersByTimeAsync(0)
    fake.finish(0)
    await open
    expect(queue.notifyChange({ path: 'scenes/main.scene.json', kind: 'changed', isDirectory: false })).toBe(false)
    for (let i = 0; i < 5; i++) {
      expect(queue.notifyChange({ path: 'behaviors/A.ts', kind: 'changed', isDirectory: false })).toBe(true)
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(fake.runs).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(fake.runs).toHaveLength(2)
    expect(triggers).toEqual(['open', 'change'])
  })

  it('a request during the debounce builds at once and reflects the change', async () => {
    vi.useFakeTimers()
    const fake = fakeRunner()
    let id = 0
    const queue = new BuildQueue(fake.runner, { nextId: () => ++id, debounceMs: 1000 })
    const open = queue.request()
    await vi.advanceTimersByTimeAsync(0)
    fake.finish(0)
    await open
    queue.notifyChange({ path: 'behaviors/A.ts', kind: 'changed', isDirectory: false })
    const asked = queue.request()
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.runs).toHaveLength(2)
    fake.finish(1)
    expect((await asked).id).toBe(2)
  })

  it('turns runner crashes into failed results and rejects waiters on dispose', async () => {
    let id = 0
    const crashing: BuildRunner = { run: async () => { throw new Error('esbuild died') }, dispose: async () => undefined }
    const queue = new BuildQueue(crashing, { nextId: () => ++id })
    const result: BuildResult = await queue.request()
    expect(result).toMatchObject({ ok: false, errors: [{ text: 'The build failed: esbuild died' }] })

    const fake = fakeRunner()
    const other = new BuildQueue(fake.runner, { nextId: () => ++id })
    const pending = other.request()
    await vi.waitFor(() => expect(fake.runs).toHaveLength(1))
    await other.dispose()
    await expect(pending).rejects.toThrow('closed')
    expect(fake.runner.dispose).toHaveBeenCalled()
    await expect(other.request()).rejects.toThrow('closed')
  })

  it('gives identical bundles the same hash', async () => {
    const fake = fakeRunner()
    let id = 0
    const hashes: Array<string | undefined> = []
    const queue = new BuildQueue(fake.runner, { nextId: () => ++id, onEnd: (_r, output) => hashes.push(output?.hash) })
    const a = queue.request()
    await vi.waitFor(() => expect(fake.runs).toHaveLength(1))
    fake.finish(0, 'same')
    await a
    const b = queue.request({ force: true })
    await vi.waitFor(() => expect(fake.runs).toHaveLength(2))
    fake.finish(1, 'same')
    await b
    const c = queue.request({ force: true })
    await vi.waitFor(() => expect(fake.runs).toHaveLength(3))
    fake.finish(2, 'different')
    await c
    expect(hashes[0]).toBe(hashes[1])
    expect(hashes[2]).not.toBe(hashes[0])
  })
})

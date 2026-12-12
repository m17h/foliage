import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compareModulePaths, EDIT_HOST_SPECIFIER, generateEntrySource, isBehaviorFile, pickEntryFile, RUNTIME_BOOT_SPECIFIER, scanBehaviorFiles } from './entry'

const temps: string[] = []
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'foliage-entry-'))
  temps.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('behavior discovery', () => {
  it('accepts code modules and skips declarations, dot-files and other files', () => {
    for (const name of ['Player.ts', 'Enemy.tsx', 'util.js', 'x.mjs', 'UPPER.TS']) expect(isBehaviorFile(name)).toBe(true)
    for (const name of ['types.d.ts', 'a.d.mts', '.hidden.ts', 'notes.md', 'data.json', 'style.css']) expect(isBehaviorFile(name)).toBe(false)
  })

  it('finds modules recursively in a stable, locale-independent order', async () => {
    const root = project({
      'behaviors/b.ts': '', 'behaviors/A.ts': '', 'behaviors/sub/c.tsx': '', 'behaviors/sub/deep/d.mjs': '',
      'behaviors/types.d.ts': '', 'behaviors/.secret/e.ts': '', 'behaviors/node_modules/f.ts': '', 'behaviors/readme.md': '',
      'other/g.ts': '',
    })
    expect(await scanBehaviorFiles(root)).toEqual(['behaviors/A.ts', 'behaviors/b.ts', 'behaviors/sub/c.tsx', 'behaviors/sub/deep/d.mjs'])
    expect(['b', 'B', 'a', '_'].sort(compareModulePaths)).toEqual(['B', '_', 'a', 'b'])
  })

  it('returns nothing when there is no behaviors folder', async () => {
    expect(await scanBehaviorFiles(project({ 'game.ts': '' }))).toEqual([])
  })

  it('prefers game.ts over game.js for the project entry', () => {
    expect(pickEntryFile((name) => name === 'game.js')).toBe('game.js')
    expect(pickEntryFile(() => true)).toBe('game.ts')
    expect(pickEntryFile(() => false)).toBeNull()
  })
})

describe('generated entry', () => {
  it('loads every module through its own guarded require and calls boot', () => {
    const source = generateEntrySource({
      projectName: 'My "Game"',
      mainScene: 'scenes/main.scene.json',
      behaviorFiles: ['behaviors/A.ts', 'behaviors/sub/B.ts'],
      entryFile: 'game.ts',
      editHost: true,
    })
    expect(source).toContain(`require(${JSON.stringify(RUNTIME_BOOT_SPECIFIER)})`)
    expect(source).toContain(`require("./behaviors/A.ts")`)
    expect(source).toContain(`require("./behaviors/sub/B.ts")`)
    expect(source).toContain(`require("./game.ts")`)
    expect(source.indexOf('behaviors/A.ts')).toBeLessThan(source.indexOf('behaviors/sub/B.ts'))
    expect(source).toContain(JSON.stringify('My "Game"'))
    expect(source).toContain("channel: \"age-game\"")
  })

  it('runs: a module that throws is reported and skipped, the others still reach boot', () => {
    const source = generateEntrySource({ projectName: 'P', mainScene: 'm.scene.json', behaviorFiles: ['behaviors/Ok.ts', 'behaviors/Bad.ts'], entryFile: null, editHost: true })
    const posted: unknown[] = []
    let booted: unknown = null
    const modules: Record<string, () => unknown> = {
      [RUNTIME_BOOT_SPECIFIER]: () => ({ boot: (options: unknown) => { booted = options } }),
      './behaviors/Ok.ts': () => ({ default: 'ok' }),
      './behaviors/Bad.ts': () => { throw new Error('top-level failure') },
    }
    const window = { parent: { postMessage: (message: unknown) => posted.push(message) } }
    new Function('require', 'window', source)((id: string) => modules[id]!(), window)
    expect(booted).toEqual({ projectName: 'P', mainScene: 'm.scene.json', modules: [{ path: 'behaviors/Ok.ts', exports: { default: 'ok' } }], entry: null, objectFiles: [], loadEditHost: expect.any(Function) })
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ channel: 'age-game', message: { type: 'error', message: 'behaviors/Bad.ts failed to load: top-level failure', fatal: false } })
  })

  it('Play builds can load the paused-game editing code on demand; exported games never reference it', () => {
    const play = generateEntrySource({ projectName: 'P', mainScene: 'm.scene.json', behaviorFiles: [], entryFile: null, editHost: true })
    expect(play).toContain(`loadEditHost: () => import(${JSON.stringify(EDIT_HOST_SPECIFIER)})`)
    const exported = generateEntrySource({ projectName: 'P', mainScene: 'm.scene.json', behaviorFiles: [], entryFile: null, gameId: 'g-1' })
    expect(exported).not.toContain('loadEditHost')
    expect(exported).not.toContain(EDIT_HOST_SPECIFIER)
    expect(exported).not.toContain('performance.mark')
    const order: string[] = []
    new Function('require', 'window', 'performance', play)((id: string) => {
      order.push(id)
      return { boot: () => {} }
    }, {}, { mark: (name: string) => order.push(name) })
    expect(order).toEqual(['foliage:entry', RUNTIME_BOOT_SPECIFIER, 'foliage:engine'])
  })

  it('shows an export startup failure locally without sending details to the embedding site', () => {
    const source = generateEntrySource({ projectName: 'P', mainScene: 'm', behaviorFiles: [], entryFile: null })
    const loading = { textContent: 'Loading' }
    const errors: string[] = []
    new Function('require', 'document', 'console', source)(
      () => { throw new Error('missing runtime') },
      { getElementById: () => loading },
      { error: (message: string) => errors.push(message) },
    )
    expect(source).not.toContain('postMessage')
    expect(errors).toEqual(['The engine runtime failed to load: missing runtime'])
    expect(loading.textContent).toContain('could not start')
  })

  it('reports a runtime that fails to load, or a boot that rejects, as fatal', async () => {
    const source = generateEntrySource({ projectName: 'P', mainScene: 'm', behaviorFiles: [], entryFile: null, editHost: true })
    const run = (runtime: () => unknown) => {
      const posted: Array<{ message: { type: string; fatal?: boolean; message: string } }> = []
      const window = { parent: { postMessage: (m: never) => posted.push(m) } }
      new Function('require', 'window', source)(() => runtime(), window)
      return posted
    }
    expect(run(() => { throw new Error('no runtime') })[0]?.message).toMatchObject({ fatal: true, message: 'The engine runtime failed to load: no runtime' })
    const rejected = run(() => ({ boot: () => Promise.reject(new Error('async boom')) }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(rejected[0]?.message).toMatchObject({ fatal: true, message: 'The game could not start: async boom' })
  })
})

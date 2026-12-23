/**
 * The whole export on real demo projects, with the real engine and bundler,
 * and a stand-in for Electron's program files (the real ones are copied in
 * the end-to-end check, see the report). Launching the result is not part of
 * unit tests.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEMO_IDS, demoInfo, type DemoId } from '@shared/demos'
import type { ExportProgress } from '@shared/export'
import { songAudioKey, songRenderId, type SongRender } from '@shared/music/rendered'
import { supply } from '@shared/program/code'
import { programAudioKey } from '@shared/program/frame'
import { CREDITS_FILE } from '@shared/music/sources'
import { PROJECT_MANIFEST_FILE, type ProjectInfo } from '@shared/project'
import { readZip } from '../motion/zip'
import { PackStore } from '../motion/packs'
import { saveSongRender } from '../music/song-cache'
import { buildDemoFiles } from '../project/templates'
import { repoLayout } from '../game/engine-paths'
import { collectProjectFiles } from './collect'
import { EXPORT_MARKER, exportGame, gameFolderOf, type ExportDeps } from './run'
import type { RuntimeSource } from './runtime-files'
import { readWindowsExeInfo } from './exe-resources'
import { encodePng, pngSize } from './icons'

const repo = resolve(import.meta.dirname, '../../..')
const engine = repoLayout(repo)
const temps: string[] = []
const temp = (prefix = 'foliage-export-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function writeFiles(root: string, files: Map<string, string | Uint8Array> | Record<string, string>) {
  for (const [path, data] of files instanceof Map ? files : Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), data)
  }
}

function demoProject(demo: DemoId, extra: Record<string, string> = {}): ProjectInfo {
  const path = temp('foliage-export-project-')
  const { title } = demoInfo(demo)
  writeFiles(path, buildDemoFiles(title, demo))
  writeFiles(path, extra)
  const manifest = JSON.parse(readFileSync(join(path, PROJECT_MANIFEST_FILE), 'utf8'))
  return { path, name: title, manifest }
}

/** A small project only the tests use (src/test-projects), with `extra` files on top. */
function testProject(id: string, extra: Record<string, string> = {}): ProjectInfo {
  const path = temp('foliage-export-project-')
  cpSync(join(repo, 'src/test-projects', id), path, { recursive: true })
  writeFiles(path, extra)
  const manifest = JSON.parse(readFileSync(join(path, PROJECT_MANIFEST_FILE), 'utf8'))
  return { path, name: manifest.name, manifest }
}

/** A real (small) Windows program, standing in for electron.exe so its icon and name can be set. */
const standInExe = resolve(repo, 'node_modules/@esbuild/win32-x64/esbuild.exe')

/** Looks like Electron's dist folder for Windows. */
function fakeRuntime(): RuntimeSource {
  const dir = temp('foliage-export-runtime-')
  writeFiles(dir, {
    'electron.exe': 'MZ fake program',
    'ffmpeg.dll': 'dll',
    'LICENSES.chromium.html': '<html>licenses</html>',
    'locales/en-US.pak': 'en',
    'locales/de.pak': 'de',
    'resources/default_app.asar': 'default app',
  })
  if (existsSync(standInExe)) copyFileSync(standInExe, join(dir, 'electron.exe'))
  return { dir, executable: 'electron.exe', origin: 'electron-dist' }
}

function deps(project: ProjectInfo, progress: ExportProgress[] = []): ExportDeps {
  return {
    project,
    engine,
    runtime: fakeRuntime(),
    platform: 'win32',
    documentsDir: temp('foliage-export-docs-'),
    readPackFile: async () => {
      throw new Error('no packs in tests')
    },
    onProgress: (p) => progress.push(p),
  }
}

describe('export game', () => {
  it('builds a web ZIP directly without desktop files, keeping the desktop export intact', async () => {
    const project = testProject('top-down-map')
    const progress: ExportProgress[] = []
    const d = { ...deps(project, progress), runtime: null }
    const desktop = join(d.documentsDir, 'Foliage Exports', project.name)
    writeFiles(desktop, { [EXPORT_MARKER]: 'old export', 'game.exe': 'keep me' })
    const result = await exportGame({ webOnly: true }, d)
    if (!result.ok) throw new Error(result.error)
    const s = result.summary
    expect(s).toMatchObject({ program: null, appPath: null, appBytes: 0, zipPath: null, zipBytes: null })
    expect(s.folder).toBe(desktop + ' (Web)')
    expect(s.webFolder).toBe(join(s.folder, 'web'))
    expect(s.webZipPath).toBe(join(s.folder, project.name + ' (Web).zip'))
    expect(readdirSync(s.folder).sort()).toEqual([EXPORT_MARKER, project.name + ' (Web).zip', 'README.txt', 'web'].sort())
    const zip = readFileSync(s.webZipPath!)
    expect(s.webZipBytes).toBe(zip.byteLength)
    const entries = readZip(new Uint8Array(zip))
    const names = entries.map((entry) => entry.name)
    expect(s.webBytes).toBe(entries.reduce((sum, entry) => sum + entry.read().byteLength, 0))
    expect(names).toEqual(expect.arrayContaining(['index.html', 'game.js', 'project/tilemaps/square.tilemap/0-0.chunk', 'project/tilemaps/square.tilemap/1-0.chunk']))
    expect(names.some((name) => /^(\/|web\/)|\.exe$|README\.txt/.test(name))).toBe(false)
    expect(s.webBytes).toBeGreaterThan(s.codeBytes)
    expect(readFileSync(join(s.folder, 'README.txt'), 'utf8')).not.toMatch(/\.exe|Windows/)
    expect(progress.some((step) => step.message.includes('program'))).toBe(false)
    expect(readFileSync(join(desktop, 'game.exe'), 'utf8')).toBe('keep me')
    const again = await exportGame({ webOnly: true, zip: false }, d)
    if (!again.ok) throw new Error(again.error)
    expect(again.summary.webZipPath).toBeNull()
    expect(existsSync(s.webZipPath!)).toBe(false)
    expect(readFileSync(join(s.folder, 'README.txt'), 'utf8')).not.toContain('.zip')
  }, 60_000)

  it('checks nested model files and bundled game code without blocking a web export', async () => {
    const project = testProject('capsule-rings', {
      'assets/rock.gltf': JSON.stringify({ images: [{ uri: 'stone.png' }] }),
      'assets/Stone.png': 'placeholder',
    })
    const behavior = join(project.path, 'behaviors/ScoreKeeper.ts')
    writeFileSync(behavior, readFileSync(behavior, 'utf8') + '\nexport function lookup(game, name) { return game.url(name) }\n')
    const result = await exportGame({ webOnly: true, zip: false }, { ...deps(project), runtime: null })
    if (!result.ok) throw new Error(result.error)
    const notes = result.summary.notes.join(' ')
    expect(notes).toContain('“assets/stone.png” in assets/rock.gltf (use “assets/Stone.png”)')
    expect(notes).toContain('depend on the running game')
    expect(notes).toContain('behaviors/ScoreKeeper.ts')
    expect(existsSync(join(result.summary.webFolder!, 'index.html'))).toBe(true)
  }, 60_000)

  it('stops if saving edits fails before a web build', async () => {
    const d = deps(testProject('capsule-rings'))
    d.flushEditor = async () => { throw new Error('Save failed') }
    expect(await exportGame({ webOnly: true }, d)).toMatchObject({ ok: false, error: expect.stringContaining('Save failed') })
    expect(readdirSync(d.documentsDir)).toEqual([])
  })

  it.each(DEMO_IDS)('exports the %s demo as a Windows program with only the game files', async (demo) => {
    const project = demoProject(demo)
    const progress: ExportProgress[] = []
    const d = deps(project, progress)
    const packs = new PackStore(join(d.documentsDir, 'user-packs'), join(repo, 'resources', 'motion-packs'))
    d.readPackFile = (id, file) => packs.read(id, file)
    const result = await exportGame({ web: true }, d)
    if (!result.ok) throw new Error(result.error)
    const s = result.summary
    if (!s.program) throw new Error('Missing desktop program')
    expect(s.folder).toBe(join(d.documentsDir, 'Foliage Exports', project.name))
    expect(s.program).toBe(join(s.folder, project.name, `${project.name}.exe`))
    if (existsSync(standInExe)) {
      // The program file carries the game's name and the neutral icon, not the stand-in's.
      const info = await readWindowsExeInfo(s.program)
      expect(info.strings).toMatchObject({ ProductName: project.name, FileDescription: project.name, OriginalFilename: `${project.name}.exe` })
      expect(info.strings.CompanyName).toBeUndefined()
      expect(info.iconSizes).toEqual([16, 32, 48, 256])
      // The demos carry their songs rendered (npm run demo-music): nothing was missing.
      expect(s.notes.filter((note) => !note.includes(CREDITS_FILE))).toEqual([])
    }
    const songs = existsSync(join(project.path, 'music')) ? readdirSync(join(project.path, 'music')).filter((f) => f.endsWith('.song.json')) : []
    const appRoot = join(s.folder, project.name)
    // Electron without its default app and with English only; the README goes along.
    expect(readdirSync(appRoot).sort()).toEqual([...(songs.length ? [CREDITS_FILE] : []), `${project.name}.exe`, 'LICENSES.chromium.html', 'README.txt', 'ffmpeg.dll', 'locales', 'resources'].sort())
    expect(readdirSync(join(appRoot, 'locales'))).toEqual(['en-US.pak'])
    expect(readdirSync(join(appRoot, 'resources'))).toEqual(['app'])
    const app = join(appRoot, 'resources', 'app')
    expect(readdirSync(app).sort()).toEqual(['files.json', 'game', 'game.json', 'icon.png', 'main.js', 'package.json'])
    const main = readFileSync(join(app, 'main.js'), 'utf8')
    expect(main).toContain('registerSchemesAsPrivileged')
    expect(main).toMatch(/if \(true\) start\(\)|start\(\);?\s*$/m)
    expect(JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).main).toBe('main.js')
    expect(JSON.parse(readFileSync(join(app, 'game.json'), 'utf8')).title).toBe(project.name)

    const game = gameFolderOf(appRoot, 'win32')
    const served: string[] = JSON.parse(readFileSync(join(app, 'files.json'), 'utf8'))
    expect(served).toContain('index.html')
    expect(served).toContain('game.js')
    expect(served).toContain('project/scenes/main.scene.json')
    expect(served).toContain('project/controls.json')
    // The HUD is a UI document the game reads.
    expect(served).toContain('project/ui/hud.ui.json')
    for (const file of served) expect(existsSync(join(game, ...file.split('/')))).toBe(true)
    expect(served.filter((f) => /^songs\/.*\.json$/.test(f))).toHaveLength(songs.length)
    if (songs.length) expect(served.some((f) => /^songs\/.*\.ogg$/.test(f))).toBe(true)
    // No editor files, plans or source code.
    expect(served.some((f) => /boards\/|\.board\.json|AGENTS\.md|CLAUDE\.md|foliage\.project\.json|\.foliage|\.ts$|behaviors\//.test(f))).toBe(false)
    // The code: minified, no source map, the demo's behaviors inside.
    const js = readFileSync(join(game, 'game.js'), 'utf8')
    expect(js).not.toContain('sourceMappingURL')
    expect(js.length).toBeGreaterThan(100_000)
    const behaviors = readdirSync(join(project.path, 'behaviors')).filter((f) => f.endsWith('.ts'))
    expect(behaviors.length).toBeGreaterThan(0)
    for (const file of behaviors) expect(js.includes('behaviors/' + file), file).toBe(true)
    expect(s.codeBytes).toBe(Buffer.byteLength(js))
    expect(served.some((f) => f.endsWith('.playcheck.json'))).toBe(false)
    if (demo === 'kitepost') expect(served).toContain('project/assets/pip.png')
    if (demo === 'tidechime') {
      expect(served).toContain('project/assets/ferry.glb')
      expect(readFileSync(join(game, 'project/assets/ferry.glb')).toString('ascii', 0, 4)).toBe('glTF')
      expect(served).toContain('project/assets/bronze.sound.json')
      expect(served).toContain('engine/motion-packs/quaternius-ual1/UAL1_Standard.glb')
    }
    // Code loaded on first use sits in engine/; 3D navigation (Recast, about 1 MB) only for a game with a 3D scene.
    const chunks = served.filter((f) => /^engine\/[^/]+\.js$/.test(f))
    expect(chunks.length).toBeGreaterThan(0)
    const navBytes = chunks.map((f) => readFileSync(join(game, ...f.split('/')), 'utf8')).filter((text) => /NavMeshQuery|generateSoloNavMesh|recast/i.test(text)).reduce((n, text) => n + text.length, 0)
    if (demoInfo(demo).mode === '2d') expect(navBytes).toBe(0)
    else expect(navBytes).toBeGreaterThan(700_000)
    expect(js).not.toContain('generateSoloNavMesh')

    // The .zip holds the same program, the web folder the same game.
    expect(s.zipPath).toBe(join(s.folder, `${project.name} (Windows).zip`))
    const names = readZip(new Uint8Array(readFileSync(s.zipPath!))).map((e) => e.name)
    expect(names).toContain(`${project.name}/${project.name}.exe`)
    expect(readZip(new Uint8Array(readFileSync(s.webZipPath!))).map((entry) => entry.name)).toContain('index.html')
    expect(names).toContain(`${project.name}/resources/app/game/game.js`)
    expect(readFileSync(join(s.folder, 'web', 'index.html'), 'utf8')).toContain('src="game.js"')
    expect(existsSync(join(s.folder, EXPORT_MARKER))).toBe(true)
    expect(progress.at(-1)).toMatchObject({ step: 'done', fraction: 1 })
    // Nothing left over next to the export.
    expect(readdirSync(dirname(s.folder))).toEqual([project.name])

    // Exporting again replaces the earlier export.
    const again = await exportGame({ zip: false }, d)
    expect(again.ok).toBe(true)
    expect(existsSync(join(s.folder, 'web'))).toBe(false)
  }, 120_000)

  it('exports a tile map with its palette and every chunk in a Windows program', async () => {
    const result = await exportGame({ zip: false }, deps(testProject('top-down-map')))
    if (!result.ok) throw new Error(result.error)
    const app = join(result.summary.appPath!, 'resources', 'app')
    const served: string[] = JSON.parse(readFileSync(join(app, 'files.json'), 'utf8'))
    // Direct export works from source chunks, even before the editor has made its optional pack.
    expect(served).toEqual(expect.arrayContaining([
      'project/art/palette.json', 'project/tilemaps/square.tilemap.json',
      'project/tilemaps/square.tilemap/0-0.chunk', 'project/tilemaps/square.tilemap/1-0.chunk',
    ]))
    for (const file of served) expect(existsSync(join(app, 'game', ...file.split('/'))), file).toBe(true)
    expect(served.some((f) => /\.playcheck\.json$|\.ts$/.test(f))).toBe(false)
  }, 60_000)

  it('refuses while the game code has an error, and says where', async () => {
    const project = testProject('capsule-rings', { 'behaviors/Broken.ts': 'export const x = (\n' })
    const d = deps(project)
    const result = await exportGame({}, d)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/^The game's code has an error: behaviors\/Broken\.ts line \d+: .+ Fix it, then export again\.$/)
    expect(existsSync(join(d.documentsDir, 'Foliage Exports'))).toBe(false)
  }, 60_000)

  it('names who recorded the instruments, beside the program and in the web version', async () => {
    const song = (name: string, instrument: string) => JSON.stringify({ format: 'foliage.song', version: 1, name, tempo: 120, tracks: [{ name: 'A', instrument, parts: [{ kind: 'melody', notes: 'E3:4' }] }] })
    const exported = async (instruments: Record<string, string>) => {
      const songs = Object.fromEntries(Object.entries(instruments).map(([name, instrument]) => [`music/${name}.song.json`, song(name, instrument)]))
      const project = testProject('capsule-rings', songs)
      for (const [path, text] of Object.entries(songs)) {
        const key = songAudioKey(JSON.parse(text))
        const file = `${songRenderId(path)}.${key}-0.ogg`
        const render: SongRender = { version: 1, song: path, key, seconds: 2, lead: 0.25, loop: true, barSeconds: 2, sections: [], peaks: [], loudness: -16, stems: [{ layer: '', file }] }
        await saveSongRender(project.path, render, [{ name: file, data: new Uint8Array([1]) }])
      }
      const result = await exportGame({ web: true }, deps(project))
      if (!result.ok) throw new Error(result.error)
      return result.summary
    }
    const s = await exported({ Fight: 'rock-drum-kit', Home: 'grand-piano' })
    const text = readFileSync(join(s.folder, CREDITS_FILE), 'utf8')
    expect(text).toContain('Drum samples provided by DrumGizmo.org.')
    expect(text).toMatch(/creativecommons\.org\/licenses\/by\/4\.0[\s\S]*Heard in: Fight\n/)
    expect(text).toMatch(/Versilian[\s\S]*Heard in: Home\n/)
    for (const folder of [dirname(s.program!), gameFolderOf(s.appPath!, 'win32'), s.webFolder!]) expect(readFileSync(join(folder, CREDITS_FILE), 'utf8')).toBe(text)
    expect(readZip(new Uint8Array(readFileSync(s.webZipPath!))).map((entry) => entry.name)).toContain(CREDITS_FILE)
    expect(s.notes.join(' ')).toContain('must be credited')

    const synths = await exported({ Fight: 'supersaw-lead' })
    expect(existsSync(join(synths.folder, CREDITS_FILE))).toBe(false)
    expect(synths.notes.join(' ')).not.toContain('credited')
  }, 60_000)

  it('carries the audio of songs and sounds made by a program, never the program', async () => {
    const code = 'export default (audio) => audio.recording("thunder")'
    const song = { format: 'foliage.song', version: 1, name: 'Storm', code: 'music/storm.js', length: 4 }
    const sound = { format: 'foliage.sound', version: 1, name: 'Bang', code: 'sounds/bang.js', takes: 2 }
    const project = testProject('capsule-rings', {
      'music/storm.song.json': JSON.stringify(song), 'music/storm.js': code, 'music/storm.py': 'print()',
      'sounds/bang.sound.json': JSON.stringify(sound), 'sounds/bang.js': code,
      'sounds/blip.sound.json': JSON.stringify({ format: 'foliage.sound', version: 1, name: 'Blip', layers: [{ source: { type: 'tone' } }] }),
    })
    const files: string[] = []
    for (const [path, doc] of [['music/storm.song.json', song], ['sounds/bang.sound.json', sound]] as const) {
      const key = programAudioKey(supply(doc, { [doc.code]: code }, () => null))
      const name = (i: number) => `${songRenderId(path)}.${key}-${i}.ogg`
      const render = 'takes' in doc
        ? { version: 1, sound: path, key, loop: false, seconds: 1, lead: 0, takes: [[name(0)], [name(1)]], parts: [''], peaks: [], loudness: -20 }
        : { version: 1, song: path, key, seconds: 4, lead: 0.25, loop: true, barSeconds: 1, sections: [], peaks: [], loudness: -16, stems: [{ layer: '', file: name(0) }] }
      const made = 'takes' in doc ? [name(0), name(1)] : [name(0)]
      await saveSongRender(project.path, render, made.map((n) => ({ name: n, data: new Uint8Array([1]) })))
      files.push(...made)
    }
    const result = await exportGame({ web: true }, deps(project))
    if (!result.ok) throw new Error(result.error)
    const s = result.summary
    expect(s.notes.join(' ')).not.toContain('not ready')
    for (const folder of [gameFolderOf(s.appPath!, 'win32'), s.webFolder!]) {
      for (const file of files) expect(existsSync(join(folder, 'songs', file)), file).toBe(true)
      expect(existsSync(join(folder, 'project/sounds/bang.sound.json'))).toBe(true)
      for (const left of ['music/storm.js', 'music/storm.py', 'sounds/bang.js']) expect(existsSync(join(folder, 'project', left)), left).toBe(false)
      expect(readFileSync(join(folder, CREDITS_FILE), 'utf8')).toMatch(/Heard in: Storm, Bang|Heard in: Bang, Storm/)
    }
  }, 60_000)

  it('stops before building when the editor could not save the latest changes', async () => {
    const project = testProject('capsule-rings')
    const d = { ...deps(project), flushEditor: async () => "Couldn't save the scene scenes/main.scene.json (disk full)." }
    const result = await exportGame({}, d)
    expect(result).toEqual({ ok: false, error: "Couldn't save the scene scenes/main.scene.json (disk full)." })
    expect(existsSync(join(d.documentsDir, 'Foliage Exports'))).toBe(false)
  })

  it('never replaces a folder it did not make, nor exports into the project', async () => {
    const project = testProject('capsule-rings')
    const d = deps(project)
    const busy = join(temp(), 'My Stuff')
    writeFiles(busy, { 'thesis.docx': 'important' })
    const refused = await exportGame({ folder: busy }, d)
    expect(refused).toEqual({ ok: false, error: `The folder "${busy}" already has other files in it. Choose an empty folder or another name.` })
    expect(readFileSync(join(busy, 'thesis.docx'), 'utf8')).toBe('important')
    expect((await exportGame({ folder: join(project.path, 'export') }, d)).ok).toBe(false)
    expect((await exportGame({ folder: 'relative/folder' }, d)).ok).toBe(false)
    expect((await exportGame({ name: 'a/b' }, d)).ok).toBe(false)
  })

  it('brings the built-in hero its motion packs (and their license) and the model decoders', async () => {
    const project = testProject('capsule-rings', { 'assets/objects/hero.object.json': JSON.stringify({ model: { path: 'builtin:hero?skin=%23ffffff' } }) })
    const d = deps(project)
    const read: string[] = []
    d.readPackFile = async (id, file) => {
      read.push(`${id}/${file}`)
      if (id === 'quaternius-ual2' && file !== 'LICENSE.txt') throw new Error('not installed')
      return new TextEncoder().encode(`${id}/${file}`)
    }
    d.packExtras = async () => ['LICENSE.txt']
    const result = await exportGame({ zip: false }, d)
    if (!result.ok) throw new Error(result.error)
    if (!result.summary.appPath || !result.summary.program) throw new Error('Missing desktop program')
    const app = join(result.summary.appPath, 'resources', 'app')
    const served: string[] = JSON.parse(readFileSync(join(app, 'files.json'), 'utf8'))
    expect(served).toContain('engine/motion-packs/quaternius-ual1/UAL1_Standard.glb')
    expect(served).toContain('engine/motion-packs/quaternius-ual1/LICENSE.txt')
    expect(served.some((f) => f.startsWith('engine/motion-packs/quaternius-ual2/'))).toBe(false)
    expect(served).toContain('engine/decoders/draco/draco_decoder.wasm')
    expect(result.summary.notes.join(' ')).toMatch(/quaternius-ual2\/UAL2_Standard\.glb/)
  }, 60_000)

  it("uses the project's icon.png for the program and the window", async () => {
    const project = testProject('capsule-rings')
    writeFileSync(join(project.path, 'icon.png'), 'stands for an image')
    const red = (size: number) => encodePng(new Uint8Array(size * size * 4).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)), size, size)
    const d = deps(project)
    const asked: string[] = []
    d.iconPngs = (path, sizes) => {
      asked.push(path)
      return sizes.map((size) => ({ size, png: red(size) }))
    }
    const result = await exportGame({ zip: false }, d)
    if (!result.ok) throw new Error(result.error)
    expect(asked).toEqual([realpathSync.native(join(project.path, 'icon.png'))])
    if (!result.summary.appPath || !result.summary.program) throw new Error('Missing desktop program')
    const app = join(result.summary.appPath, 'resources', 'app')
    expect(readFileSync(join(app, 'icon.png')).equals(red(256))).toBe(true)
    expect(JSON.parse(readFileSync(join(app, 'game.json'), 'utf8')).icon).toBe('icon.png')
    if (existsSync(standInExe)) {
      const info = await readWindowsExeInfo(result.summary.program)
      expect(pngSize(info.largestIcon!)).toEqual({ width: 256, height: 256 })
      expect(Buffer.from(info.largestIcon!).equals(red(256))).toBe(true)
    }
  }, 60_000)

  it('says so when the game has no scene to start', async () => {
    const project = testProject('capsule-rings')
    rmSync(join(project.path, 'scenes', 'main.scene.json'))
    const result = await exportGame({}, deps(project))
    expect(result.ok ? '' : result.error).toMatch(/first scene \(scenes\/main\.scene\.json\) is missing/)
  }, 60_000)
})

describe('collecting project files', () => {
  it('never follows links out of the project', async () => {
    const outside = temp('foliage-export-outside-')
    writeFiles(outside, { 'secret.txt': 'secret', 'more/data.json': '{}' })
    const project = temp('foliage-export-links-')
    writeFiles(project, { 'scenes/main.scene.json': '{}', 'assets/inside.png': 'png', '.git/HEAD': 'x', 'node_modules/a/b.js': 'x' })
    let linked = true
    try {
      // Junctions need no special rights on Windows; elsewhere this is a normal folder link.
      symlinkSync(join(outside, 'more'), join(project, 'assets', 'escape'), 'junction')
      symlinkSync(join(project, 'assets'), join(project, 'assets-again'), 'junction')
    } catch {
      linked = false
    }
    const { files } = await collectProjectFiles(project)
    const paths = files.map((f) => f.path).sort()
    expect(paths).toContain('assets/inside.png')
    expect(paths).toContain('scenes/main.scene.json')
    expect(paths.some((p) => p.includes('secret') || p.includes('escape') || p.startsWith('.git') || p.startsWith('node_modules'))).toBe(false)
    if (linked) {
      // A link inside the project is fine, but a folder is only walked once.
      expect(paths.filter((p) => p.endsWith('inside.png')).length).toBe(1)
    }
  })
})

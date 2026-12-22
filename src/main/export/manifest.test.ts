import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { gameNameProblem } from '@shared/export'
import { GAME_PAGE_CSP } from '../game/protocol'
import { readZip } from '../motion/zip'
import { bundleId, dataFolderName, exportIndexHtml, exportReadme, gameSavesProgress, packageSlug, patchInfoPlist, servedFileList, shellConfig, shellPackageJson } from './manifest'
import { defaultExportFolder, defaultGameName, describeBuildMessage, plainError } from './run'
import { electronExecutableName, findRuntimeSource, gameExecutableName, keepRuntimeFile } from './runtime-files'
import { allowedUrl, CSP, mimeType, parseRange, routeRequest } from './shell/main'
import { dosDateTime, listForZip, writeZip } from './zip-writer'

const temps: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'foliage-export-test-'))
  temps.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('the game page and the shell settings', () => {
  it('writes a page that loads game.js with the game CSP and an escaped title', () => {
    const html = exportIndexHtml('Rings & <Things>')
    expect(html).toContain('<title>Rings &amp; &lt;Things&gt;</title>')
    expect(html).toContain('<script type="module" src="game.js"></script>')
    expect(html).toContain(`content="${GAME_PAGE_CSP.replaceAll("'", '&#39;')}"`)
    expect(html).toContain('id="foliage-loading" role="status"')
    expect(html).toContain('Still waiting?')
    expect(html).not.toMatch(/https?:/)
  })

  it('the shell uses exactly the editor game page CSP (no network)', () => {
    expect(CSP).toBe(GAME_PAGE_CSP)
    expect(CSP).not.toMatch(/https?:|\*/)
  })

  it('names the package, the saved-data folder and the bundle id safely', () => {
    expect(dataFolderName('Capsule rings')).toBe('Capsule rings')
    expect(dataFolderName('Café / Ünïcode!')).toBe('Cafe Unicode')
    expect(dataFolderName('???')).toBe('Foliage Game')
    expect(packageSlug('Capsule rings 2')).toBe('capsule-rings-2')
    expect(bundleId('Lantern platformer')).toBe('com.foliage.game.lantern-platformer')
    expect(JSON.parse(shellPackageJson('Capsule rings'))).toEqual({ name: 'capsule-rings', productName: 'Capsule rings', version: '1.0.0', private: true, main: 'main.js' })
    expect(shellConfig('Capsule rings', null)).toEqual({ title: 'Capsule rings', width: 1280, height: 720, icon: null, gameDir: 'game', dataFolder: 'Capsule rings' })
    expect(JSON.parse(servedFileList(['project/b.png', 'game.js', 'index.html', 'game.js']))).toEqual(['game.js', 'index.html', 'project/b.png'])
  })

  it('renames the macOS app in Info.plist but keeps its executable', () => {
    const plist = `<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleExecutable</key>\n\t<string>Electron</string>\n\t<key>CFBundleName</key>\n\t<string>Electron</string>\n\t<key>CFBundleIdentifier</key>\n\t<string>com.github.Electron</string>\n</dict>\n</plist>\n`
    const out = patchInfoPlist(plist, { name: 'Rings & Things', bundleId: 'com.foliage.game.rings' })
    expect(out).toContain('<key>CFBundleExecutable</key>\n\t<string>Electron</string>')
    expect(out).toContain('<key>CFBundleName</key>\n\t<string>Rings &amp; Things</string>')
    expect(out).toContain('<key>CFBundleIdentifier</key>\n\t<string>com.foliage.game.rings</string>')
    expect(out).toContain('<key>CFBundleDisplayName</key>\n\t<string>Rings &amp; Things</string>')
  })

  it('tells the person who gets the game how to start it, in plain words', () => {
    expect(exportReadme('Capsule rings', 'win32')).toContain('double-click "Capsule rings.exe"')
    expect(exportReadme('Capsule rings', 'darwin')).toContain('Open Anyway')
    expect(exportReadme('Capsule rings', 'win32', { web: true })).toContain('web host')
    // A game that doesn't save must not promise saved progress (B20).
    for (const platform of ['win32', 'darwin', 'linux'] as const) expect(exportReadme('Capsule rings', platform)).not.toMatch(/saved progress|user folder/i)
  })

  it('says where saved progress is kept only when the game saves it', () => {
    expect(exportReadme('Capsule rings', 'win32', { saves: true })).toContain('%APPDATA%\\Capsule rings')
    expect(exportReadme('Capsule rings', 'darwin', { saves: true })).toContain('~/Library/Application Support/Capsule rings')
    expect(exportReadme('Capsule rings', 'win32', { saves: true, web: true })).toMatch(/browser keeps the saved progress/)
    expect(exportReadme('Capsule rings', 'win32', { saves: true, webOnly: true })).toContain('separate save')
    expect(exportReadme('Capsule rings', 'win32', { web: true })).not.toMatch(/saved progress/i)
    // Read from the project: GameRules saving (on, or Automatic with a title screen), or code that saves.
    expect(gameSavesProgress('{"behaviors":{"GameRules":{"title":true}}}')).toBe(true)
    expect(gameSavesProgress('{"behaviors":{"GameRules":{"save":"on"}}}')).toBe(true)
    expect(gameSavesProgress('{"behaviors":{"GameRules":{"title":true,"save":"off"}}}')).toBe(false)
    expect(gameSavesProgress('{"behaviors":{"GameRules":{"goal":"exit"}}}')).toBe(false)
    expect(gameSavesProgress('game.save.write()')).toBe(true)
    expect(gameSavesProgress('const saveButton = 1')).toBe(false)
  })
})

describe('names and messages', () => {
  it('checks game names like program names', () => {
    expect(gameNameProblem('Capsule rings')).toBeNull()
    expect(gameNameProblem('  ')).toMatch(/Enter a name/)
    expect(gameNameProblem('a/b')).toMatch(/cannot contain/)
    expect(gameNameProblem('game.')).toMatch(/period/)
    expect(gameNameProblem('CON')).toMatch(/reserved/)
    expect(defaultGameName('My: Game?')).toBe('My Game')
    expect(defaultGameName('...')).toBe('My Game')
    expect(defaultExportFolder('/home/me/Documents', 'Capsule rings')).toBe(join('/home/me/Documents', 'Foliage Exports', 'Capsule rings'))
  })

  it('describes code errors and disk problems in plain words', () => {
    expect(describeBuildMessage({ text: 'Expected ";"', file: 'behaviors/Player.ts', line: 4 })).toBe('behaviors/Player.ts line 4: Expected ";"')
    expect(describeBuildMessage({ text: 'No output' })).toBe('No output')
    expect(plainError(Object.assign(new Error('x'), { code: 'ENOSPC' }))).toMatch(/disk is full/)
    expect(plainError(Object.assign(new Error('x'), { code: 'EBUSY', path: 'C:\\a\\b\\Game.exe' }))).toMatch(/in use/)
  })
})

describe('the exported game program (shell)', () => {
  it('serves only safe paths of its own origin', () => {
    expect(routeRequest('age-game://game/')).toBe('index.html')
    expect(routeRequest('age-game://game/index.html?x=1')).toBe('index.html')
    expect(routeRequest('age-game://game/game.js')).toBe('game.js')
    expect(routeRequest('age-game://game/project/assets/Hero%20Walk.png')).toBe('project/assets/Hero Walk.png')
    expect(routeRequest('age-game://game/engine/motion-packs/quaternius-ual1/UAL1_Standard.glb')).toBe('engine/motion-packs/quaternius-ual1/UAL1_Standard.glb')
    for (const bad of [
      'age-game://game/project/..%2Fsecret', 'age-game://game/project/a%5Cb',
      'age-game://other/game.js', 'age-game://game:81/game.js', 'https://game/game.js', 'age-game://game/.env', 'age-game://game/project/%E0%A4%A',
      'age-game://game/project//x.png', 'age-game://game/project/C%3A/x.png', 'not a url',
    ]) expect(routeRequest(bad)).toBeNull()
  })

  it('cannot climb out of the game folder: dot segments are resolved inside the origin first', () => {
    expect(routeRequest('age-game://game/project/%2e%2e/%2e%2e/secret.txt')).toBe('secret.txt')
    expect(routeRequest('age-game://game/../../../Windows/win.ini')).toBe('Windows/win.ini')
  })

  it('lets the page reach only its own origin, data: and blob:', () => {
    for (const ok of ['age-game://game/index.html', 'data:image/png;base64,AAAA', 'blob:age-game://game/1234']) expect(allowedUrl(ok)).toBe(true)
    for (const bad of ['https://example.com/x.js', 'http://localhost:3000/', 'wss://x.io', 'file:///C:/Windows/win.ini', 'age-game://other/x', 'blob:https://evil.com/1']) expect(allowedUrl(bad)).toBe(false)
  })

  it('knows content types and byte ranges', () => {
    expect(mimeType('a/b.WASM')).toBe('application/wasm')
    expect(mimeType('x.unknown')).toBe('application/octet-stream')
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 })
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=200-', 100)).toBe('unsatisfiable')
    expect(parseRange(null, 100)).toBeNull()
  })
})

describe('the program files an export copies', () => {
  it('keeps Electron but not the editor app, other programs or most languages (Windows)', () => {
    const keep = (path: string) => keepRuntimeFile(path, 'win32', 'Foliage.exe')
    for (const ok of ['Foliage.exe', 'ffmpeg.dll', 'icudtl.dat', 'resources.pak', 'v8_context_snapshot.bin', 'locales', 'locales/en-US.pak', 'LICENSES.chromium.html', 'LICENSE', 'vk_swiftshader_icd.json']) expect(keep(ok)).toBe(true)
    for (const no of ['resources', 'resources/app.asar', 'resources/engine/runtime/boot.ts', 'resources/default_app.asar', 'Uninstall Foliage.exe', 'locales/de.pak', 'debug.log']) expect(keep(no)).toBe(false)
  })

  it('keeps the macOS app bundle without its app and resources', () => {
    const keep = (path: string) => keepRuntimeFile(path, 'darwin', 'Electron.app')
    for (const ok of ['Contents', 'Contents/Info.plist', 'Contents/MacOS/Electron', 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework', 'Contents/Resources', 'Contents/Resources/en.lproj', 'Contents/Resources/electron.icns']) expect(keep(ok)).toBe(true)
    for (const no of ['Contents/Resources/default_app.asar', 'Contents/Resources/app.asar', 'Contents/Resources/engine', 'Other']) expect(keep(no)).toBe(false)
  })

  it('finds the runtime: the env folder, a packaged copy, the dev dist, else the running app', () => {
    const root = temp()
    const dist = join(root, 'node_modules', 'electron', 'dist')
    mkdirSync(dist, { recursive: true })
    writeFileSync(join(dist, 'electron.exe'), '')
    const app = join(root, 'Foliage')
    mkdirSync(app)
    writeFileSync(join(app, 'Foliage.exe'), '')
    expect(findRuntimeSource({ platform: 'win32', nodeModulesDir: join(root, 'node_modules'), execPath: join(app, 'Foliage.exe'), env: {} })).toEqual({ dir: dist, executable: 'electron.exe', origin: 'electron-dist' })
    expect(findRuntimeSource({ platform: 'win32', nodeModulesDir: null, execPath: join(app, 'Foliage.exe'), env: {} })).toEqual({ dir: app, executable: 'Foliage.exe', origin: 'running-app' })
    expect(findRuntimeSource({ platform: 'win32', nodeModulesDir: null, execPath: join(app, 'Foliage.exe'), env: { FOLIAGE_EXPORT_RUNTIME: dist } })?.origin).toBe('env')
    const packaged = join(app, 'resources', 'game-runtime')
    mkdirSync(packaged, { recursive: true })
    writeFileSync(join(packaged, 'electron.exe'), '')
    expect(findRuntimeSource({ platform: 'win32', resourcesPath: join(app, 'resources'), nodeModulesDir: null, execPath: join(app, 'Foliage.exe'), env: {} })?.origin).toBe('packaged')
    expect(electronExecutableName('darwin')).toBe('Electron.app')
    expect(gameExecutableName('Capsule rings', 'win32')).toBe('Capsule rings.exe')
    expect(gameExecutableName('Capsule rings', 'darwin')).toBe('Capsule rings.app')
  })
})

describe('zip writer', () => {
  it('writes an archive the zip reader takes back byte for byte', async () => {
    const root = temp()
    const game = join(root, 'Capsule rings')
    mkdirSync(join(game, 'resources', 'app'), { recursive: true })
    const big = Buffer.alloc(300_000)
    for (let i = 0; i < big.length; i++) big[i] = (i * 7) % 251
    writeFileSync(join(game, 'Capsule rings.exe'), big)
    writeFileSync(join(game, 'resources', 'app', 'main.js'), 'console.log("hi")\n')
    writeFileSync(join(game, 'empty.txt'), '')
    writeFileSync(join(game, 'Ünïcode name.txt'), 'ü')
    const target = join(root, 'out.zip')
    let seen = 0
    const size = await writeZip(target, await listForZip(game, 'Capsule rings'), (bytes) => (seen = bytes))
    const data = readFileSync(target)
    expect(size).toBe(data.length)
    expect(seen).toBe(big.length + 18 + 0 + 2)
    const entries = readZip(new Uint8Array(data))
    const byName = new Map(entries.map((e) => [e.name, e]))
    expect([...byName.keys()].sort()).toEqual(['Capsule rings/Capsule rings.exe', 'Capsule rings/empty.txt', 'Capsule rings/resources/app/main.js', 'Capsule rings/Ünïcode name.txt'].sort())
    expect(Buffer.from(byName.get('Capsule rings/Capsule rings.exe')!.read()).equals(big)).toBe(true)
    expect(Buffer.from(byName.get('Capsule rings/resources/app/main.js')!.read()).toString()).toBe('console.log("hi")\n')
    expect(byName.get('Capsule rings/empty.txt')!.read().length).toBe(0)
  })

  it('stores DOS dates', () => {
    expect(dosDateTime(new Date(2026, 10, 16, 13, 45, 30))).toEqual({ time: (13 << 11) | (45 << 5) | 15, date: (46 << 9) | (11 << 5) | 16 })
  })
})

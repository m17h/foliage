/**
 * End to end, opt in (it copies ~300 MB per game and opens game windows):
 *
 *   FOLIAGE_EXPORT_E2E=<output folder> npx vitest run src/main/export/export.e2e.test.ts
 *
 * Exports all demos, and the small test projects (src/test-projects), with the real Electron program files, starts each
 * exported program in check mode (FOLIAGE_GAME_CHECK) and checks that the
 * game ran: its scene loaded, time passed, nothing tried to reach the network.
 * Leaves screenshot.png, console.log and check.json per demo in the output folder.
 * On Windows, unzip the sendable archives into a clean location and start that copy.
 * Add FOLIAGE_WINDOWS_E2E=<absolute path to Playwright> to play, close and
 * relaunch those games from their actual extracted executables.
 * FOLIAGE_KEEP_TESTED_ZIPS=1 retains those Windows and web ZIPs after success.
 * Runs on the system it is on (Windows, macOS or Linux).
 */
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { DEMO_IDS, demoInfo, type DemoId } from '@shared/demos'
import { parseScene } from '@shared/scene'
import type { ExportPlatform } from '@shared/export'
import { PROJECT_MANIFEST_FILE } from '@shared/project'
import { repoLayout } from '../game/engine-paths'
import { PackStore } from '../motion/packs'
import { buildDemoFiles } from '../project/templates'
import { exportGame } from './run'
import { readWindowsExeInfo } from './exe-resources'
import { findRuntimeSource } from './runtime-files'

const out = process.env.FOLIAGE_EXPORT_E2E
const repo = resolve(import.meta.dirname, '../../..')
const engine = repoLayout(repo)
const platform = (process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux') as ExportPlatform
const work = out ? mkdtempSync(join(tmpdir(), 'foliage-export-e2e-')) : ''
afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true })
})

function runGame(program: string, checkDir: string, ms: number): Promise<number | null> {
  const executable = platform === 'darwin' ? join(program, 'Contents', 'MacOS', 'Electron') : program
  return new Promise((resolvePromise, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env, FOLIAGE_GAME_CHECK: checkDir, FOLIAGE_GAME_CHECK_MS: String(ms) }
    // Set by some hosts (editors, tools built on Electron); it would make the game's program act as Node.
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(executable, ['--mute-audio'], { env, stdio: 'ignore' })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('The exported game did not finish its check in time.'))
    }, ms + 60_000)
    child.on('error', reject)
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolvePromise(code)
    })
  })
}

/** Game code that tries to reach the internet: the export must stop all of it, and the game must still run. */
const NETWORK_PROBE = `console.log('probe: start')
fetch('https://example.com/').then(() => console.log('probe: NETWORK REACHED')).catch(() => console.log('probe: fetch blocked'))
const img = new Image()
img.onload = () => console.log('probe: IMAGE LOADED')
img.onerror = () => console.log('probe: image blocked')
img.src = 'http://example.com/pixel.png'
try { const ws = new WebSocket('wss://example.com/'); ws.onopen = () => console.log('probe: SOCKET OPEN') } catch { console.log('probe: socket blocked') }
export {}
`

const TEST_PROJECTS = ['capsule-rings', 'lantern-platformer', 'top-down-map'] as const
const isDemo = (id: string): id is DemoId => (DEMO_IDS as readonly string[]).includes(id)

describe.skipIf(!out)('exported games run on their own', () => {
  it.each([...DEMO_IDS, ...TEST_PROJECTS, 'network-probe'] as const)('%s', async (which) => {
    const project = join(work, 'projects', which)
    if (isDemo(which)) {
      for (const [path, data] of buildDemoFiles(demoInfo(which).title, which)) {
        mkdirSync(dirname(join(project, path)), { recursive: true })
        writeFileSync(join(project, path), data)
      }
    } else cpSync(join(repo, 'src/test-projects', which === 'network-probe' ? 'capsule-rings' : which), project, { recursive: true })
    if (which === 'network-probe') writeFileSync(join(project, 'behaviors', 'NetworkProbe.ts'), NETWORK_PROBE)
    const manifest = JSON.parse(readFileSync(join(project, PROJECT_MANIFEST_FILE), 'utf8'))
    const title: string = manifest.name
    const runtime = findRuntimeSource({ platform, nodeModulesDir: engine.nodeModulesDir, execPath: process.execPath })
    expect(runtime?.origin).toBe('electron-dist')
    const packs = new PackStore(join(work, 'user-packs'), join(repo, 'resources', 'motion-packs'))
    const result = await exportGame({ folder: join(work, 'exports', which), web: true }, {
      project: { path: project, name: title, manifest },
      engine,
      runtime,
      platform,
      documentsDir: work,
      readPackFile: (id, file) => packs.read(id, file),
    })
    if (!result.ok) throw new Error(result.error)
    const s = result.summary
    if (!s.program) throw new Error('Missing desktop program')
    const checkDir = join(out!, which)
    rmSync(checkDir, { recursive: true, force: true })
    let program = s.program
    if (platform === 'win32') {
      if (!s.zipPath || !s.webZipPath) throw new Error('Missing desktop or web archive')
      const clean = join(work, 'unpacked', which)
      const web = join(work, 'site', which)
      // Use the platform reader to catch mistakes in our own ZIP writer.
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
        "$ErrorActionPreference = 'Stop'",
        'Add-Type -AssemblyName System.IO.Compression.FileSystem',
        '[IO.Compression.ZipFile]::ExtractToDirectory($env:GAME_ARCHIVE, $env:GAME_DEST)',
        '[IO.Compression.ZipFile]::ExtractToDirectory($env:WEB_ARCHIVE, $env:WEB_DEST)',
      ].join('; ')], {
        windowsHide: true, env: { ...process.env, GAME_ARCHIVE: s.zipPath, GAME_DEST: clean, WEB_ARCHIVE: s.webZipPath, WEB_DEST: web },
      })
      for (const file of ['index.html', 'game.js', 'project/scenes/main.scene.json']) {
        expect(readFileSync(join(web, file)).equals(readFileSync(join(work, 'exports', which, 'web', file)))).toBe(true)
      }
      program = join(clean, title, title + '.exe')
    }
    const code = await runGame(program, checkDir, 16_000)
    expect(code).toBe(0)
    const check = JSON.parse(readFileSync(join(checkDir, 'check.json'), 'utf8'))
    const log = readFileSync(join(checkDir, 'console.log'), 'utf8')
    writeFileSync(join(checkDir, 'summary.json'), JSON.stringify({ ...s, checkedAt: new Date().toISOString() }, null, 2))
    expect(check.title).toBe(title)
    expect(check.url).toBe('age-game://game/index.html')
    expect(check.state?.scene).toBe('scenes/main.scene.json')
    // Title cards draw frames with the simulation clock held until Start or Continue.
    const scene = parseScene(readFileSync(join(project, 'scenes/main.scene.json'), 'utf8'))
    if (!scene.ok) throw new Error(scene.error)
    const titleScreen = scene.doc.entities.some((e) => (e.components.behaviors?.GameRules as { title?: boolean } | undefined)?.title)
    if (titleScreen) expect(check.state?.rules).toBe('title')
    else expect(check.state?.time?.elapsed).toBeGreaterThan(1)
    expect(check.state?.time?.frame).toBeGreaterThan(30)
    expect(check.state?.entities).toBeGreaterThan(3)
    expect(check.state?.canvas).toBe(true)
    // The CSP stops requests before they leave the page; anything past it would be listed here.
    expect(check.blocked).toEqual([])
    if (which === 'network-probe') {
      expect(log).toContain('probe: start')
      expect(log).toContain('probe: fetch blocked')
      expect(log).toContain('probe: image blocked')
      expect(log).not.toMatch(/NETWORK REACHED|IMAGE LOADED|SOCKET OPEN/)
      expect(log).toMatch(/Content Security Policy/)
    } else {
      expect(log).not.toMatch(/\[error\]|Refused to|Content Security Policy|net::ERR/i)
    }
    expect(existsSync(join(checkDir, 'screenshot.png'))).toBe(true)
    if (platform === 'win32') {
      // Explorer shows the game's name and icon, not Electron's.
      const info = await readWindowsExeInfo(program)
      writeFileSync(join(checkDir, 'exe-info.json'), JSON.stringify({ strings: info.strings, iconSizes: info.iconSizes }, null, 2))
      if (info.largestIcon) writeFileSync(join(checkDir, 'exe-icon-256.png'), info.largestIcon)
      expect(info.strings).toMatchObject({ ProductName: title, FileDescription: title, OriginalFilename: `${title}.exe` })
      expect(JSON.stringify(info.strings)).not.toMatch(/Electron|GitHub/i)
      expect(info.iconSizes).toEqual([16, 32, 48, 256])
      expect(s.notes).toEqual([])
      // And as Windows itself reads them: the file's version info and the icon Explorer shows.
      const quote = (path: string) => `'${path.replaceAll("'", "''")}'`
      const script = [
        `$f = ${quote(program)}`,
        'Add-Type -AssemblyName System.Drawing',
        `[System.Drawing.Icon]::ExtractAssociatedIcon($f).ToBitmap().Save(${quote(join(checkDir, 'explorer-icon.png'))})`,
        '(Get-Item $f).VersionInfo | Select-Object ProductName, FileDescription, CompanyName, LegalCopyright, OriginalFilename, ProductVersion | ConvertTo-Json',
      ].join('; ')
      const windows = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }))
      writeFileSync(join(checkDir, 'windows-version-info.json'), JSON.stringify(windows, null, 2))
      expect(windows).toMatchObject({ ProductName: title, FileDescription: title, OriginalFilename: `${title}.exe` })
      expect(windows.CompanyName || null).toBeNull()
      expect(windows.LegalCopyright || null).toBeNull()
      if (process.env.FOLIAGE_WINDOWS_E2E && which !== 'network-probe') {
        execFileSync(process.execPath, [join(repo, 'scripts', 'check-windows-zip.mjs'), which, program, checkDir], {
          stdio: 'inherit', timeout: 150_000,
        })
        // Only the two original archives go to the playtester. Never include
        // the network probe, a player profile, screenshots or the QA reports.
        if (process.env.FOLIAGE_KEEP_TESTED_ZIPS === '1') {
          if (!s.zipPath || !s.webZipPath) throw new Error('Missing tested archives')
          for (const file of [s.zipPath, s.webZipPath]) copyFileSync(file, join(checkDir, basename(file)))
        }
      }
    }
  }, 300_000)
})

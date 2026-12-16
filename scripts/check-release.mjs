#!/usr/bin/env node
/**
 * After a release: installs a Foliage 0.0.1 that looks for updates where shipped
 * copies do, and updates it to the latest release on GitHub (Windows).
 *
 *   node scripts/check-release.mjs        about 3 minutes, downloads the installer
 *
 * Finds the release by itself with the toast, downloads and installs it, and checks that
 * the new version opens from the same folder. scripts/check-update.mjs tests everything that
 * can go wrong, without GitHub, and explains how the real settings are kept safe meanwhile.
 * Screenshots: .shots/release/.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { SETTINGS, UPDATER_CACHE, endProcessesIn, installSilently, launch, listing, powershell, projectsRoot, requireNotInstalled, setAside, sleep, steps, uninstallNow, uninstallSilently } from './lib/installed-app.mjs'
import { compileApp, packageApp } from './lib/package-app.mjs'
import { installerName } from './lib/release-files.mjs'

const OLD = '0.0.1'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const builds = join(root, '.shots', 'release-builds')
const shots = join(root, '.shots', 'release')
const { results, step } = steps()
if (process.platform !== 'win32') {
  console.error('This check installs the Windows installer; run it on Windows.')
  process.exit(2)
}
requireNotInstalled()
if (powershell(`@(Get-Process Foliage -ErrorAction SilentlyContinue).Count`) !== '0') {
  console.error('Foliage is open. Close it first.')
  process.exit(2)
}

const before = [SETTINGS, projectsRoot, UPDATER_CACHE].map(listing)
let exitCode = 0
let work = null
let restore = []
let removeInstall = () => {}
const installDir = () => join(work, 'Foliage')
const exe = () => join(installDir(), 'Foliage.exe')
const fileVersion = () => powershell('(Get-Item -LiteralPath $env:CHECK_EXE -ErrorAction SilentlyContinue).VersionInfo.FileVersion', { CHECK_EXE: exe() })
const windows = () => Number(powershell(`@(Get-Process Foliage -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:CHECK_EXE -and $_.MainWindowTitle }).Count`, { CHECK_EXE: exe() }))
async function until(what, seconds, test) {
  for (const end = Date.now() + seconds * 1000; ; await sleep(400)) {
    const value = await test()
    if (value) return value
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
  }
}
try {
  removeTree(builds)
  mkdirSync(shots, { recursive: true })
  mkdirSync(builds, { recursive: true })
  const app = join(builds, 'app')
  await compileApp(root, app, { version: OLD, quiet: true })
  const config = load(readFileSync(join(root, 'electron-builder.yml'), 'utf8'))
  config.files.find((entry) => entry.from === 'release/app-build').from = relative(root, app).replaceAll('\\', '/')
  config.directories.output = relative(root, join(builds, OLD)).replaceAll('\\', '/')
  config.extraMetadata = { version: OLD }
  writeFileSync(join(builds, 'config.json'), JSON.stringify(config))
  await packageApp(root, ['--win', '--config', join(builds, 'config.json')], { quiet: true })

  work = mkdtempSync(join(tmpdir(), 'foliage-release-check-'))
  const userData = join(work, 'user-data')
  mkdirSync(userData)
  writeFileSync(join(userData, 'migrated-from.json'), '{}\n')
  restore = [setAside(SETTINGS), setAside(UPDATER_CACHE)]
  symlinkSync(userData, SETTINGS, 'junction')
  removeInstall = cleanupOnExit(() => {
    endProcessesIn(work)
    uninstallNow(installDir())
  })
  const install = installSilently(join(builds, OLD, installerName(OLD)), installDir())
  step(`Installs ${OLD}`, install.status === 0 && fileVersion().startsWith(OLD))

  const { app: running, cdp } = await launch(exe(), { userData, shots })
  await cdp.waitFor(`document.body.innerText.includes('Foliage ${version} is available')`, 'the toast', 60_000)
  step('Finds the release on GitHub after opening and says so', true, relative(root, await cdp.shot('1-toast')))
  await cdp.click({ text: 'See update', selector: 'button' })
  await cdp.click({ text: 'Download update', selector: '[data-testid=updates] button' })
  const ready = await until('the download', 600, async () => {
    const now = await cdp.eval(`bridge.invoke('updates:getState')`)
    if (now.error) throw new Error(now.error)
    return now.phase === 'ready' ? now : null
  })
  step('Downloads it from GitHub', ready.latest.version === version, `${ready.latest.size} bytes; ${relative(root, await cdp.shot('2-ready'))}`)
  await cdp.click({ text: 'Restart and install', selector: '[data-testid=updates] button' })
  await until('Foliage to close', 60, () => running.exitCode !== null)
  cdp.close()
  await until('the new version to open', 240, () => windows() > 0 && fileVersion().startsWith(version))
  step('Installs it and opens again by itself', true, `Foliage.exe ${fileVersion()}`)
} catch (error) {
  exitCode = 1
  console.error(`\n${error.message ?? error}`)
}
try {
  if (work) {
    endProcessesIn(work)
    await uninstallSilently(installDir())
  }
  removeInstall()
  for (const put of restore) put()
  step('Your own settings, projects and updater files are as they were', JSON.stringify(before) === JSON.stringify([SETTINGS, projectsRoot, UPDATER_CACHE].map(listing)))
} catch (error) {
  exitCode = 1
  console.error(`\n${error.message ?? error}`)
}
if (work) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
removeTree(builds)
const failed = exitCode || results.some((r) => !r.ok)
console.log(failed ? '\nFAILED' : '\nAll checks passed')
process.exit(failed ? 1 : 0)

#!/usr/bin/env node
/**
 * Updates an installed Foliage for real (Windows): builds two installers,
 * 0.0.1 and 0.0.2, that look for updates on this computer instead of GitHub
 * (the only difference from a shipped build; the app has no test hooks),
 * installs the old one, and updates it with its own buttons.
 *
 *   node scripts/check-update.mjs            about 5 minutes
 *   node scripts/check-update.mjs --keep     keeps the two installers for --reuse
 *   node scripts/check-update.mjs --reuse    uses them again (only the check itself changed)
 *
 * Checks: the automatic check; a cancelled download; a damaged download is
 * refused; nothing is lost when the installer vanished, Windows refuses to
 * start it or another Foliage window is open; an edit that is still being
 * typed survives the update; the app closes, the installer runs
 * and the new version opens by itself from the same folder; one uninstall
 * entry; the Start menu shortcut; projects and settings; the uninstaller.
 * Screenshots: .shots/update/.
 *
 * The app that the installer opens again uses the real settings folder
 * (%APPDATA%\Foliage), because nothing can tell it otherwise. During the check
 * that folder is renamed to Foliage.before-check and a link to the check's own
 * settings takes its place; afterwards it is put back, also after Ctrl+C or a
 * failure (and by the next check, should this one be killed). The updater's
 * folder (%LOCALAPPDATA%\foliage-updater) is kept safe the same way. Refuses to
 * run while Foliage is installed or open. Documents\Foliage Projects is only
 * read, to prove it did not change.
 */
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { cleanupOnExit, formatBytes, removeTree } from './lib/housekeeping.mjs'
import {
  SETTINGS, UPDATER_CACHE, attach, endProcessesIn, freePort, installSilently, launch, listing, powershell, projectsRoot, requireNotInstalled,
  setAside, sleep, startMenuLink, steps, uninstallEntries, uninstallNow, uninstallSilently,
} from './lib/installed-app.mjs'
import { compileApp, packageApp } from './lib/package-app.mjs'
import { checkReleaseFiles, installerName } from './lib/release-files.mjs'

const OLD = '0.0.1'
const NEW = '0.0.2'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const builds = join(root, '.shots', 'update-builds')
const portFile = join(builds, 'port.txt')
const shots = join(root, '.shots', 'update')
const reuse = process.argv.includes('--reuse')
const keep = process.argv.includes('--keep') || reuse
const { results, step } = steps()
const started = Date.now()

if (process.platform !== 'win32') {
  console.error('This check installs the Windows installer; run it on Windows.')
  process.exit(2)
}
requireNotInstalled()
if (powershell(`@(Get-Process Foliage -ErrorAction SilentlyContinue).Count`) !== '0') {
  console.error('Foliage is open. Close it first.')
  process.exit(2)
}

// --- the update server ----------------------------------------------------------------------------
/** What the feed offers now; `wrongChecksum`: latest.yml does not fit the installer; `slow`: time to cancel. */
const feed = { version: OLD, wrongChecksum: false, slow: false, sent: 0 }
const server = createServer((request, response) => {
  const name = basename(new URL(request.url, 'http://localhost').pathname)
  const version = /-(\d+\.\d+\.\d+)\.exe/.exec(name)?.[1] ?? feed.version
  const file = join(builds, version, name)
  if (!/^(latest\.yml|Foliage-Setup-[\d.]+\.exe(\.blockmap)?)$/.test(name) || !existsSync(file)) return response.writeHead(404).end()
  if (name === 'latest.yml') {
    const text = readFileSync(file, 'utf8')
    return response.end(feed.wrongChecksum ? text.replace(/sha512: ./g, (found) => `sha512: ${found.endsWith('A') ? 'B' : 'A'}`) : text)
  }
  const size = statSync(file).size
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? []
  const start = from ? Number(from) : 0
  const end = to ? Math.min(Number(to), size - 1) : size - 1
  response.writeHead(from ? 206 : 200, { 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(from ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) })
  const stream = createReadStream(file, { start, end })
  stream.on('data', (chunk) => {
    if (name.endsWith('.exe')) feed.sent += chunk.length
    if (!feed.slow) return
    stream.pause()
    setTimeout(() => stream.resume(), 50)
  })
  stream.pipe(response)
  response.on('close', () => stream.destroy())
})
/** Listens on the port the two builds know. */
const listen = (port) => new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', () => done(server.address().port)))

// --- the two versions -----------------------------------------------------------------------------
async function build(version, port) {
  const t0 = Date.now()
  const app = join(builds, `app-${version}`)
  await compileApp(root, app, { version, quiet: true })
  // electron-builder.yml with another version, feed and output folder; everything else as shipped.
  const config = load(readFileSync(join(root, 'electron-builder.yml'), 'utf8'))
  const source = config.files.find((entry) => entry.from === 'release/app-build')
  source.from = relative(root, app).replaceAll('\\', '/')
  config.directories.output = relative(root, join(builds, version)).replaceAll('\\', '/')
  config.extraMetadata = { version }
  // One range per request, like GitHub.
  config.win.publish = { provider: 'generic', url: `http://127.0.0.1:${port}`, useMultipleRangeRequest: false }
  const file = join(builds, `config-${version}.json`)
  writeFileSync(file, JSON.stringify(config))
  await packageApp(root, ['--win', '--config', file], { quiet: true })
  removeTree(app)
  removeTree(join(builds, version, 'win-unpacked'))
  const { problems, size } = await checkReleaseFiles(join(builds, version), version)
  step(`Builds ${installerName(version)} with its update files`, !problems.length, problems.join('; ') || `${formatBytes(size)}, ${Math.round((Date.now() - t0) / 1000)} s`)
}

/** The main Foliage programs running from a folder (not their helper processes). */
function running(dir) {
  const out = powershell(`@(Get-CimInstance Win32_Process -Filter "Name='Foliage.exe'" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:CHECK_DIR) -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; @{ pid = $_.ProcessId; exe = $_.ExecutablePath; command = $_.CommandLine; title = $p.MainWindowTitle } }) | ConvertTo-Json -Compress`, { CHECK_DIR: dir })
  return out ? [JSON.parse(out)].flat() : []
}
const fileVersion = (exe) => existsSync(exe) ? powershell('(Get-Item -LiteralPath $env:CHECK_EXE).VersionInfo.FileVersion', { CHECK_EXE: exe }) : 'missing'
async function until(what, seconds, test) {
  for (const end = Date.now() + seconds * 1000; ; await sleep(400)) {
    const value = await test()
    if (value) return value
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
  }
}

let work = null
let exitCode = 0
let restoreSettings = () => {}
let restoreCache = () => {}
/** For a check that is stopped halfway: runs before the folders are put back. */
let removeInstall = () => {}
const installDir = () => join(work, 'Foliage')
const exe = () => join(installDir(), 'Foliage.exe')
const projectsBefore = listing(projectsRoot)
const settingsBefore = listing(SETTINGS)
const cacheBefore = listing(UPDATER_CACHE)
try {
  if (reuse) {
    await listen(Number(readFileSync(portFile, 'utf8')))
  } else {
    removeTree(builds)
    mkdirSync(builds, { recursive: true })
    const port = await listen(0)
    writeFileSync(portFile, String(port))
    await build(OLD, port)
    await build(NEW, port)
  }

  // With a space, as in many people's names.
  work = mkdtempSync(join(tmpdir(), 'foliage-update check-'))
  rmSync(shots, { recursive: true, force: true })
  mkdirSync(shots, { recursive: true })
  const userData = join(work, 'user-data')
  const projects = join(work, 'projects')
  mkdirSync(userData)
  mkdirSync(projects)
  // Nothing is copied over from settings saved under the product's old name.
  writeFileSync(join(userData, 'migrated-from.json'), '{}\n')
  restoreSettings = setAside(SETTINGS)
  symlinkSync(userData, SETTINGS, 'junction')
  restoreCache = setAside(UPDATER_CACHE)
  removeInstall = cleanupOnExit(() => {
    endProcessesIn(work)
    uninstallNow(installDir())
  })

  // --- the old version ----------------------------------------------------------------------------
  const install = installSilently(join(builds, OLD, installerName(OLD)), installDir())
  step(`Installs ${OLD}`, install.status === 0 && fileVersion(exe()).startsWith(OLD), installDir())

  let { app, cdp, port } = await launch(exe(), { userData, shots })
  const state = () => cdp.eval(`bridge.invoke('updates:getState')`)
  const phase = async (wanted, seconds = 60) => until(`the update to be "${wanted}"`, seconds, async () => {
    const now = await state()
    return now.phase === wanted ? now : null
  })
  const button = (text) => cdp.click({ text, selector: '[data-testid=updates] button' })
  const note = (text) => cdp.waitFor(`document.querySelector('[data-testid=updates]')?.textContent.includes(${JSON.stringify(text)})`, `"${text}"`, 60_000)
  const intact = () => app.exitCode === null && running(installDir()).length > 0 && fileVersion(exe()).startsWith(OLD)

  await cdp.waitFor(`document.body.innerText.includes('New project') && document.body.innerText.includes('Version ${OLD}')`, 'the welcome screen', 60_000)
  const first = await phase('current')
  step('Checks by itself after opening, finds nothing newer', first.how === 'install' && first.checkedAt > 0 && !first.error)

  await cdp.click({ text: 'New project' })
  await cdp.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('Kind of game')`, 'the New project dialog')
  await cdp.fill(`[role=dialog] input:not([placeholder])`, 'Update Check')
  await cdp.fill(`[role=dialog] input[placeholder="Choose a folder"]`, projects)
  await cdp.click({ text: '2D game', selector: '[role=radio]' })
  await cdp.click({ text: 'Create project', selector: '[role=dialog] button' })
  await cdp.waitFor(`!document.querySelector('[role=dialog]') && document.body.innerText.includes('Update Check')`, 'the new project to open', 60_000)
  // Where the editor keeps its own settings (panels, layout).
  await cdp.eval(`localStorage.setItem('foliage.update-check', 'kept')`)

  // --- downloads that must not install ------------------------------------------------------------
  feed.version = NEW
  await cdp.click({ text: 'Help', selector: 'button' })
  await cdp.click({ text: 'Check for updates', selector: '[role=menuitem]' })
  const found = await phase('available')
  await note(`Foliage ${NEW} is available`)
  step('Finds the new version', found.latest.version === NEW && found.latest.size === statSync(join(builds, NEW, installerName(NEW))).size && Boolean(found.latest.date), relative(root, await cdp.shot('1-available')))

  feed.slow = true
  await button('Download update')
  await until('the download to get going', 60, async () => (await state()).percent > 0)
  await cdp.shot('2-downloading')
  await button('Cancel')
  const cancelled = await phase('available', 20)
  feed.slow = false
  step('Cancels a download', !cancelled.error && cancelled.percent === 0 && intact())

  feed.wrongChecksum = true
  await button('Check for updates')
  await phase('available')
  await button('Download update')
  await note('The download was damaged. Try again.')
  const pending = join(UPDATER_CACHE, 'pending')
  const left = existsSync(pending) ? readdirSync(pending).filter((name) => name.endsWith('.exe')) : []
  step('Refuses a damaged download', (await state()).phase === 'available' && !left.length && intact(), relative(root, await cdp.shot('3-damaged')))

  feed.wrongChecksum = false
  feed.sent = 0
  await button('Check for updates')
  await phase('available')
  await button('Download update')
  await phase('ready', 120)
  step('Downloads the update', intact(), `${formatBytes(feed.sent)} of ${formatBytes(found.latest.size)} sent (the rest was the same); ${relative(root, await cdp.shot('4-ready'))}`)

  rmSync(join(pending, installerName(NEW)))
  await button('Restart and install')
  await note('Download it again')
  step('Stays open when the downloaded installer is gone', (await state()).phase === 'available' && intact(), relative(root, await cdp.shot('5-installer-gone')))
  await button('Download update')
  await phase('ready', 120)

  const other = await launch(exe(), { userData: join(work, 'other-user-data'), shots })
  await button('Restart and install')
  await note('Another Foliage window is open')
  step('Waits while another Foliage window is open', (await state()).phase === 'ready' && intact())
  await other.cdp.send('Browser.close').catch(() => undefined)
  await until('the other window to close', 30, () => other.app.exitCode !== null)

  const blocked = join(pending, installerName(NEW))
  spawnSync('icacls', [blocked, '/deny', '*S-1-1-0:(X)'], { stdio: 'ignore' })
  await button('Restart and install')
  await until('Foliage to close', 60, () => app.exitCode !== null)
  cdp.close()
  cdp = await attach(port, shots)
  await cdp.waitFor(`document.body.innerText.includes('Version ${OLD}')`, 'the welcome screen', 60_000)
  step('Opens again as it was when Windows refuses to start the installer', fileVersion(exe()).startsWith(OLD) && running(installDir()).length === 1)
  spawnSync('icacls', [blocked, '/remove:d', '*S-1-1-0'], { stdio: 'ignore' })
  feed.sent = 0
  await phase('available')
  await cdp.click({ text: 'Update Check', selector: 'button' })
  await cdp.waitFor(`document.querySelector('[role=treeitem]')`, 'the project', 60_000)
  await cdp.click({ text: 'Help', selector: 'button' })
  await cdp.click({ text: 'Check for updates', selector: '[role=menuitem]' })
  await note(`Foliage ${NEW} is available`)
  await button('Download update')
  await phase('ready', 120)
  step('Uses the installer it already had', feed.sent === 0)

  // --- the update, in the middle of typing a name -------------------------------------------------
  await cdp.click({ text: 'Close', selector: '[role=dialog] button' })
  await cdp.waitFor(`!document.querySelector('[role=dialog]')`, 'Settings to close')
  await cdp.click(`[role=treeitem]`)
  await cdp.click(`input[aria-label=Name]`)
  await cdp.eval(`document.activeElement.select()`)
  await cdp.send('Input.insertText', { text: 'Typed before the update' })
  await sleep(1000)
  const scene = join(projects, 'Update Check', 'scenes', 'main.scene.json')
  const edited = () => readFileSync(scene, 'utf8').includes('Typed before the update')
  const pendingEdit = await cdp.eval(`document.activeElement.value === 'Typed before the update'`) && !edited()
  await cdp.shot('6-typing')
  const [before] = running(installDir())
  const closing = Date.now()
  await cdp.eval(`void bridge.invoke('updates:install')`)
  await until('Foliage to close', 60, () => !running(installDir()).some((p) => p.pid === before.pid))
  cdp.close()
  const closed = Date.now()
  step('Saves an edit that was still being typed, then closes', pendingEdit && edited(), `closed after ${((closed - closing) / 1000).toFixed(1)} s`)

  // --- the new version ----------------------------------------------------------------------------
  const [opened] = await until('the new version to open', 240, () => {
    const all = running(installDir()).filter((p) => p.pid !== before.pid && p.title)
    return all.length ? all : null
  })
  step('Installs in the same folder and opens again by itself', fileVersion(exe()).startsWith(NEW) && opened.exe.toLowerCase() === exe().toLowerCase(),
    `Foliage.exe ${fileVersion(exe())}, window "${opened.title}", ${((Date.now() - closed) / 1000).toFixed(0)} s after closing`)
  const entries = powershell(`Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | Where-Object { $_.DisplayName -like 'Foliage*' } | ForEach-Object { $_.DisplayVersion }`)
  step('Has one uninstall entry, for the new version', uninstallEntries().length === 1 && entries === NEW, entries)

  // Like clicking its close button.
  await sleep(3000)
  spawnSync('taskkill', ['/pid', String(opened.pid)], { stdio: 'ignore' })
  await until('the reopened Foliage to close', 60, () => !running(installDir()).length)

  const target = powershell('(New-Object -ComObject WScript.Shell).CreateShortcut($env:CHECK_LINK).TargetPath', { CHECK_LINK: startMenuLink })
  port = freePort()
  powershell('Start-Process -FilePath $env:CHECK_LINK -ArgumentList $env:CHECK_ARGS', { CHECK_LINK: startMenuLink, CHECK_ARGS: `--remote-debugging-port=${port}` })
  const after = await attach(port, shots)
  await after.waitFor(`document.body.innerText.includes('Version ${NEW}')`, `the welcome screen of ${NEW}`, 60_000)
  step('Opens from the Start menu shortcut', target.toLowerCase() === exe().toLowerCase(), target)
  step('Keeps settings and recent projects', await after.eval(`localStorage.getItem('foliage.update-check') === 'kept'`)
    && await after.waitFor(`document.body.innerText.includes('Update Check')`, 'the project in the list'), relative(root, await after.shot('7-updated')))
  const last = await until('the check of the new version', 30, async () => {
    const now = await after.eval(`bridge.invoke('updates:getState')`)
    return now.phase === 'current' ? now : null
  })
  step('The new version is up to date', last.version === NEW && !last.error)
  await after.click({ text: 'Update Check', selector: 'button' })
  await after.waitFor(`[...document.querySelectorAll('[role=treeitem]')].some((row) => row.textContent.includes('Typed before the update'))`, 'the project with the edit', 60_000)
  step('Opens the project with the edit', edited(), relative(root, await after.shot('8-project')))
  await after.send('Browser.close').catch(() => undefined)
  after.close()
  await until('Foliage to close', 30, () => !running(installDir()).length)
} catch (error) {
  exitCode = 1
  console.error(`\n${error.message ?? error}`)
} finally {
  server.closeAllConnections()
  server.close()
  if (work) endProcessesIn(work)
}

// --- uninstall and clean up -------------------------------------------------------------------------
try {
  if (work && await uninstallSilently(installDir())) {
    step('Uninstalls cleanly (app, Start menu shortcut, uninstall entry, updater files)', !existsSync(exe()) && !existsSync(startMenuLink) && !uninstallEntries().length && !existsSync(UPDATER_CACHE))
  }
} catch (error) {
  exitCode = 1
  console.error(`\n${error.message ?? error}`)
}
try {
  removeInstall()
  restoreSettings()
  restoreCache()
  const same = (before, path) => JSON.stringify(before) === JSON.stringify(listing(path))
  step('Your own settings, projects and updater files are as they were', same(settingsBefore, SETTINGS) && same(projectsBefore, projectsRoot) && same(cacheBefore, UPDATER_CACHE),
    `${settingsBefore.length} settings files, ${projectsBefore.length} project files`)
} catch (error) {
  exitCode = 1
  console.error(`\n${error.message ?? error}`)
}
if (work) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
if (!keep) removeTree(builds)

const failed = exitCode || results.some((r) => !r.ok)
console.log(`\n${failed ? 'FAILED' : 'All checks passed'} in ${Math.round((Date.now() - started) / 1000)} s. Screenshots: ${relative(root, shots)}`)
process.exit(failed ? 1 : 0)

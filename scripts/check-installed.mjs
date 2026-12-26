#!/usr/bin/env node
/**
 * Installs the Windows installer silently into a temp folder, drives the
 * installed app like a user (real mouse and keyboard through Chromium's
 * DevTools protocol; the installed app has no automation hooks), then
 * uninstalls it and checks nothing else was touched.
 *
 *   npm run dist && node scripts/check-installed.mjs [path to Foliage-Setup-<version>.exe]
 *
 * Checks, in order: the welcome screen; a 2D project from the template; Claude
 * Code is detected (or the "Connect Claude Code" steps are shown); Pixel Studio
 * opens and draws; the Kitepost demo opens and plays; the game exports
 * and the exported program runs; the uninstaller removes the app, its Start
 * menu shortcut and its uninstall entry, and leaves every project in
 * Documents\Foliage Projects as it was. Screenshots: .shots/installed/.
 *
 * Writes outside the temp folder (all undone at the end): the Start menu
 * shortcut and uninstall entry (by the installer), and a copy of the
 * Kitepost demo in Documents\Foliage Projects\Demos (only if none exists; it is
 * kept until after the uninstall to prove projects survive, then removed).
 * The app's settings go to a temp folder (--user-data-dir).
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  endProcessesIn, UPDATER_CACHE, documents, installSilently, launch, listing, projectsRoot, requireNotInstalled, setAside, sleep,
  startMenuLink, steps, uninstallEntries, uninstallSilently,
} from './lib/installed-app.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const installer = resolve(process.argv[2] ?? join(root, 'release', version, `Foliage-Setup-${version}.exe`))
const shots = join(root, '.shots', 'installed')
const { results, step } = steps()

if (process.platform !== 'win32') {
  console.error('This check installs the Windows installer; run it on Windows.')
  process.exit(2)
}
if (!existsSync(installer)) {
  console.error(`No installer at ${installer}. Run npm run dist first.`)
  process.exit(2)
}

// --- what must survive -------------------------------------------------------------------------
const projectsBefore = listing(projectsRoot)
const demoCopy = join(projectsRoot, 'Demos', 'Kitepost')
const demosExisted = existsSync(join(projectsRoot, 'Demos'))
if (existsSync(demoCopy)) {
  console.error(`A Kitepost copy already exists at ${demoCopy}; this check would open it. Move it away first.`)
  process.exit(2)
}
requireNotInstalled()

const work = mkdtempSync(join(tmpdir(), 'foliage-installed-'))
const installDir = join(work, 'Foliage')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
// The installer keeps a copy of itself there and the uninstaller removes it: an earlier install's copy stays as it was.
const restoreUpdaterCache = setAside(UPDATER_CACHE)

let app = null
let cdp = null
let exitCode = 0
const started = Date.now()
try {
  // --- install ---------------------------------------------------------------------------------
  const t0 = Date.now()
  const install = installSilently(installer, installDir)
  step('Installs silently, without admin rights', install.status === 0 && existsSync(join(installDir, 'Foliage.exe')), `exit ${install.status}, ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  step('Adds a Start menu shortcut and an uninstall entry', existsSync(startMenuLink) && uninstallEntries().length === 1)
  const size = readdirSync(installDir, { recursive: true }).map(String).reduce((n, f) => { const s = statSync(join(installDir, f)); return n + (s.isFile() ? s.size : 0) }, 0)
  console.log(`  installed size: ${(size / 1024 / 1024).toFixed(0)} MB`)

  // --- launch ----------------------------------------------------------------------------------
  ;({ app, cdp } = await launch(join(installDir, 'Foliage.exe'), { userData: join(work, 'user-data'), shots }))

  // 1. Welcome
  await cdp.waitFor(`document.body.innerText.includes('New project') && document.body.innerText.includes('Version ${version}')`, 'the welcome screen', 60_000)
  step('Starts and shows the welcome screen', true, relative(root, await cdp.shot('1-welcome')))

  // 2. New 2D project from the template, into the temp folder
  const projectsDir = join(work, 'projects')
  mkdirSync(projectsDir)
  await cdp.click({ text: 'New project' })
  await cdp.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('Kind of game')`, 'the New project dialog')
  await cdp.fill(`[role=dialog] input:not([placeholder])`, 'Install Check')
  await cdp.fill(`[role=dialog] input[placeholder="Choose a folder"]`, projectsDir)
  await cdp.click({ text: '2D game', selector: '[role=radio]' })
  await cdp.click({ text: 'Create project', selector: '[role=dialog] button' })
  await cdp.waitFor(`!document.querySelector('[role=dialog]') && document.body.innerText.includes('Install Check')`, 'the new project to open', 60_000)
  const scene = JSON.parse(readFileSync(join(projectsDir, 'Install Check', 'scenes', 'main.scene.json'), 'utf8'))
  step('Creates a 2D project from the template', scene.mode === '2d', relative(root, await cdp.shot('2-new-project')))

  // 3. Claude Code: detected, or clear steps to get it
  const claude = await cdp.waitFor(`(() => { const t = document.body.innerText; if (t.includes('Looking for Claude Code')) return null; return t.includes('Connect Claude Code') ? 'missing' : t.includes('Sign in to Claude Code') ? 'signed out' : (document.querySelector('textarea') ? 'ready' : null) })()`, 'the Claude Code check', 60_000)
  step('Checks for Claude Code', true, `${claude === 'ready' ? 'found and ready (chat box shown)' : claude === 'missing' ? 'not installed: the panel shows "Connect Claude Code" with install steps' : 'installed but signed out: the panel says how to sign in'}; ${relative(root, await cdp.shot('3-claude'))}`)

  // 4. Pixel Studio: new picture, draw a stroke
  // The loading screen covers the window until the project is ready; a click on it goes nowhere.
  await cdp.waitFor(`!document.querySelector('[data-testid=project-loading]')`, 'the loading screen to go', 90_000)
  await sleep(500)
  await cdp.click(`button[aria-label='Add object']`)
  await cdp.click({ text: 'New pixel art', selector: '[role=menuitem]' })
  await cdp.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('New pixel art')`, 'the New pixel art dialog')
  await cdp.fill(`[role=dialog] input`, 'Moss')
  await cdp.click({ text: 'Create and open', selector: '[role=dialog] button' })
  await cdp.waitFor(`!document.querySelector('[role=dialog]') && document.querySelector("button[aria-label^='Pencil']")`, 'Pixel Studio', 60_000)
  const pixelFile = join(projectsDir, 'Install Check', 'art', 'moss.pixel.json')
  for (const until = Date.now() + 15_000; !existsSync(pixelFile) && Date.now() < until; ) await sleep(200)
  const blankPicture = existsSync(pixelFile) ? readFileSync(pixelFile, 'utf8') : ''
  await cdp.click(`button[aria-label^='Pencil']`)
  const canvas = await cdp.eval(`(() => { const c = [...document.querySelectorAll('canvas.touch-none')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  await cdp.drag([canvas.x - 70, canvas.y + 30], [canvas.x + 70, canvas.y + 50])
  await cdp.waitFor(`[...document.querySelectorAll('button[aria-label]')].some((b) => /^Undo\\b/.test(b.getAttribute('aria-label')) && !b.disabled)`, 'the stroke to become an undo step')
  const savedStroke = () => existsSync(pixelFile) && readFileSync(pixelFile, 'utf8') !== blankPicture
  for (const until = Date.now() + 15_000; !savedStroke() && Date.now() < until; ) await sleep(200)
  step('Opens Pixel Studio, draws, and the drawing is saved', Boolean(blankPicture) && savedStroke(), relative(root, await cdp.shot('4-pixel-studio')))
  await cdp.click({ text: 'Close', selector: 'button' })

  // 5. Kitepost demo, Play and Stop
  await cdp.click({ text: 'File', selector: 'button' })
  await cdp.click({ text: 'Open demo', selector: '[role=menuitem]' })
  await cdp.click({ text: 'Kitepost', selector: '[role=menuitem]' })
  await cdp.waitFor(`document.body.innerText.includes('Kitepost') && document.querySelector("[aria-label='Play controls'] button")`, 'the demo to open', 90_000)
  // Its name shows while it is still being copied.
  const demoScene = join(demoCopy, 'scenes', 'main.scene.json')
  for (const until = Date.now() + 60_000; !existsSync(demoScene) && Date.now() < until; ) await sleep(200)
  await cdp.waitFor(`document.querySelector('header')?.textContent.includes('Kitepost')`, 'the demo in the title bar', 60_000)
  step('Opens the Kitepost demo', existsSync(demoScene), relative(documents, demoCopy))
  // A click in the very moment the demo opens is lost.
  await cdp.waitFor(`!document.querySelector('[data-testid=project-loading]')`, 'the loading screen to go', 90_000)
  await sleep(500)
  await cdp.click({ text: 'Play', selector: `[aria-label='Play controls'] button` })
  await cdp.waitFor(`document.querySelector("[aria-label='Play controls'] button")?.getAttribute('aria-label') === 'Stop'`, 'Play to start', 120_000)
  let frames
  for (const until = Date.now() + 60_000; !(frames > 60); ) {
    frames = await cdp.gameEval('window.__game && window.__game.running && window.__game.totalFrames')
    if (Date.now() > until) break
    await sleep(250)
  }
  step('Plays the game', frames > 60, `${frames ?? 0} frames; ${relative(root, await cdp.shot('5-playing'))}`)
  await cdp.click({ text: 'Stop', selector: `[aria-label='Play controls'] button` })
  await cdp.waitFor(`document.querySelector("[aria-label='Play controls'] button")?.getAttribute('aria-label') === 'Play'`, 'Stop')

  // 6. Export the demo, then run the exported program
  const exportDir = join(work, 'exports', 'Kitepost')
  await cdp.click({ text: 'File', selector: 'button' })
  await cdp.click({ text: 'Export game', selector: '[role=menuitem]' })
  await cdp.waitFor(`[...document.querySelectorAll('#export-game-form input')].some((i) => /Foliage Exports/.test(i.value))`, 'the Export game dialog')
  await cdp.fill(`#export-game-form input.font-mono`, exportDir)
  const exportStart = Date.now()
  await cdp.click({ text: 'Export', selector: '[role=dialog] button[type=submit]' })
  await cdp.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('is ready')`, 'the export to finish', 300_000)
  const exe = join(exportDir, 'Kitepost', 'Kitepost.exe')
  step('Exports the game', existsSync(exe), `${((Date.now() - exportStart) / 1000).toFixed(0)} s; ${relative(root, await cdp.shot('6-exported'))}`)
  const check = join(work, 'game-check')
  mkdirSync(check)
  const run = spawnSync(exe, [], { env: { ...process.env, FOLIAGE_GAME_CHECK: check, FOLIAGE_GAME_CHECK_MS: '8000' }, timeout: 90_000, stdio: 'ignore' })
  const report = existsSync(join(check, 'check.json')) ? JSON.parse(readFileSync(join(check, 'check.json'), 'utf8')) : null
  if (existsSync(join(check, 'screenshot.png'))) copyFileSync(join(check, 'screenshot.png'), join(shots, '7-exported-game.png'))
  const errors = existsSync(join(check, 'console.log')) ? readFileSync(join(check, 'console.log'), 'utf8').split(/\r?\n/).filter((l) => /error/i.test(l)) : []
  step('The exported game runs on its own', run.status === 0 && Boolean(report), `exit ${run.status}; ${JSON.stringify(report).slice(0, 160)}${errors.length ? `; console errors: ${errors.slice(0, 3).join(' | ')}` : ''}; .shots/installed/7-exported-game.png`)

  // --- quit --------------------------------------------------------------------------------------
  await cdp.send('Browser.close').catch(() => undefined)
  cdp.close()
} catch (error) {
  exitCode = 1
  console.error(`\n${error.message ?? error}`)
  if (cdp) await cdp.shot('failed').then((file) => console.error(`The window then: ${relative(root, file)}`), () => undefined)
} finally {
  // Make sure no Foliage from this install is left running.
  for (let i = 0; i < 20 && app && app.exitCode === null; i++) await sleep(250)
  if (app && app.exitCode === null) spawnSync('taskkill', ['/f', '/t', '/pid', String(app.pid)], { stdio: 'ignore' })
  endProcessesIn(work)
}

// --- uninstall -----------------------------------------------------------------------------------
try {
  if (await uninstallSilently(installDir)) {
    step('Uninstalls cleanly (app, Start menu shortcut, uninstall entry, updater files)', !existsSync(join(installDir, 'Foliage.exe')) && !existsSync(startMenuLink) && uninstallEntries().length === 0 && !existsSync(UPDATER_CACHE))
  }
  const demoSurvived = existsSync(join(demoCopy, 'scenes', 'main.scene.json'))
  const after = listing(projectsRoot).filter((l) => !l.startsWith('Demos'))
  const before = projectsBefore.filter((l) => !l.startsWith('Demos'))
  step('Projects in Documents\\Foliage Projects are untouched', JSON.stringify(after) === JSON.stringify(before) && demoSurvived, `${before.length} files of your projects unchanged; the demo copy made during the check survived the uninstall`)
} catch (error) {
  exitCode = 1
  console.error(`\n${error.message ?? error}`)
} finally {
  // Undo what this check added to Documents.
  rmSync(demoCopy, { recursive: true, force: true })
  if (!demosExisted && existsSync(join(projectsRoot, 'Demos')) && !readdirSync(join(projectsRoot, 'Demos')).length) rmSync(join(projectsRoot, 'Demos'), { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  restoreUpdaterCache()
}

const failed = results.filter((r) => !r.ok).length + (exitCode && !results.some((r) => !r.ok) ? 1 : 0)
console.log(`\n${failed ? 'FAILED' : 'All checks passed'} in ${Math.round((Date.now() - started) / 1000)} s. Screenshots: ${relative(root, shots)}`)
process.exit(failed ? 1 : 0)

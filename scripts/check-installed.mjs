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
 * opens and draws; the Lantern Hollow demo opens and plays; the game exports
 * and the exported program runs; the uninstaller removes the app, its Start
 * menu shortcut and its uninstall entry, and leaves every project in
 * Documents\Foliage Projects as it was. Screenshots: .shots/installed/.
 *
 * Writes outside the temp folder (all undone at the end): the Start menu
 * shortcut and uninstall entry (by the installer), and a copy of the Lantern
 * Hollow demo in Documents\Foliage Projects\Demos (only if none exists; it is
 * kept until after the uninstall to prove projects survive, then removed).
 * The app's settings go to a temp folder (--user-data-dir).
 */
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const installer = resolve(process.argv[2] ?? join(root, 'release', version, `Foliage-Setup-${version}.exe`))
const shots = join(root, '.shots', 'installed')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) throw new Error(`${name}: ${detail}`)
}

if (process.platform !== 'win32') {
  console.error('This check installs the Windows installer; run it on Windows.')
  process.exit(2)
}
if (!existsSync(installer)) {
  console.error(`No installer at ${installer}. Run npm run dist first.`)
  process.exit(2)
}

// --- what must survive -------------------------------------------------------------------------
const documents = join(homedir(), 'Documents')
const projectsRoot = join(documents, 'Foliage Projects')
function listing(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true }).map(String).sort().map((f) => {
    const s = statSync(join(dir, f))
    return `${f}|${s.isDirectory() ? 'dir' : s.size}|${Math.round(s.mtimeMs)}`
  })
}
const projectsBefore = listing(projectsRoot)
const demoCopy = join(projectsRoot, 'Demos', 'Lantern Hollow')
const demosExisted = existsSync(join(projectsRoot, 'Demos'))
if (existsSync(demoCopy)) {
  console.error(`A Lantern Hollow copy already exists at ${demoCopy}; this check would open it. Move it away first.`)
  process.exit(2)
}
function uninstallEntries() {
  const out = spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'Foliage', '/d'], { encoding: 'utf8' })
  return (out.stdout ?? '').split(/\r?\n/).filter((l) => /DisplayName\s+REG_SZ\s+Foliage\b/.test(l))
}
if (uninstallEntries().length) {
  console.error('Foliage is already installed for this user. Uninstall it first (this check must not touch a real install).')
  process.exit(2)
}

const work = mkdtempSync(join(tmpdir(), 'foliage-installed-'))
const installDir = join(work, 'Foliage')
const startMenuLink = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Foliage.lnk')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

// --- a small DevTools protocol client ----------------------------------------------------------
class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.waiting = new Map()
    this.contexts = new Map() // `${session}|${id}` -> { session, id, origin }
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve: ok, reject } = this.waiting.get(msg.id)
        this.waiting.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else ok(msg.result)
      } else if (msg.method === 'Runtime.executionContextCreated') {
        const c = msg.params.context
        this.contexts.set(`${msg.sessionId ?? ''}|${c.id}`, { session: msg.sessionId, id: c.id, origin: c.origin })
      } else if (msg.method === 'Runtime.executionContextDestroyed') {
        this.contexts.delete(`${msg.sessionId ?? ''}|${msg.params.executionContextId}`)
      } else if (msg.method === 'Target.attachedToTarget') {
        // Out-of-process frames (the game page): watch their JavaScript worlds too.
        void this.send('Runtime.enable', {}, msg.params.sessionId).catch(() => undefined)
        void this.send('Runtime.runIfWaitingForDebugger', {}, msg.params.sessionId).catch(() => undefined)
      }
    })
  }
  static async connect(url) {
    const ws = new WebSocket(url)
    await new Promise((ok, fail) => {
      ws.addEventListener('open', ok, { once: true })
      ws.addEventListener('error', () => fail(new Error('Could not connect to the app.')), { once: true })
    })
    const cdp = new Cdp(ws)
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    return cdp
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      setTimeout(() => {
        if (this.waiting.delete(id)) reject(new Error(`${method} timed out`))
      }, 60_000)
    })
  }
  async eval(expression, contextId, sessionId) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...(contextId ? { contextId } : {}) }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  async waitFor(expression, what, timeoutMs = 30_000) {
    const until = Date.now() + timeoutMs
    for (;;) {
      const value = await this.eval(`(() => { try { const v = (${expression}); return v instanceof Node ? true : v } catch { return undefined } })()`).catch(() => undefined)
      if (value) return value
      if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`)
      await sleep(150)
    }
  }
  /** Largest value of an expression across the game page's JavaScript worlds (age-game:// frames). */
  async gameEval(expression) {
    let best
    for (const c of this.contexts.values()) {
      if (!String(c.origin).startsWith('age-game:')) continue
      const v = await this.eval(`(() => { try { return (${expression}) } catch { return undefined } })()`, c.id, c.session).catch(() => undefined)
      if (v !== undefined && (best === undefined || v > best)) best = v
    }
    return best
  }
  async mouse(type, x, y, extra = {}) {
    await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra })
  }
  async clickAt(x, y) {
    await this.mouse('mouseMoved', x, y, { button: 'none' })
    await this.mouse('mousePressed', x, y)
    await this.mouse('mouseReleased', x, y)
  }
  /** Real click on the first visible element matching a selector, or whose label/text starts with `text`. */
  async click(target, timeoutMs = 20_000) {
    const box = await this.waitFor(`(() => {
      const target = ${JSON.stringify(target)}
      const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      let el
      if (typeof target === 'string') el = [...document.querySelectorAll(target)].find(visible)
      else {
        const want = target.text.toLowerCase()
        el = [...document.querySelectorAll(target.selector || 'button, [role^=menuitem], [role=radio]')].find((e) => visible(e) && !e.disabled &&
          ((e.getAttribute('aria-label') || '').toLowerCase().startsWith(want) || e.textContent.trim().toLowerCase().startsWith(want)))
      }
      if (!el || el.disabled) return null
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`, `${typeof target === 'string' ? target : `"${target.text}"`} to click`, timeoutMs)
    await this.clickAt(box.x, box.y)
    await sleep(120)
    return box
  }
  async drag(from, to, steps = 16) {
    await this.mouse('mouseMoved', from[0], from[1], { button: 'none' })
    await this.mouse('mousePressed', from[0], from[1])
    for (let i = 1; i <= steps; i++) {
      await this.mouse('mouseMoved', from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps, { buttons: 1 })
      await sleep(16)
    }
    await this.mouse('mouseReleased', to[0], to[1])
  }
  /** Click a text field, select what it holds and type over it (retrying if focus is pulled away). */
  async fill(selector, text) {
    for (let attempt = 0; attempt < 30; attempt++) {
      await this.click(selector)
      const focused = await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (document.activeElement !== el) return false; el.select(); return true })()`)
      if (focused) {
        await this.send('Input.insertText', { text })
        if ((await this.eval(`document.querySelector(${JSON.stringify(selector)}).value`)) === text) return
      }
      await sleep(200)
    }
    throw new Error(`Could not type into ${selector}`)
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    const file = join(shots, `${name}.png`)
    writeFileSync(file, Buffer.from(data, 'base64'))
    return file
  }
  close() {
    this.ws.close()
  }
}

let app = null
let exitCode = 0
const started = Date.now()
try {
  // --- install ---------------------------------------------------------------------------------
  const t0 = Date.now()
  const install = spawnSync(installer, ['/S', `/D=${installDir}`], { stdio: 'ignore', timeout: 300_000 })
  step('Installs silently, without admin rights', install.status === 0 && existsSync(join(installDir, 'Foliage.exe')), `exit ${install.status}, ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  step('Adds a Start menu shortcut and an uninstall entry', existsSync(startMenuLink) && uninstallEntries().length === 1)
  const size = readdirSync(installDir, { recursive: true }).map(String).reduce((n, f) => { const s = statSync(join(installDir, f)); return n + (s.isFile() ? s.size : 0) }, 0)
  console.log(`  installed size: ${(size / 1024 / 1024).toFixed(0)} MB`)

  // --- launch ----------------------------------------------------------------------------------
  const port = 9300 + Math.floor(Math.random() * 500)
  app = spawn(join(installDir, 'Foliage.exe'), [`--remote-debugging-port=${port}`, `--user-data-dir=${join(work, 'user-data')}`], { stdio: 'ignore', detached: false })
  let page
  for (const until = Date.now() + 60_000; !page; ) {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => [])
    page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url))
    if (!page) {
      if (Date.now() > until) throw new Error('The installed app did not open its window (no page after 60 s).')
      await sleep(250)
    }
  }
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined)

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

  // 5. Lantern Hollow demo, Play and Stop
  await cdp.click({ text: 'File', selector: 'button' })
  await cdp.click({ text: 'Open demo', selector: '[role=menuitem]' })
  await cdp.click({ text: 'Lantern Hollow', selector: '[role=menuitem]' })
  await cdp.waitFor(`document.body.innerText.includes('Lantern Hollow') && document.querySelector("[aria-label='Play controls'] button")`, 'the demo to open', 90_000)
  step('Opens the Lantern Hollow demo', existsSync(join(demoCopy, 'scenes', 'main.scene.json')), relative(documents, demoCopy))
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
  const exportDir = join(work, 'exports', 'Lantern Hollow')
  await cdp.click({ text: 'File', selector: 'button' })
  await cdp.click({ text: 'Export game', selector: '[role=menuitem]' })
  await cdp.waitFor(`[...document.querySelectorAll('#export-game-form input')].some((i) => /Foliage Exports/.test(i.value))`, 'the Export game dialog')
  await cdp.fill(`#export-game-form input.font-mono`, exportDir)
  const exportStart = Date.now()
  await cdp.click({ text: 'Export', selector: '[role=dialog] button[type=submit]' })
  await cdp.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('is ready')`, 'the export to finish', 300_000)
  const exe = join(exportDir, 'Lantern Hollow', 'Lantern Hollow.exe')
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
} finally {
  // Make sure no Foliage from this install is left running.
  for (let i = 0; i < 20 && app && app.exitCode === null; i++) await sleep(250)
  if (app && app.exitCode === null) spawnSync('taskkill', ['/f', '/t', '/pid', String(app.pid)], { stdio: 'ignore' })
  // Only programs started from this check's temp folder (never another Foliage or game).
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith('${work.replaceAll("'", "''")}') } | Stop-Process -Force`], { stdio: 'ignore' })
}

// --- uninstall -----------------------------------------------------------------------------------
try {
  const uninstaller = join(installDir, 'Uninstall Foliage.exe')
  if (existsSync(uninstaller)) {
    spawnSync(uninstaller, ['/S'], { stdio: 'ignore', timeout: 120_000 })
    for (const until = Date.now() + 120_000; existsSync(join(installDir, 'Foliage.exe')) && Date.now() < until; ) await sleep(500)
    // The uninstaller hands over to a copy of itself; give it a moment to finish its cleanup.
    for (const until = Date.now() + 30_000; (existsSync(startMenuLink) || uninstallEntries().length) && Date.now() < until; ) await sleep(500)
    step('Uninstalls cleanly (app, Start menu shortcut, uninstall entry)', !existsSync(join(installDir, 'Foliage.exe')) && !existsSync(startMenuLink) && uninstallEntries().length === 0)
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
}

const failed = results.filter((r) => !r.ok).length + (exitCode && !results.some((r) => !r.ok) ? 1 : 0)
console.log(`\n${failed ? 'FAILED' : 'All checks passed'} in ${Math.round((Date.now() - started) / 1000)} s. Screenshots: ${relative(root, shots)}`)
process.exit(failed ? 1 : 0)

/**
 * Installing the Windows installer for a check and driving the installed app
 * like a user, shared by scripts/check-installed.mjs and scripts/check-update.mjs.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { cleanupOnExit, removeTree } from './housekeeping.mjs'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const documents = join(homedir(), 'Documents')
export const projectsRoot = join(documents, 'Foliage Projects')
export const startMenuLink = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Foliage.lnk')
/** The settings of an installed Foliage (--user-data-dir gives it another folder). */
export const SETTINGS = join(process.env.APPDATA ?? '', 'Foliage')
/** Where the installer keeps a copy of itself and updates are downloaded. */
export const UPDATER_CACHE = join(process.env.LOCALAPPDATA ?? '', 'foliage-updater')

/** Prints each check; a failed one throws. */
export function steps() {
  const results = []
  const step = (name, ok, detail = '') => {
    results.push({ name, ok, detail })
    console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
    if (!ok) throw new Error(`${name}: ${detail}`)
  }
  return { results, step }
}

/** Every file in a folder with its size and time, to compare before and after. */
export function listing(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true }).map(String).sort().map((f) => {
    const s = statSync(join(dir, f))
    return `${f}|${s.isDirectory() ? 'dir' : s.size}|${Math.round(s.mtimeMs)}`
  })
}

/** PowerShell's output. `values` are environment variables, so paths need no quoting. */
export function powershell(script, values = {}) {
  const out = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...process.env, ...values } })
  return (out.stdout ?? '').trim()
}

/** Foliage's uninstall entries of this user. */
export function uninstallEntries() {
  const out = spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'Foliage', '/d'], { encoding: 'utf8' })
  return (out.stdout ?? '').split(/\r?\n/).filter((l) => /DisplayName\s+REG_SZ\s+Foliage\b/.test(l))
}

const isThere = (path) => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

const asidePath = (path) => `${path}.before-check`

/** Removes what took the place of a folder that was set aside, and puts that folder back. */
function putBack(path) {
  const kept = asidePath(path)
  const { failed } = removeTree(path)
  if (failed.length) throw new Error(`Could not remove ${path} (in use?). What was there before is in ${kept}: rename it back by hand.`)
  if (isThere(kept)) renameSync(kept, path)
}

/**
 * Moves a folder of the user's out of the way and returns what puts it back exactly as it was
 * (also run when this program is stopped; after a crash, the next check does it), removing
 * whatever took its place.
 */
export function setAside(path) {
  // Fails when a program has the folder open, and then nothing has changed yet.
  if (isThere(path)) renameSync(path, asidePath(path))
  return cleanupOnExit(() => putBack(path))
}

/** A check that was killed leaves its install, and the user's folders set aside: undo both. */
function recoverCutOffCheck() {
  const found = powershell(`Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | Where-Object { $_.DisplayName -like 'Foliage*' } | ForEach-Object { $_.UninstallString }`)
  const [, uninstaller] = /"([^"]+Uninstall Foliage\.exe)"/.exec(found) ?? []
  // Only the checks install into the temp folder.
  if (uninstaller?.toLowerCase().startsWith(join(tmpdir(), 'foliage-').toLowerCase())) {
    const work = dirname(dirname(uninstaller))
    endProcessesIn(work)
    uninstallNow(dirname(uninstaller))
    removeTree(work)
    console.log('Removed the install of a check that was cut off.')
  }
  for (const path of [SETTINGS, UPDATER_CACHE]) {
    if (!isThere(asidePath(path))) continue
    // A link is the check's own; a settings folder may be something newer of the user's.
    if (path === SETTINGS && isThere(path) && !lstatSync(path).isSymbolicLink()) {
      console.error(`A check was cut off: both ${path} and ${asidePath(path)} exist. Keep the right one under the first name, then run this again.`)
      process.exit(2)
    }
    putBack(path)
    console.log(`Put back ${path}, set aside by a check that was cut off.`)
  }
}

/** Ends this check when Foliage is installed: it must not touch a real install. */
export function requireNotInstalled() {
  recoverCutOffCheck()
  if (!uninstallEntries().length && !isThere(startMenuLink)) return
  console.error('Foliage is already installed for this user. Uninstall it first (this check must not touch a real install).')
  process.exit(2)
}

export function installSilently(installer, installDir) {
  // NSIS wants /D= last and never quoted, also when the folder has spaces.
  return spawnSync(installer, ['/S', `/D=${installDir}`], { stdio: 'ignore', timeout: 300_000, windowsVerbatimArguments: true, argv0: `"${installer}"` })
}

/** Runs the uninstaller and waits until it is done. False: there was none. */
export async function uninstallSilently(installDir) {
  const uninstaller = join(installDir, 'Uninstall Foliage.exe')
  if (!existsSync(uninstaller)) return false
  spawnSync(uninstaller, ['/S'], { stdio: 'ignore', timeout: 120_000 })
  for (const until = Date.now() + 120_000; existsSync(join(installDir, 'Foliage.exe')) && Date.now() < until; ) await sleep(500)
  // The uninstaller hands over to a copy of itself; give it a moment to finish its cleanup.
  for (const until = Date.now() + 30_000; (existsSync(startMenuLink) || uninstallEntries().length || existsSync(UPDATER_CACHE)) && Date.now() < until; ) await sleep(500)
  return true
}

/** For a check that is being stopped: uninstalls, if there is something to uninstall, before it returns. */
export function uninstallNow(installDir) {
  const uninstaller = join(installDir, 'Uninstall Foliage.exe')
  // `_?=` makes it run in place instead of handing over to a copy (last and never quoted, like /D=).
  if (existsSync(uninstaller)) spawnSync(uninstaller, ['/S', `_?=${installDir}`], { stdio: 'ignore', timeout: 120_000, windowsVerbatimArguments: true, argv0: `"${uninstaller}"` })
}

/** Ends programs started from a folder of this check (never another Foliage or game). */
export function endProcessesIn(dir) {
  powershell('Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($env:CHECK_DIR) } | Stop-Process -Force', { CHECK_DIR: dir })
}

export const freePort = () => 9300 + Math.floor(Math.random() * 500)

/** Connects to the editor page of a Foliage that was started with this debugging port. */
export async function attach(port, shots) {
  let page
  for (const until = Date.now() + 60_000; !page; ) {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => [])
    page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url))
    if (!page) {
      if (Date.now() > until) throw new Error('The installed app did not open its window (no page after 60 s).')
      await sleep(250)
    }
  }
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl, shots)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined)
  return cdp
}

export async function launch(exe, { userData, shots }) {
  const port = freePort()
  const app = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { stdio: 'ignore', detached: false })
  try {
    return { app, port, cdp: await attach(port, shots) }
  } catch (error) {
    spawnSync('taskkill', ['/f', '/t', '/pid', String(app.pid)], { stdio: 'ignore' })
    throw error
  }
}

// --- a small DevTools protocol client ----------------------------------------------------------
export class Cdp {
  /** `shots`: the folder for `shot()`. */
  constructor(ws, shots) {
    this.ws = ws
    this.shots = shots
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
  static async connect(url, shots) {
    const ws = new WebSocket(url)
    await new Promise((ok, fail) => {
      ws.addEventListener('open', ok, { once: true })
      ws.addEventListener('error', () => fail(new Error('Could not connect to the app.')), { once: true })
    })
    const cdp = new Cdp(ws, shots)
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
    const file = join(this.shots, `${name}.png`)
    writeFileSync(file, Buffer.from(data, 'base64'))
    return file
  }
  close() {
    this.ws.close()
  }
}

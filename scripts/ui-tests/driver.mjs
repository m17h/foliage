/**
 * Drives one Foliage window for the UI tests: launches an automation build
 * (VITE_FOLIAGE_DEV_HOOKS=1) with FOLIAGE_AUTOMATION (a local pipe) and talks to
 * src/main/dev-automation.ts one step at a time. Every helper waits on the
 * app's real state (evals polled until true), never on fixed sleeps.
 */
import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)

export class StepError extends Error {}

export class App {
  /**
   * @param {object} options
   * @param {string} options.mainScript  out/main/index.js of an automation build
   * @param {string} options.userData    empty folder for this window's settings
   * @param {string} options.projectsDir where new projects and demo copies go
   * @param {string} options.shotBase    path prefix for screenshots (…/name → name-<step>.png)
   * @param {string} options.logFile     the app's own output goes here
   * @param {string} [options.size]      window content size, default 1600x980
   * @param {Record<string, string>} [options.env]  extra environment (development seams such as FOLIAGE_BLENDER_FAKE_DOWNLOAD)
   */
  constructor(options) {
    this.options = options
    this.pending = new Map()
    this.nextId = 1
    this.child = null
    this.exited = null
  }

  async start(timeoutMs = 60_000) {
    const { mainScript, userData, projectsDir, shotBase, logFile, size = '1600x980' } = this.options
    mkdirSync(projectsDir, { recursive: true })
    const log = createWriteStream(logFile)
    // The app connects to us (Electron's main process cannot read stdin on Windows).
    const address = process.platform === 'win32'
      ? `\\\\.\\pipe\\foliage-ui-${process.pid}-${Date.now()}`
      : join(tmpdir(), `foliage-ui-${process.pid}-${Date.now()}.sock`)
    let ready
    const readyPromise = new Promise((resolve) => (ready = resolve))
    this.server = createServer((socket) => {
      this.socket = socket
      socket.setEncoding('utf8')
      let buffer = ''
      socket.on('data', (chunk) => {
        buffer += chunk
        for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
          const line = buffer.slice(0, nl).trim()
          buffer = buffer.slice(nl + 1)
          if (!line) continue
          const message = JSON.parse(line)
          if (message.ready) ready()
          else if (this.pending.has(message.id)) {
            this.pending.get(message.id)(message)
            this.pending.delete(message.id)
          }
        }
      })
      socket.on('error', () => undefined)
    })
    await new Promise((resolve, reject) => this.server.listen(address, resolve).once('error', reject))
    const env = {
      ...process.env,
      FOLIAGE_AUTOMATION: address,
      FOLIAGE_USER_DATA: userData,
      FOLIAGE_DEFAULT_PARENT_DIR: projectsDir,
      FOLIAGE_SHOT: `${shotBase}.png`,
      FOLIAGE_SHOT_SIZE: size,
      // Keep rendering when another window covers this one (CI desktops, a busy screen).
      FOLIAGE_SHOT_QUIET: '1',
      ELECTRON_ENABLE_LOGGING: '1',
      ...(this.options.env ?? {}),
    }
    delete env.ELECTRON_RUN_AS_NODE
    // Silent to whoever sits at the PC; the game's audio runs as always. FOLIAGE_TEST_SOUND=1 lets it be heard.
    const mute = process.env.FOLIAGE_TEST_SOUND ? [] : ['--mute-audio']
    this.child = spawn(require('electron'), [...mute, ...(this.options.args ?? []), mainScript], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    this.exited = new Promise((resolve) => this.child.once('exit', (code) => resolve(code)))
    void this.exited.then(() => this.server?.close())
    this.child.stdout.on('data', (chunk) => log.write(chunk))
    this.child.stderr.on('data', (chunk) => log.write(chunk))
    await this.guard(readyPromise, timeoutMs, 'The app did not finish loading', (code) => `The app quit while starting (exit ${code}). See ${logFile}.`)
  }

  /** Waits for a promise, failing (without leaving timers or listeners behind) on a timeout or if the app quits. */
  guard(promise, timeoutMs, timeoutMessage, exitMessage) {
    return new Promise((resolve, reject) => {
      const child = this.child
      const done = () => {
        clearTimeout(timer)
        child.off('exit', onExit)
      }
      const onExit = (code) => {
        done()
        reject(new StepError(exitMessage(code)))
      }
      const timer = setTimeout(() => {
        done()
        reject(new StepError(`${timeoutMessage}.`))
      }, timeoutMs)
      child.once('exit', onExit)
      promise.then((value) => { done(); resolve(value) }, (error) => { done(); reject(error) })
    })
  }

  /** One automation step (see the header of src/main/dev-automation.ts). Throws on a step error. */
  async call(method, params, timeoutMs = 60_000) {
    if (!this.child || this.child.exitCode !== null) throw new StepError('The app is not running.')
    const id = this.nextId++
    const answer = new Promise((resolve) => this.pending.set(id, resolve))
    this.socket.write(`${JSON.stringify({ id, method, params })}\n`)
    const message = await this.guard(answer, timeoutMs, `${method} took longer than ${timeoutMs / 1000} s`, (code) => `The app quit during ${method} (exit ${code}).`)
    if (message.error) throw new StepError(`${method}: ${message.error}`)
    // Claude's tools ("tool:<name>") answer { text, images, isError } beside the id, not under `result`.
    return method.startsWith('tool:') ? message : message.result
  }

  /** JavaScript in the editor page; its value (awaited). */
  async eval(code, timeoutMs) {
    const result = await this.call('dev:eval', { code, ms: 0 }, timeoutMs)
    return result?.value
  }

  /** Polls page JavaScript until it returns something truthy; returns that value. */
  async waitFor(code, what, timeoutMs = 20_000) {
    const until = Date.now() + timeoutMs
    let problem = ''
    for (;;) {
      let value
      try {
        // A DOM node cannot travel back from the page: count it as "true".
        value = await this.eval(`(() => { try { const v = (${code}); return v instanceof Node ? true : v } catch (e) { return undefined } })()`)
        problem = ''
      } catch (error) {
        problem = ` (last error: ${error.message ?? error})`
      }
      if (value) return value
      if (Date.now() > until) throw new StepError(`Timed out after ${timeoutMs / 1000} s waiting for ${what}${problem}.`)
      await sleep(100)
    }
  }

  /** JavaScript in the playing game's page (window.__game is the runtime); undefined when no game runs. */
  async gameEval(code) {
    const result = await this.call('dev:gameEval', { code })
    return result?.value
  }

  /** Polls game-page JavaScript until it returns something truthy. */
  async waitForGame(code, what, timeoutMs = 20_000) {
    const until = Date.now() + timeoutMs
    for (;;) {
      const value = await this.gameEval(`(() => { try { const v = (${code}); return v instanceof Node ? true : v } catch (e) { return undefined } })()`).catch(() => undefined)
      if (value) return value
      if (Date.now() > until) throw new StepError(`Timed out after ${timeoutMs / 1000} s waiting for ${what}.`)
      await sleep(100)
    }
  }

  /** Center of the first visible element matching a CSS selector, or whose text/label matches `text`. */
  async locate(target) {
    const box = await this.eval(`(() => {
      const target = ${JSON.stringify(target)}
      const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' }
      let el = null
      if (typeof target === 'string') el = [...document.querySelectorAll(target)].find(visible)
      else {
        const want = target.text.toLowerCase()
        const pool = [...document.querySelectorAll(target.selector || 'button, [role=button], [role=menuitem], [role=tab], [role=radio], a')]
        el = pool.find((e) => visible(e) && ((e.getAttribute('aria-label') || '').toLowerCase().startsWith(want) || e.textContent.trim().toLowerCase().startsWith(want)))
      }
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true') }
    })()`)
    return box
  }

  /** A real click (through Chromium) on an element; waits until it exists, is enabled and stands still (panels slide open). */
  async click(target, timeoutMs = 15_000, button = 'left', count = 1) {
    const what = typeof target === 'string' ? target : `"${target.text}"`
    const until = Date.now() + timeoutMs
    // A project that is coming in is behind the loading box.
    await this.waitFor(`!document.querySelector('[data-testid=project-loading]')`, 'the project to finish loading', 30_000)
    for (;;) {
      let box = await this.locate(target)
      for (let last = null; box && (!last || Math.hypot(box.x - last.x, box.y - last.y) > 0.5) && Date.now() < until; ) {
        last = box
        await sleep(40)
        box = await this.locate(target)
      }
      if (box && !box.disabled) {
        await this.call('dev:click', { x: box.x, y: box.y, button, ms: 50, ...(count > 1 ? { count } : {}) })
        return box
      }
      if (Date.now() > until) throw new StepError(`Could not click ${what}: ${box ? 'it stays disabled' : 'not found on screen'}.`)
      await sleep(100)
    }
  }

  /** A real double-click on an element, once it stands still. */
  doubleClick(target, timeoutMs = 15_000) {
    return this.click(target, timeoutMs, 'left', 2)
  }

  /** A real right click on an element (its menu). */
  rightClick(target, timeoutMs = 15_000) {
    return this.click(target, timeoutMs, 'right')
  }

  /** A real key press; `modifiers` e.g. ['control', 'shift']. */
  key(key, modifiers = []) {
    return this.call('dev:key', { key, modifiers, ms: 50 })
  }

  /** Types text into the focused field. */
  type(text) {
    return this.call('dev:key', { text, ms: 50 })
  }

  /**
   * Clicks a text field (CSS selector) and types `text` over what it holds, as a user would:
   * click, select its text, type. Retries the click if focus is pulled away meanwhile
   * (a menu closing hands focus back to its button a moment later).
   */
  async fill(selector, text, timeoutMs = 15_000) {
    const until = Date.now() + timeoutMs
    for (;;) {
      await this.click(selector, timeoutMs)
      const focused = await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (document.activeElement !== el) return false; el.select(); return true })()`)
      if (focused) {
        await this.type(text)
        const value = await this.eval(`document.querySelector(${JSON.stringify(selector)})?.value`)
        if (value === text) return
      }
      if (Date.now() > until) throw new StepError(`Could not type into ${selector}.`)
      await sleep(100)
    }
  }

  /** A real mouse drag in window pixels. `options.press: false` goes on with the button held; `options.release: false` keeps it held. */
  drag(from, to, steps = 12, options = {}) {
    return this.call('dev:drag', { from, to, steps, ms: 50, ...options })
  }

  /** Saves a picture of the window as <shotBase>-<name>.png; returns the path. */
  async shot(name) {
    const result = await this.call('dev:shot', { code: name, ms: 0 })
    return result?.file
  }

  async quit() {
    if (!this.child || this.child.exitCode !== null) return
    try {
      this.socket?.write(`${JSON.stringify({ id: 0, method: 'dev:quit' })}\n`)
      this.socket?.end()
    } catch {
      // already gone
    }
    // A finished app should not keep a standalone benchmark alive for another eight seconds.
    let timer
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 8000) })
    const gone = await Promise.race([this.exited.then(() => true), timeout])
    clearTimeout(timer)
    if (!gone) this.kill()
  }

  kill() {
    if (!this.child || this.child.exitCode !== null) return
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(this.child.pid), '/t', '/f'], { stdio: 'ignore' })
    else this.child.kill('SIGKILL')
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

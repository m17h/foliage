/**
 * The plain arm's play check (scripts/live-bench.mjs): runs a built web game (a Vite dist/ folder)
 * in Electron, records page errors, holds the movement keys like a player and reports whether the
 * player moved (window.__game.player when the game keeps it, and how much the picture changed with
 * the keys held compared to standing still). Run with Electron:
 *
 *   electron scripts/bench-web-play.mjs --dir <dist> --out <result.json> [--shot <picture.png>] [--jump]
 *
 * Judged by webPlayOutcome in scripts/bench-score.mjs. Serves the folder on 127.0.0.1 only.
 */
import { app, BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'

const args = process.argv.slice(2)
const option = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const dir = resolve(option('dir') ?? 'dist')
const out = resolve(option('out') ?? 'web-play.json')
const shot = option('shot') ? resolve(option('shot')) : null
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.ttf': 'font/ttf', '.woff2': 'font/woff2' }

const server = createServer(async (req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0])
  const file = normalize(join(dir, path.endsWith('/') ? `${path}index.html` : path))
  if (file !== dir && !file.startsWith(dir + sep)) { res.writeHead(403).end(); return }
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' }).end(body)
  } catch { res.writeHead(404).end() }
})

/** Mean absolute difference of two pictures (0-255), from small copies. */
function difference(a, b) {
  const size = { width: 160, height: 100 }
  const x = a.resize(size).toBitmap()
  const y = b.resize(size).toBitmap()
  if (x.length !== y.length || !x.length) return 0
  let total = 0
  for (let i = 0; i < x.length; i += 4) total += Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2])
  return total / (x.length / 4) / 3
}

const result = { loaded: false, error: null, errors: [], hook: null, pixels: null, url: null }
void app.whenReady().then(async () => {
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    result.url = `http://127.0.0.1:${server.address().port}/`
    const window = new BrowserWindow({ width: 1280, height: 800, show: true, webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true } })
    window.webContents.on('console-message', (event) => {
      const level = event.level ?? event.params?.level
      if (level === 'error' || level === 3) result.errors.push(String(event.message ?? event.params?.message ?? '').slice(0, 400))
    })
    window.webContents.on('render-process-gone', (_e, details) => result.errors.push(`renderer gone: ${details.reason}`))
    window.webContents.on('did-fail-load', (_e, code, description, url) => { if (!url.includes('favicon')) result.errors.push(`failed to load ${url}: ${description} (${code})`) })
    await window.loadURL(result.url)
    result.loaded = true
    await sleep(3000)
    const center = { x: 640, y: 400 }
    // Focus the game the way a player does (a click; some games start or lock the pointer on it).
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, ...center, button: 'left', clickCount: 1 })
    await sleep(500)
    const read = () => window.webContents.executeJavaScript('(() => { const p = window.__game && window.__game.player; return p && typeof p === "object" ? { x: p.x, y: p.y, z: p.z } : null })()', true).catch(() => null)
    const p0 = await window.webContents.capturePage()
    await sleep(800)
    const p1 = await window.webContents.capturePage()
    const before = await read()
    // Held keys auto-repeat like a real keyboard's. Games let go of held keys when their window
    // loses focus (another window opening on this machine is enough); a real keyboard's repeats
    // tell them the key is still down, a single keyDown does not, and the hero would stop.
    const hold = async (keys, ms) => {
      for (const keyCode of keys) window.webContents.sendInputEvent({ type: 'keyDown', keyCode })
      // After the usual delay (taps shorter than it send no repeats).
      let repeat = null
      const start = setTimeout(() => {
        repeat = setInterval(() => {
          for (const keyCode of keys) window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['isAutoRepeat'] })
        }, 33)
      }, 300)
      await sleep(ms)
      clearTimeout(start)
      if (repeat) clearInterval(repeat)
      for (const keyCode of keys) window.webContents.sendInputEvent({ type: 'keyUp', keyCode })
    }
    await hold(['D', 'Right'], 1000)
    await hold(['W', 'Up'], 800)
    if (args.includes('--jump')) await hold(['Space'], 150)
    await sleep(200)
    const after = await read()
    const p2 = await window.webContents.capturePage()
    result.hook = before || after ? { before, after } : null
    result.pixels = { idle: difference(p0, p1), input: difference(p1, p2) }
    if (shot) await writeFile(shot, p2.toPNG())
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err)
  } finally {
    await writeFile(out, JSON.stringify(result, null, 1)).catch(() => undefined)
    server.close()
    app.exit(0)
  }
})

/**
 * Browser half of src/main/export/web.e2e.test.ts. The game defaults to an
 * in-memory ZIP. Optionally check a deployed copy against that same archive.
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { startFromTitle, reachCheckpoint, checkProgress, waitUntil } from './demo-checkpoints.mjs'

const [demo, archive, deployed] = process.argv.slice(2)
const playwright = createRequire(import.meta.url)(process.env.FOLIAGE_WEB_E2E)
const browsers = (process.env.FOLIAGE_WEB_BROWSERS ?? 'chromium,firefox').split(',').map(name => name.trim())
const files = new Map(Object.entries(unzipSync(readFileSync(archive))).filter(([path]) => !path.endsWith('/')))
assert(files.has('index.html') && files.has('game.js'), 'Expected index.html and game.js at the ZIP root')
const sizes = [...files.values()].map(bytes => bytes.length)
console.log(demo, {
  files: files.size,
  unpackedBytes: sizes.reduce((sum, size) => sum + size, 0),
  largestFileBytes: Math.max(...sizes),
  longestPath: Math.max(...Array.from(files.keys(), path => [...path].length)),
})
const prefix = '/sites/My Games/v1/'
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ttf': 'font/ttf', '.glb': 'model/gltf-binary',
}

async function serve(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: 'http://127.0.0.1:' + server.address().port, close: () => server.close() }
}

function deployedSite(address) {
  const parsed = new URL(address)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  assert(parsed.protocol === 'https:' || (local && parsed.protocol === 'http:'), 'Use HTTPS for a hosted game')
  assert(!parsed.username && !parsed.password && !parsed.search && !parsed.hash && parsed.pathname.endsWith('/'),
    'Use the public game directory ending in / without credentials, a query or a fragment')
  return { origin: parsed.origin, url: parsed.href, close() {} }
}

const site = deployed ? deployedSite(deployed) : await serve((req, res) => {
  let path
  try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname) }
  catch { return res.writeHead(400).end() }
  const file = path.startsWith(prefix) ? path.slice(prefix.length) || 'index.html' : ''
  const bytes = files.get(file)
  if (!bytes) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(bytes)
})
const url = site.url ?? new URL(prefix, site.origin).href
if (deployed) console.log('Checking deployed game at', url)
// Use a separate loopback site for the host. A query parameter
// must not turn a public game into an editor session or redirect the save.
const embed = await serve((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(
    '<!doctype html><iframe width="960" height="540" sandbox="allow-scripts allow-same-origin allow-pointer-lock" ' +
    'allow="autoplay; fullscreen" src="' + url.replaceAll('&', '&amp;') + 'index.html?editor=1"></iframe>',
  )
})
const host = embed.origin.replace('127.0.0.1', 'localhost')

try {
  for (const name of browsers) {
    const browser = name === 'chrome' || name === 'msedge'
      ? await playwright.chromium.launch({ channel: name })
      : await playwright[name].launch()
    try {
      for (const embedded of [false, true]) {
        const label = [demo, name, browser.version(), embedded ? 'embedded' : 'direct'].join(' ')
        const context = await browser.newContext({ serviceWorkers: 'block' })
        try {
          await checkGame(context, embedded)
          console.log('PASS', label)
        } catch (error) {
          console.error('FAILED', label)
          throw error
        } finally {
          await context.close()
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  embed.close()
  site.close()
}

async function checkGame(context, embedded) {
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  const errors = []
  const loaded = new Set()
  const checked = new Map()
  const asset = { 'what-the-water-kept': 'assets/art/sub/hull.webp', 'a-slight-chance-of-me': 'assets/models/island.glb', kitepost: 'assets/sunrise.png', tidechime: 'assets/harbor.glb', 'top-down-map': 'tilemaps/square.tilemap/1-0.chunk' }[demo]
  const expected = ['game.js', 'project/' + asset]
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (response.ok()) loaded.add(response.url())
    else if (response.status() >= 400) errors.push(response.status() + ' ' + response.url())
    for (const path of expected) {
      if (response.url() !== url + path || checked.has(path)) continue
      checked.set(path, response.body().then(bytes => bytes.equals(files.get(path)), () => false))
    }
  })
  page.on('console', msg => {
    if (msg.type() === 'error' && msg.text().includes('[game]')) errors.push(msg.text())
  })
  await page.addInitScript(() => {
    window.editorMessages = 0
    window.addEventListener('message', event => {
      if (event.data?.channel === 'age-game') window.editorMessages++
    })
  })
  await context.route('**/*', route => {
    const request = route.request().url()
    if ([site.origin, host].includes(new URL(request).origin)) return route.continue()
    errors.push('Off-site request: ' + request)
    return route.abort()
  })
  // Hold back the entry script on the first navigation, with the real HTML
  // already visible. No changes to game code, input handling or the save.
  await page.route(url + 'game.js', async route => {
    await delay(2000)
    await route.continue()
  }, { times: 1 })
  await page.goto(embedded ? host : url, { waitUntil: 'commit' })
  const target = embedded ? page.frameLocator('iframe') : page
  await target.locator('#foliage-loading progress').waitFor({ timeout: 5000 })

  async function start(continuing) {
    await target.locator('#foliage-loading').waitFor({ state: 'detached' })
    const frame = embedded ? page.frame({ url: url + '**' }) : page.mainFrame()
    await startFromTitle(frame, page.keyboard, demo, continuing)
    return frame
  }

  try {
    const frame = await start(false)
    const audio = waitUntil(frame, () => {
      const output = window.__game.soundSystem.stats()
      return output?.state === 'running' && output.peak > -80
    })
    await Promise.all([audio, reachCheckpoint(demo, frame, page.keyboard)])
    for (const path of expected) {
      assert(loaded.has(url + path), 'Missing file: ' + path)
      assert(await checked.get(path), 'File differs from the tested ZIP: ' + path)
    }
    await waitUntil(frame, () => Object.keys(localStorage).some(key => key.startsWith('foliage.save:id:')))
    if (embedded) assert.equal(await page.evaluate(() => window.editorMessages), 0, 'Editor messages reached the surrounding page')
    await page.reload()
    await checkProgress(demo, await start(true))
    if (embedded) assert.equal(await page.evaluate(() => window.editorMessages), 0, 'Editor messages reached the surrounding page')
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(errors, await target.locator('body').innerText({ timeout: 1500 }).catch(() => 'No game page'))
    throw error
  }
}

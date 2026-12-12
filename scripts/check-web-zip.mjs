/**
 * Browser half of src/main/export/web.e2e.test.ts. No editor, local project,
 * installed browser profile or public host. The only game files come from the ZIP.
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { startFromTitle, reachCheckpoint, checkProgress } from './demo-checkpoints.mjs'

const [demo, archive] = process.argv.slice(2)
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
  '.wasm': 'application/wasm', '.png': 'image/png', '.glb': 'model/gltf-binary',
}

async function serve(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: 'http://127.0.0.1:' + server.address().port, close: () => server.close() }
}

const site = await serve((req, res) => {
  let path
  try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname) }
  catch { return res.writeHead(400).end() }
  const file = path.startsWith(prefix) ? path.slice(prefix.length) || 'index.html' : ''
  const bytes = files.get(file)
  if (!bytes) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(bytes)
})
const url = new URL(prefix, site.origin).href
// Use a separate loopback site for the host. A query parameter
// must not turn a public game into an editor session or redirect the save.
const embed = await serve((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(
    '<!doctype html><iframe width="960" height="540" sandbox="allow-scripts allow-same-origin allow-pointer-lock" ' +
    'allow="autoplay; fullscreen" src="' + url + 'index.html?editor=1"></iframe>',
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
        const context = await browser.newContext()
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
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (response.ok()) loaded.add(response.url())
    else if (response.status() >= 400) errors.push(response.status() + ' ' + response.url())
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

  async function start(text) {
    await target.locator('#foliage-loading').waitFor({ state: 'detached' })
    const frame = embedded ? page.frame({ url: url + '**' }) : page.mainFrame()
    await startFromTitle(frame, page.keyboard, text)
    return frame
  }

  try {
    const frame = await start('Start')
    const audio = frame.waitForFunction(() => {
      const output = window.__game.soundSystem.stats()
      return output?.state === 'running' && output.peak > -80
    })
    await Promise.all([audio, reachCheckpoint(demo, frame, page.keyboard)])
    const asset = { 'honeybell-farm': 'tilemaps/farm.tilemap/1-0.chunk', kitepost: 'assets/sunrise.png', tidechime: 'assets/harbor.glb' }[demo]
    assert(loaded.has(url + 'project/' + asset), 'Missing art: ' + asset)
    await frame.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('foliage.save:id:')))
    if (embedded) assert.equal(await page.evaluate(() => window.editorMessages), 0, 'Editor messages reached the surrounding page')
    await page.reload()
    await checkProgress(demo, await start('Continue'))
    if (embedded) assert.equal(await page.evaluate(() => window.editorMessages), 0, 'Editor messages reached the surrounding page')
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(errors, await target.locator('body').innerText({ timeout: 1500 }).catch(() => 'No game page'))
    throw error
  }
}

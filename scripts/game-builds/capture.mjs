#!/usr/bin/env node
/**
 * Plays a finished build like a person (real key and mouse events in headless Chrome, muted, the web
 * copy in a 1600 x 900 window) and saves wide pictures.
 *
 *   node scripts/game-builds/capture.mjs farm-1 [--look | --only-stills | --only-video]
 *
 * What to press is each game's own: records/<id>/play.mjs, exporting `stills({ page, shot, hold, tap,
 * wait, mouse })` and optionally `film({ page, video, ... })` and `prepare(page)`. Without it, or with
 * --look, it loads the game and saves what is there every second for 6 seconds (records/<id>/look-*.jpg).
 * Browser errors go to records/<id>/play-errors.json.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildOf, gameDir, picturesDir, recordDir, serve } from './lib.mjs'

const { chromium } = createRequire(join(homedir(), '.claude', 'tools', 'screenshot', 'shot.mjs'))('playwright-core')
const args = process.argv.slice(2)
const ids = args.filter((a) => !a.startsWith('--'))
const SIZE = { width: 1600, height: 900 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Screencast frames (whole page: game and HUD) turned into a .webm by Chrome's own encoder. */
async function encode(browser, frames) {
  const page = await browser.newPage()
  await page.setContent('<canvas width="1280" height="720"></canvas>')
  await page.evaluate(() => { window.frames_ = [] })
  for (let i = 0; i < frames.length; i += 20) await page.evaluate((f) => { window.frames_.push(...f) }, frames.slice(i, i + 20))
  const data = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas')
    const c = canvas.getContext('2d')
    const images = await Promise.all(window.frames_.map(async ({ data, at }) => ({ at, image: await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob()) })))
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 2_500_000 })
    const parts = []
    recorder.ondataavailable = (e) => parts.push(e.data)
    const done = new Promise((r) => { recorder.onstop = r })
    c.drawImage(images[0].image, 0, 0, 1280, 720)
    recorder.start()
    const t0 = performance.now(), first = images[0].at
    await new Promise((finish) => {
      let i = 0
      const step = () => {
        const t = (performance.now() - t0) / 1000 + first
        while (i + 1 < images.length && images[i + 1].at <= t) i++
        c.drawImage(images[i].image, 0, 0, 1280, 720)
        if (i >= images.length - 1) finish(); else requestAnimationFrame(step)
      }
      step()
    })
    recorder.stop()
    await done
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
    return btoa(text)
  })
  await page.close()
  return Buffer.from(data, 'base64')
}

for (const r of ids.map(buildOf)) {
  if (!existsSync(join(gameDir(r), 'index.html'))) { console.log(`${r.id}: no web copy yet`); continue }
  const steps = join(recordDir(r), 'play.mjs')
  const look = args.includes('--look') || !existsSync(steps)
  const out = look ? recordDir(r) : picturesDir(r)
  mkdirSync(out, { recursive: true })
  if (!look) for (const f of readdirSync(out)) if (f.endsWith('.webm') ? !args.includes('--only-stills') : !args.includes('--only-video')) rmSync(join(out, f))
  const site = await serve(gameDir(r))
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
  const errors = []
  let page, play
  /** A fresh browser profile each time, so a game's own save never carries over. */
  const open = async () => {
    await page?.context().close()
    page = await (await browser.newContext({ viewport: SIZE })).newPage()
    await play?.prepare?.(page)
    page.on('pageerror', (e) => errors.push(`error: ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(`console: ${m.text().slice(0, 400)}`) })
    page.on('response', (s) => { if (s.status() >= 400 && !s.url().endsWith('/favicon.ico')) errors.push(`${s.status()}: ${s.url()}`) })
    page.on('requestfailed', (q) => errors.push(`not loaded: ${q.url()}`))
    await page.goto(`${site.url}/`)
  }
  try {
    const shot = (name) => page.screenshot({ path: join(out, `${name}.jpg`), type: 'jpeg', quality: 90, timeout: 180_000 })
    if (look) { await open(); for (let i = 1; i <= 6; i++) { await sleep(1000); await shot(`look-${i}`) } }
    else {
      const tap = async (key, ms = 80) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key) }
      const hold = async (keys, ms, during) => { const all = [keys].flat(); for (const k of all) await page.keyboard.down(k); if (during) { await sleep(ms / 2); await during(); await sleep(ms / 2) } else await sleep(ms); for (const k of all) await page.keyboard.up(k) }
      const video = async (act) => {
        const cdp = await page.context().newCDPSession(page)
        const frames = []
        cdp.on('Page.screencastFrame', (f) => { frames.push({ data: f.data, at: f.metadata.timestamp }); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined) })
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1280, maxHeight: 720 })
        await act()
        await cdp.send('Page.stopScreencast')
        await cdp.detach()
        writeFileSync(join(out, 'video.webm'), await encode(browser, frames))
        const span = frames.at(-1).at - frames[0].at
        console.log(`${r.id}: video ${span.toFixed(1)} s, ${(frames.length / span).toFixed(0)} pictures a second`)
      }
      play = await import(`${pathToFileURL(steps)}?${Date.now()}`)
      const { stills, film } = play
      if (stills && !args.includes('--only-video')) { await open(); await stills({ page, shot, hold, tap, wait: sleep, mouse: page.mouse }) }
      if (film && !args.includes('--only-stills')) { await open(); await film({ page, video, hold, tap, wait: sleep, mouse: page.mouse }) }
    }
    const fps = await page.evaluate(() => new Promise((done) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t > 2000) done(Math.round(n / 2)); else requestAnimationFrame(f) }; f() })).catch(() => null)
    writeFileSync(join(recordDir(r), 'play-errors.json'), JSON.stringify({ look, fps, errors: [...new Set(errors)] }, null, 1))
    console.log(`${r.id}: ${look ? 'looked' : 'captured'}, ${fps} fps, ${errors.length} browser error(s)${errors.length ? `: ${errors[0]}` : ''}`)
  } finally { await browser.close(); site.close() }
}

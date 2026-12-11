#!/usr/bin/env node
/**
 * npm run bench:perf [-- --stress --restarts 3]
 * Fresh demo copies, one real editor window at a time. No Claude calls.
 * Timing thresholds depend on the machine. Broken runs fail, slow runs report.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { cpus, platform, arch, tmpdir, totalmem } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { App, sleep } from './ui-tests/driver.mjs'

const root = resolve(import.meta.dirname, '..')
const { values } = parseArgs({ options: {
  stress: { type: 'boolean' },
  restarts: { type: 'string', default: '3' },
} })
const restarts = Number(values.restarts)
if (!Number.isInteger(restarts) || restarts < 1 || restarts > 100) throw new Error('--restarts must be 1 to 100')
const out = join(root, '.shots', 'perf')
const { mainScript, dir: build } = await appBuild(root, { keep: [out], logLevel: 'error' })
mkdirSync(out, { recursive: true })
const run = mkdtempSync(join(out, 'run-'))
const report = {
  version: 1, timestamp: new Date().toISOString(), build: basename(build),
  system: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, ramGiB: Math.round(totalmem() / 2 ** 30) },
  options: { stress: !!values.stress, restarts }, demos: [],
}
const play = 'window.__foliage.play.getState()'
const selector = '[role=group][aria-label="Play controls"] button'
const viewport = 'window.__foliageViewport'

function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

async function start(app) {
  // Use a common epoch across the editor and the new game frame. Do not count
  // the test driver's wait for a stable click target or its polling interval.
  await app.eval(`window.addEventListener('click', () => {
    window.__perfClick = { at: performance.timeOrigin + performance.now(), buildStatus: ${play}.buildStatus }
  }, { capture: true, once: true })`)
  await app.click({ text: 'Play', selector })
  await app.waitFor(`${play}.status === 'playing'`, 'Play to start', 60_000)
  const click = await app.eval('window.__perfClick')
  const frame = await app.waitForGame(`window.__game?.firstFrameAt >= ${click.at} && ({
    at: window.__game.firstFrameAt, origin: performance.timeOrigin, load: window.__game.lastLoad
  })`, 'the first frame of this run')
  return {
    playMs: Math.round(frame.at - click.at), buildAtClick: click.buildStatus,
    beforeGameMs: Math.round(frame.origin - click.at), gameMs: Math.round(frame.at - frame.origin),
    buildMs: await app.eval(play + '.build.durationMs'), load: frame.load,
  }
}

// Collect consecutive half-second profiler summaries. Skip a partial window
// and the first complete window after a scene change. Keep raw data for review.
async function sample(app) {
  await app.gameEval(`(() => {
    const game = window.__game
    const samples = window.__perfSamples = []
    let last = game.lastProfile
    const timer = setInterval(() => {
      if (game.lastProfile && last !== game.lastProfile) {
        last = game.lastProfile
        samples.push(last)
        if (samples.length >= 8) clearInterval(timer)
      }
    }, 50)
  })()`)
  const profiles = await app.waitForGame('window.__perfSamples.length >= 8 && window.__perfSamples.slice(2)', 'six profiler windows')
  const frames = profiles.reduce((sum, p) => sum + p.frames, 0)
  const seconds = profiles.reduce((sum, p) => sum + p.seconds, 0)
  if (!(frames > 0 && seconds > 0)) throw new Error('No frames measured')
  return {
    objects: await app.gameEval('window.__game.world.entities.size'),
    fps: Math.round(10 * frames / seconds) / 10,
    worstWindowP95Ms: Math.max(...profiles.map((p) => p.p95Ms)),
    hitches: profiles.reduce((sum, p) => sum + p.hitches, 0),
    profiles,
  }
}

async function stress(app) {
  const results = []
  // Fixed grid in front of the starting camera. Use a single batch per
  // increment, with no physics bodies, to measure the static rendering path.
  let previous = 0
  for (const count of [100, 1000, 10000]) {
    const size = Math.ceil(Math.sqrt(count))
    const added = await app.gameEval(`(() => {
      const world = window.__game.world
      const before = world.entities.size
      world.spawn({ name: 'Grid', children: Array.from({length: ${count - previous}}, (_, i) => ({
        name: 'Box', transform: { position: [((i % ${size}) / ${size} - .5) * 10, .3, -Math.floor(i / ${size}) / ${size} * 10],
        scale: [.08, .08, .08] }, components: { mesh: { shape: 'box', color: '#63ab84', castShadow: false } }
      })) })
      return world.entities.size - before - 1
    })()`)
    if (added !== count - previous) throw new Error(`Could not populate ${count} boxes`)
    results.push({ boxes: count, ...await sample(app) })
    previous = count
  }
  return results
}

async function measure(name) {
  const dir = mkdtempSync(join(tmpdir(), 'foliage-perf-'))
  const app = new App({ mainScript, userData: join(dir, 'settings'), projectsDir: join(dir, 'projects'),
    logFile: join(run, name + '.log'), shotBase: join(run, name) })
  const cleanup = cleanupOnExit(() => {
    if (app.child && app.child.exitCode === null) app.kill()
    removeTree(dir)
  })
  try {
    const t0 = performance.now()
    await app.start()
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    const welcomeMs = Math.round(performance.now() - t0)
    const opened = performance.now()
    await app.click({ text: 'Play the ' + name + ' demo' })
    await app.waitFor(`window.__foliage.scene.getState().doc && ${viewport}?.renderCount && !document.querySelector('[data-testid=project-loading]')`, 'the demo', 60_000)
    const openMs = Math.round(performance.now() - opened)
    const display = await app.eval(`(() => {
      const gl = ${viewport}.backend.renderer.getContext()
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return { gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
        width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, pixelRatio: devicePixelRatio }
    })()`)
    const starts = []
    let gameplay, boxes
    for (let i = 0; i <= restarts; i++) {
      starts.push(await start(app))
      if (i === 0) {
        if (name === 'Lantern Hollow') {
          const rules = "window.__game.world.getEntity('game').get('GameRules').state"
          await app.waitForGame(`${rules} === 'title'`, 'the title card')
          for (let attempt = 0; attempt < 6; attempt++) {
            await app.call('game.input', { steps: [{ keys: ['Enter'], ms: 150 }, { ms: 50 }] })
            if (await app.gameEval(`${rules} === 'playing'`)) break
          }
          await app.waitForGame(`${rules} === 'playing'`, 'active gameplay')
        }
        gameplay = await sample(app)
        if (values.stress && name === 'Ring Runner') boxes = await stress(app)
      }
      if (await app.eval(`${play}.errorCount`)) throw new Error(name + ' logged an error during Play')
      await app.click({ text: 'Stop', selector })
      await app.waitFor(`${play}.status === 'stopped'`, 'Stop')
      await sleep(500)
    }
    const idle = await app.eval(viewport + '.renderCount')
    await sleep(1000)
    const idleDraws = await app.eval(viewport + '.renderCount') - idle
    await app.eval(viewport + '.benchmark(10)')
    const pan = await app.eval(viewport + '.benchmark(90)')
    const buildMs = starts[0].buildMs
    const restartMs = median(starts.slice(1).map((s) => s.playMs))
    console.log(`${name}  build ${buildMs} ms  first Play ${starts[0].playMs} ms  repeat ${restartMs} ms  ${gameplay.fps} fps  ${gameplay.hitches} hitches  ${idleDraws} idle draws`)
    for (const b of boxes ?? []) console.log(`  +${b.boxes} boxes  ${b.fps} fps  worst window p95 ${b.worstWindowP95Ms} ms  ${b.hitches} hitches`)
    return { name, display, welcomeMs, openMs, buildMs, starts, restartMs, gameplay, boxes, idleDraws, pan }
  } catch (error) {
    await app.shot('failure').catch(() => {})
    throw error
  } finally {
    await app.quit()
    cleanup()
  }
}

console.log('Performance results and logs in', run)
for (const name of ['Lantern Hollow', 'Ring Runner']) {
  report.demos.push(await measure(name))
  writeFileSync(join(run, 'results.json'), JSON.stringify(report, null, 2) + '\n')
}

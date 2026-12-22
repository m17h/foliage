#!/usr/bin/env node
/**
 * npm run bench:perf [-- --stress --trace --restarts 3 --demo "Top-down map"]
 * npm run bench:perf -- --startup-memory --demo "Top-down map"
 * npm run bench:perf -- --memory     (one measured hour, default Capsule rings)
 * npm run bench:perf -- --memory-smoke   (two measured cycles)
 * npm run bench:perf -- --memory-control idle   (or play, switch, mixed)
 * npm run bench:perf -- --memory-control mixed --cycles 100 --gc-every 10
 * npm run bench:perf -- --memory-control mixed --cycles 100 --no-editor-gc
 * Fresh copies of the small games in src/test-projects (a lit 2D platformer, a plain 3D game, and a
 * tile map with a game palette and built-in 2D art), one real editor window at a time. No Claude calls.
 * Timing thresholds depend on the machine. Broken runs fail, slow runs report.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { availableParallelism, cpus, platform, arch, tmpdir, totalmem } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { copyTestProject } from './lib/test-projects.mjs'
import { App, sleep } from './ui-tests/driver.mjs'
import { editBehavior, start, tune } from './perf/startup.mjs'
import { measureCharacters } from './perf/characters.mjs'
import { measureTilemap } from './perf/tilemap.mjs'
import { measureEffects } from './perf/effects.mjs'
import { measureTerrain } from './perf/terrain.mjs'
import { measureChat } from './perf/chat.mjs'
import { footprint, measureMemory, memoryPlan } from './perf/memory.mjs'
import { measureExperiments } from './perf/experiments.mjs'

const root = resolve(import.meta.dirname, '..')
const { values } = parseArgs({ options: {
  demo: { type: 'string' },
  stress: { type: 'boolean' },
  memory: { type: 'boolean' },
  'startup-memory': { type: 'boolean' },
  'memory-smoke': { type: 'boolean' },
  'memory-control': { type: 'string' },
  cycles: { type: 'string' },
  'gc-every': { type: 'string' },
  'no-editor-gc': { type: 'boolean' },
  trace: { type: 'boolean' },
  restarts: { type: 'string', default: '3' },
} })
const memory = memoryPlan(values)
const startup = !!values['startup-memory']
if (startup && (memory || values.trace || values.stress)) throw Error('Run --startup-memory on its own.')
const MAP = 'Top-down map'
const PROJECTS = { 'Lantern platformer': 'lantern-platformer', 'Capsule rings': 'capsule-rings', [MAP]: 'top-down-map' }
const demos = Object.keys(PROJECTS)
if (values.demo !== undefined && !demos.includes(values.demo)) throw new Error('--demo must be one of ' + demos.join(', '))
const restarts = Number(values.restarts)
if (!Number.isInteger(restarts) || restarts < 1 || restarts > 100) throw new Error('--restarts must be 1 to 100')
const out = join(root, '.shots', 'perf')
const { mainScript, dir: build } = await appBuild(root, { keep: [out], logLevel: 'error' })
mkdirSync(out, { recursive: true })
const run = mkdtempSync(join(out, 'run-'))
const report = {
  version: 2, timestamp: new Date().toISOString(), build: basename(build),
  system: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, availableParallelism: availableParallelism(), ramGiB: Math.round(totalmem() / 2 ** 30) },
  options: memory ? { memory } : { stress: !!values.stress, trace: !!values.trace, startup, restarts }, demos: [],
}
const play = 'window.__foliage.play.getState()'
const selector = '[role=group][aria-label="Play controls"] button'
const viewport = 'window.__foliageViewport'

function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

async function enterGameplay(app, name) {
  if (name === 'Capsule rings') return
  const rules = "window.__game.world.getEntity('game').get('GameRules').state"
  await app.waitForGame(`${rules} === 'title'`, 'the title card')
  for (let attempt = 0; attempt < 6; attempt++) {
    await app.call('game.input', { steps: [{ keys: ['Enter'], ms: 150 }, { ms: 50 }] })
    if (await app.gameEval(`${rules} === 'playing'`)) break
  }
  await app.waitForGame(`${rules} === 'playing'`, 'active gameplay')
}

async function stop(app, name) {
  if (await app.eval(`${play}.errorCount`)) throw new Error(name + ' logged an error during Play')
  await app.click({ text: 'Stop', selector })
  await app.waitFor(`${play}.status === 'stopped'`, 'Stop')
  await sleep(500)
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

// Keep process sampling out of ordinary latency runs. At most one probe is
// outstanding at a time. The figures are sampled peaks, not high-water marks.
async function monitored(app, samples, phase, action) {
  if (!samples) return action()
  const began = performance.now()
  const sample = async () => {
    const { processes, editorPid } = await app.call('dev:memory', {})
    const editor = processes.find(p => p.pid === editorPid)?.privateKiB
    samples.push({ phase, ms: Math.round(performance.now() - began),
      editorPrivateMiB: editor == null ? null : editor / 1024, ...footprint(processes) })
  }
  await sample()
  let running = true
  const poll = async () => {
    while (running) {
      await sleep(50)
      if (running) await sample()
    }
  }
  const measured = action().finally(() => { running = false })
  const [result] = await Promise.all([measured, poll()])
  await sample()
  return result
}

// Measure through a real state change. The gap includes the driver's time to
// notice the first drawing and arrange input, so preserve both intervals.
async function firstAction(app, name) {
  const move = name === 'Capsule rings'
  await app.gameEval(`(() => {
    const g = window.__game
    const x = g.world.getEntity('player')?.position.x
    const begin = performance.now()
    function frame() {
      const t = performance.now()
      if (${move ? "g.world.getEntity('player').position.x > x + 0.01" : "g.world.getEntity('game').get('GameRules').state === 'playing'"}) {
        window.__response = { probeToStateMs: Math.round(t - begin),
          drawToStateMs: Math.round(performance.timeOrigin + t - g.firstFrameAt) }
      } else if (t - begin < 15000) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })()`)
  if (move) await app.call('game.input', { steps: [{ keys: ['KeyD'], ms: 200 }] })
  else await enterGameplay(app, name)
  const times = await app.waitForGame('window.__response', 'the first action to change the game')
  return { action: move ? 'move' : 'start', ...times }
}

async function measure(name) {
  const dir = mkdtempSync(join(tmpdir(), 'foliage-perf-'))
  const app = new App({ mainScript, userData: join(dir, 'settings'), projectsDir: join(dir, 'projects'),
    logFile: join(run, name + '.log'), shotBase: join(run, name), env: { FOLIAGE_SCRIPTED_ONLY: '1' } })
  const cleanup = cleanupOnExit(() => {
    if (app.child && app.child.exitCode === null) app.kill()
    removeTree(dir)
  })
  try {
    const t0 = performance.now()
    await app.start()
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    const welcomeMs = Math.round(performance.now() - t0)
    const samples = startup ? [] : undefined
    // Projects on disk already: openMs has no copying in it.
    const folder = copyTestProject(PROJECTS[name], join(dir, 'projects'), name)
    const openMs = await monitored(app, samples, 'open', async () => {
      const opened = performance.now()
      await app.eval(`window.__foliage.project.getState().open(${JSON.stringify(folder)})`, 60_000)
      await app.waitFor(`window.__foliage.scene.getState().doc && ${viewport}?.renderCount && !document.querySelector('[data-testid=project-loading]')`, 'the demo', 60_000)
      return Math.round(performance.now() - opened)
    })
    const display = await app.eval(`(() => {
      const gl = ${viewport}.backend.renderer.getContext()
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return { gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
        width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, pixelRatio: devicePixelRatio }
    })()`)
    if (memory) {
      const result = await measureMemory(app, { name, plan: memory, run, selector, enterGameplay, stop })
      console.log(name + ' · ' + result.measuredCycles + ' measured cycles · ' + result.disposalsIncludingWarmup + ' disposals including warm-up')
      return { name, display, welcomeMs, openMs, memory: result }
    }
    async function traced(label, measure) {
      if (!values.trace) return measure()
      await app.call('dev:startupTrace', { on: true })
      try {
        return await measure()
      } finally {
        await app.call('dev:startupTrace', { on: false, code: join(run, name + '-' + label + '.pftrace') })
      }
    }
    const starts = []
    let gameplay, edit, boxes, characters, tilemap, effects, terrain, interaction
    for (let i = 0; i <= restarts; i++) {
      starts.push(i === 0 || i === restarts
        ? await traced(i === 0 ? 'first' : 'repeat', () => monitored(app, i === 0 ? samples : undefined, 'firstPlay', () => start(app, selector)))
        : await start(app, selector))
      if (i === 0) {
        if (startup) {
          interaction = await firstAction(app, name)
          interaction.clickToStateMs = interaction.drawToStateMs + starts[0].playMs
        } else await enterGameplay(app, name)
        gameplay = await sample(app)
      }
      if (i === restarts) edit = await traced('edit', () => editBehavior(app, dir, name))
      await stop(app, name)
    }
    const idle = await app.eval(viewport + '.renderCount')
    await sleep(1000)
    const idleDraws = await app.eval(viewport + '.renderCount') - idle
    await app.eval(viewport + '.benchmark(10)')
    const pan = await app.eval(viewport + '.benchmark(90)')
    const buildMs = starts[0].buildMs
    const restartMs = median(starts.slice(1).map((s) => s.playMs))
    console.log(`${name}  build ${buildMs} ms  first Play ${starts[0].playMs} ms  repeat ${restartMs} ms  ${gameplay.fps} fps  ${gameplay.hitches} hitches  ${idleDraws} idle draws`)
    console.log(`  edit to first frame ${edit.editMs} ms  rebuild ${edit.buildMs} ms`)
    // Keep synthetic loads out of normal gameplay, restart and editor samples.
    if (values.stress && name !== MAP) {
      const workload = async (measure) => {
        await start(app, selector)
        await enterGameplay(app, name)
        const result = await measure(app, sample)
        await stop(app, name)
        return result
      }
      if (name === 'Lantern platformer') {
        characters = await workload(measureCharacters)
        tilemap = await workload(measureTilemap)
      } else {
        boxes = await workload(stress)
        terrain = await workload(measureTerrain)
        console.log(`  ${terrain.resolution}² terrain  ${terrain.levels} detail levels  ${terrain.peakChunks} peak chunks  ${terrain.fps} fps  ${terrain.hitches} hitches`)
        effects = await workload(measureEffects)
        console.log(`  ${effects.fires} fires  ${effects.particles} particles  ${effects.lights} lights  ${effects.fps} fps  ${effects.hitches} hitches`)
      }
      for (const s of boxes ?? [characters, tilemap]) {
        const label = s.boxes ? `+${s.boxes} boxes` : s.characters ? `${s.characters} runners` : `${s.size.join('x')} scrolling map`
        console.log(`  ${label}  ${s.fps} fps  worst window p95 ${s.worstWindowP95Ms} ms  ${s.hitches} hitches`)
      }
    }
    await start(app, selector)
    const tuning = await traced('tuning', () => tune(app))
    await stop(app, name)
    tuning.repeatMs = median(tuning.commandToDrawMs.slice(1))
    const make = tuning.make?.commandToDrawMs
    console.log(`  Tuning creation ${make == null ? 'coalesced' : make + ' ms'}  first move ${tuning.commandToDrawMs[0]} ms  repeat ${tuning.repeatMs} ms`)
    const chat = values.stress && name === 'Capsule rings' ? await measureChat(app) : undefined
    if (chat) console.log(`  ${chat.rows} chat rows  mount ${chat.mountMs} ms  update median ${chat.medianMs} ms  p95 ${chat.p95Ms} ms`)
    const experiments = chat ? await measureExperiments(app) : undefined
    if (experiments) console.log(`  ${experiments.peak} concurrent experiments  ${experiments.elapsedMs} ms  hidden editor MB ${experiments.hostMemoryMB.join(', ')}`)
    return { name, display, welcomeMs, openMs, samples, interaction, buildMs, starts, restartMs, edit, tuning, gameplay, boxes, characters, tilemap, effects, terrain, idleDraws, pan, chat, experiments }
  } catch (error) {
    await app.shot('failure').catch(() => {})
    throw error
  } finally {
    await app.quit()
    cleanup()
  }
}

console.log('Performance results and logs in', run)
for (const name of values.demo ? [values.demo] : memory ? ['Capsule rings'] : demos) {
  report.demos.push(await measure(name))
  writeFileSync(join(run, 'results.json'), JSON.stringify(report, null, 2) + '\n')
}

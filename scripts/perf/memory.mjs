/** Opt-in edit / Play / experiment switching loop. Keep raw snapshots on disk
 * as the run goes, so a crash still leaves the preceding measurements. */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { totalmem } from 'node:os'
import { randomUUID } from 'node:crypto'
import { start } from './startup.mjs'

const scene = 'window.__foliage.scene.getState()'
const experiments = 'window.__foliage.experiments'
const marker = 'memory-probe'
const MiB = 1024 * 1024

export function memoryPlan(options) {
  const control = options['memory-control']
  const passive = options['no-editor-gc']
  if (passive && (control === undefined || options['gc-every'] !== undefined)) throw Error('--no-editor-gc requires --memory-control without --gc-every.')
  const gc = Number(options['gc-every'] ?? 1)
  const cycles = Number(options.cycles ?? 40)
  if (options.cycles !== undefined || options['gc-every'] !== undefined) {
    if (control === undefined) throw Error('--cycles and --gc-every require --memory-control.')
    if (!Number.isInteger(cycles) || cycles < 1 || cycles > 2000) throw Error('--cycles must be 1 to 2000.')
    if (!Number.isInteger(gc) || gc < 1 || gc > cycles) throw Error('--gc-every must be between 1 and --cycles.')
  }
  const modes = [options.memory, options['memory-smoke'], control !== undefined].filter(Boolean).length
  if (!modes) return null
  if (options.stress || options.trace || modes !== 1) throw Error('Choose one memory test without --stress or --trace.')
  if (control !== undefined) {
    if (!['idle', 'play', 'switch', 'mixed'].includes(control)) throw Error('--memory-control must be idle, play, switch or mixed.')
    return { mode: 'control', control, warmup: 3, cycles, ...(gc > 1 ? { gc } : {}), ...(passive ? { passive } : {}) }
  }
  return options.memory
    ? { mode: 'hour', warmup: 3, durationMs: 60 * 60 * 1000 }
    : { mode: 'smoke', warmup: 1, cycles: 2 }
}

const round = n => Math.round(n * 100) / 100
function median(numbers) {
  const values = [...numbers].sort((a, b) => a - b)
  return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
}

// Medians from three successive blocks. A smoke test reports raw bounds but
// never claims a trend. Growth is a lead to investigate, not proof of a leak.
export function describeSeries(values) {
  if (!values.length || values.some(n => !Number.isFinite(n))) return null
  const summary = { first: round(values[0]), last: round(values.at(-1)), peak: round(Math.max(...values)) }
  if (values.length < 9) return summary
  const n = Math.floor(values.length / 3)
  const thirds = [values.slice(0, n), values.slice(n, -n), values.slice(-n)].map(block => round(median(block)))
  return { ...summary, thirds, increasing: thirds[0] < thirds[1] && thirds[1] < thirds[2] }
}

function sum(items, key = 'privateKiB') {
  return items.length && items.every(p => Number.isFinite(p[key]))
    ? items.reduce((total, p) => total + p[key], 0) / 1024 : null
}

export function footprint(processes) {
  if (!processes.length || processes.some(p => !Number.isFinite(p.workingSetKiB))) throw Error('Missing app process memory.')
  return {
    processes: processes.length,
    workingSetMiB: sum(processes, 'workingSetKiB'),
    privateMiB: sum(processes, 'privateKiB'),
    gpuProcessWorkingSetMiB: sum(processes.filter(p => p.type === 'GPU'), 'workingSetKiB'),
  }
}

// A stopped game can leave a reusable Chromium renderer. Keep its cost
// separate from the editor even if Windows recycles the renderer PID.
export function privateByRole({ processes, editorPid }) {
  const other = processes.filter(p => p.type === 'Tab' && p.pid !== editorPid)
  return {
    browserPrivateMiB: sum(processes.filter(p => p.type === 'Browser')),
    gpuPrivateMiB: sum(processes.filter(p => p.type === 'GPU')),
    utilityPrivateMiB: sum(processes.filter(p => p.type === 'Utility')),
    otherRenderers: other.length,
    otherRendererPrivateMiB: !Number.isSafeInteger(editorPid) ? null : other.length ? sum(other) : 0,
  }
}

// Assign roles while frames are alive. At Stop, the same OS process may be
// reused by Chromium even though all of its game frames have gone away.
// Sample every measured cycle independently of debugger/collection cadence.
export function processHistory() {
  const tracks = new Map()
  return {
    observe(snapshot, stopped) {
      for (const p of snapshot.processes) {
        if (!Number.isFinite(p.creationTime)) continue
        const key = p.pid + ':' + p.creationTime
        if (!tracks.has(key)) tracks.set(key, { pid: p.pid, creationTime: p.creationTime, type: p.type, roles: new Set(), values: [] })
        const track = tracks.get(key)
        if (p.pid === snapshot.editorPid) track.roles.add('editor')
        if (snapshot.playPids?.includes(p.pid)) track.roles.add('play')
        if (snapshot.inspectPids?.includes(p.pid)) track.roles.add('inspect')
        if (stopped) track.values.push(p.privateKiB == null ? null : p.privateKiB / 1024)
      }
    },
    report() {
      return [...tracks.values()].map(({ roles, values, ...process }) => ({
        ...process, roles: [...roles], stoppedSamples: values.length, stoppedPrivateMiB: describeSeries(values),
      }))
    },
  }
}

// Run inside the disposable game's own page. Observe the real dispose path,
// without disposing the game ourselves or keeping a reference after Stop.
function watchStop(token, expected) {
  const game = window.__game
  const info = game.view.renderer.info
  const gl = game.view.renderer.getContext()
  const canRelease = !!gl.getSupportedExtensions()?.includes('WEBGL_lose_context')
  const gpu = () => ({ textures: info.memory.textures, geometries: info.memory.geometries, programs: info.programs?.length ?? null })
  // At pagehide the child can already have lost window.parent. Hand the
  // editor a dedicated port up front, before Chromium starts detaching it.
  const link = new MessageChannel()
  window.parent.postMessage({ token }, '*', [link.port2])
  const report = data => link.port1.postMessage(data)
  window.addEventListener('message', event => {
    if (event.data?.message?.type === 'closing') report({ closing: true })
  })
  window.addEventListener('pagehide', () => report({ pagehide: true }), { capture: true, once: true })
  const dispose = game.dispose
  game.dispose = function (...args) {
    report({ disposing: true })
    try {
      const result = dispose.apply(this, args)
      report({ disposed: true, remainingObjects: game.world.entities.size, contextReleased: gl.isContextLost(), after: gpu() })
      return result
    } catch (error) {
      report({ error: String(error) })
      throw error
    }
  }
  return { before: gpu(), canRelease, objects: game.world.entities.size, edited: game.world.getEntity('memory-probe')?.name === expected }
}

async function playOnce(app, { name, selector, enterGameplay, stop }, label) {
  await app.eval(scene + '.renameEntity("' + marker + '", ' + JSON.stringify(label) + ')')
  const { playMs } = await start(app, selector)
  await enterGameplay(app, name)
  const token = randomUUID()
  await app.eval(`(() => {
    window.__memoryStop = null
    const receive = ({ data, ports }) => {
      if (data?.token !== '${token}' || !ports[0]) return
      window.removeEventListener('message', receive)
      window.__memoryStop = { connected: true }
      const port = ports[0]
      port.onmessage = event => {
        Object.assign(window.__memoryStop, event.data)
        if (event.data.disposed || event.data.error) port.close()
      }
    }
    window.addEventListener('message', receive)
  })()`)
  const game = await app.gameEval('(' + watchStop.toString() + ')(' + JSON.stringify(token) + ',' + JSON.stringify(label) + ')')
  if (!game?.edited || !(game.objects > 0)) throw Error('The fresh hand edit did not reach Play in ' + label)
  await app.waitFor('window.__memoryStop?.connected', 'the disposal probe to connect')
  const playing = await app.call('dev:memory', {})
  if (playing.playFrames !== 1) throw Error('Expected a single Play frame, got ' + playing.playFrames)
  await stop(app, name)
  await app.waitFor(`!document.querySelector('iframe[data-age-game="play"]')`, 'the old game frame to leave in ' + label)
  const disposal = await app.waitFor('window.__memoryStop?.disposed && window.__memoryStop', 'runtime disposal in ' + label, 3500)
    .catch(async () => { throw Error('Missing disposal signal in ' + label + ' · ' + JSON.stringify(await app.eval('window.__memoryStop'))) })
  if (disposal.remainingObjects !== 0) throw Error('The world retained objects after Stop in ' + label)
  if (game.canRelease && !disposal.contextReleased) throw Error('The game WebGL context was still active after Stop in ' + label)
  return { label, playMs, game, playing, disposal }
}

async function switchTo(app, id, expected) {
  const ok = await app.eval(experiments + '.api.viewExperiment(' + JSON.stringify(id) + ')', 60_000)
  if (!ok) throw Error('Could not switch to ' + (id ? 'the experiment' : 'the game'))
  await app.waitFor(`${scene}.doc && !${experiments}.getState().switching &&
    !document.querySelector('[data-testid=project-loading]') && window.__foliageViewport?.renderCount`, 'the destination editor', 60_000)
  const actual = await app.eval(scene + '.doc.entities.find(e => e.id === "' + marker + '")?.name')
  if (actual !== expected) throw Error('An edit was lost or crossed projects. Expected ' + expected + ', found ' + actual)
}

async function idle(app) {
  const metrics = await app.call('dev:memory', { on: true })
  const gpu = await app.eval(`(() => {
    const info = window.__foliageViewport.backend.renderer.info
    return { textures: info.memory.textures, geometries: info.memory.geometries, programs: info.programs?.length ?? null }
  })()`)
  if (!Number.isFinite(metrics.editor?.heapBytes) || !Number.isFinite(gpu.textures)) throw Error('No post-GC editor or WebGL measurements.')
  return { ...metrics, gpu }
}

export async function measureMemory(app, options) {
  if (app.options.env?.FOLIAGE_SCRIPTED_ONLY !== '1') throw Error('Memory tests require scripted-only automation.')
  const { plan, run } = options
  const snapshots = 'memory.ndjson'
  const save = data => appendFileSync(join(run, snapshots), JSON.stringify(data) + '\n')
  const initial = 'Starting marker'
  await app.call('scene.createEntity', { id: marker, name: initial, preset: 'empty' })
  const copy = await app.eval(experiments + ".api.moveToExperiment(window.__foliage.agent.getState().activeThreadId, 'Memory trial', []).then(e => e?.id)", 60_000)
  if (!copy) throw Error('Could not make the disposable experiment')
  let previous = initial
  const samples = []
  const history = processHistory()
  let peakMiB = 0
  // Guard a prolonged run against runaway growth. This is a machine safety
  // limit on the app's summed process working sets, not a performance target.
  const ceiling = Math.min(8192, totalmem() / MiB / 2)
  let disposals = 0, switches = 0
  const play = !plan.control || plan.control === 'play' || plan.control === 'mixed'
  const switching = !plan.control || plan.control === 'switch' || plan.control === 'mixed'
  const began = performance.now()
  let started, warmupMs
  let cycles = 0
  do {
    const warming = cycles < plan.warmup
    if (cycles === plan.warmup) {
      started = performance.now()
      warmupMs = Math.round(started - began)
    }
    // Use the same collection path in each control. Two Plays in the same
    // project isolate frame teardown. Two switches alone isolate editor reload.
    if (plan.control === 'idle') await new Promise(resolve => setTimeout(resolve, 50))
    const main = play ? await playOnce(app, options, 'Game ' + cycles) : null
    if (switching) await switchTo(app, copy, previous)
    const trial = play ? await playOnce(app, options, 'Experiment ' + cycles) : null
    if (trial) previous = trial.label
    if (switching) await switchTo(app, null, main?.label ?? initial)
    if (switching) switches += 2
    if (play) disposals += 2
    // Keep disposal and process safety checks on every cycle, even when
    // measuring how much the debugger and explicit GC disturb an idle app.
    const count = cycles + 1 - plan.warmup
    const collect = !plan.passive && (warming || count === 1 || count === plan.cycles || count % (plan.gc ?? 1) === 0)
    const stopped = collect ? await idle(app) : await app.call('dev:memory', {})
    const elapsedMs = Math.round(performance.now() - began)
    save({ cycle: cycles + 1, warming, elapsedMs, main, trial, stopped })
    const after = footprint(stopped.processes)
    if (!warming) {
      if (main) history.observe(main.playing, false)
      if (trial) history.observe(trial.playing, false)
      history.observe(stopped, true)
    }
    const active = [main, trial].filter(Boolean).map(x => footprint(x.playing.processes).workingSetMiB)
    peakMiB = Math.max(peakMiB, after.workingSetMiB, ...active)
    if (peakMiB > ceiling) throw Error('Stopping memory run for safety. Combined working sets exceeded ' + Math.round(ceiling) + ' MiB.')
    cycles++
    if (!collect) {
      if (plan.passive && !warming && (count === 1 || count % 10 === 0 || count === plan.cycles)) {
        console.log('  measured cycle ' + count + ' · ' + Math.round(elapsedMs / 1000) + ' s · app working sets ' + round(after.workingSetMiB) + ' MiB')
      }
      continue
    }
    const editor = stopped.editor
    const tab = stopped.processes.find(p => p.pid === stopped.editorPid)
    const sample = {
      editorPrivateMiB: tab?.privateKiB == null ? null : tab.privateKiB / 1024,
      editorWorkingSetMiB: tab ? tab.workingSetKiB / 1024 : null,
      editorEmbedderMiB: editor.embedderBytes == null ? null : editor.embedderBytes / MiB,
      editorBackingMiB: editor.backingBytes == null ? null : editor.backingBytes / MiB,
      ...after, ...privateByRole(stopped), editorHeapMiB: editor.heapBytes / MiB, mainHeapMiB: stopped.mainHeapBytes / MiB,
      nodes: editor.nodes, documents: editor.documents, listeners: editor.listeners, ...stopped.gpu,
    }
    if (!warming) samples.push(sample)
    if (warming || samples.length === 1 || count % 10 === 0 || count === plan.cycles) console.log(
      '  ' + (warming ? 'warm-up' : 'measured') + ' cycle ' + (warming ? cycles : count) + ' · ' + Math.round(elapsedMs / 1000)
      + ' s · editor heap after GC ' + round(sample.editorHeapMiB) + ' MiB · app working sets ' + round(sample.workingSetMiB) + ' MiB')
  } while (cycles <= plan.warmup || (plan.cycles ? cycles - plan.warmup < plan.cycles : performance.now() - started < plan.durationMs))

  // A renderer may retire after the last frame or remain available for reuse.
  // Keep this quiet period out of cycle timing and all block medians.
  const measuredMs = Math.round(performance.now() - started)
  const idleAfterRun = []
  if (plan.passive) {
    await app.waitFor(`window.__foliage.play.getState().behaviorsLoaded && !document.querySelector('iframe[data-age-game]')`, 'Play and inspection to finish', 30_000)
    const ended = performance.now()
    for (const ms of [0, 3000, 12_000]) {
      await new Promise(resolve => setTimeout(resolve, Math.max(0, ms - (performance.now() - ended))))
      const snapshot = await app.call('dev:memory', {})
      if (snapshot.playFrames || snapshot.inspectPids.length) throw Error('Unexpected game frame during the idle sample.')
      idleAfterRun.push({ idleMs: Math.round(performance.now() - ended), ...snapshot })
    }
  }

  return {
    mode: plan.mode, control: plan.control, snapshots, warmupCycles: plan.warmup, warmupMs, measuredCycles: cycles - plan.warmup, collectedSamples: samples.length,
    measuredMs, disposalsIncludingWarmup: disposals, switchesIncludingWarmup: switches,
    peakSampledWorkingSetMiB: round(peakMiB),
    processHistory: history.report(),
    ...(plan.passive ? { idleAfterRun } : {}),
    stoppedAfterEditorGC: samples.length ? Object.fromEntries(Object.keys(samples[0]).map(k => [k, describeSeries(samples.map(s => s[k]))])) : null,
  }
}

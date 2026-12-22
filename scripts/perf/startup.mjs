import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

const play = 'window.__foliage.play.getState()'

// Use a common epoch across the editor and game pages. Measure through the
// first completed draw, independent of the test driver's polling interval.
async function firstFrame(app, at, edited = false) {
  const frame = await app.waitForGame(`window.__game?.firstFrameAt >= ${at} &&
    ${edited ? 'window.__foliageBenchEdit === true' : 'true'} && ({
      at: window.__game.firstFrameAt, origin: performance.timeOrigin, load: window.__game.lastLoad,
      interactive: performance.getEntriesByType('navigation')[0].domInteractive,
      marks: Object.fromEntries(performance.getEntriesByType('mark')
        .filter(m => m.name.startsWith('foliage:')).map(m => [m.name.slice(8), m.startTime]))
    })`, edited ? 'the edited behavior to run and draw' : 'the first frame of this run', 60_000)
  const gameMs = frame.at - frame.origin
  // Script requests can overlap when an inspector also starts. Only
  // attribute the tail to one request when we can identify it unambiguously.
  const responses = (await app.call('dev:bundleTimings')).filter(r => r.at >= frame.origin && r.at <= frame.at)
  const [script] = responses
  const bundle = {
    documentInteractiveMs: Math.round(frame.interactive),
    requests: responses.map(r => ({ buildId: r.id, atMs: Math.round(r.at - frame.origin), prepareMs: Math.round(r.duration) })),
    // Includes interprocess transfer, streaming compilation and scheduling.
    responseToEntryMs: responses.length === 1 ? Math.round(frame.origin + frame.marks.entry - script.at - script.duration) : null,
  }
  const phases = {}
  let last = 0
  // These are elapsed intervals. Some file reads overlap physics startup.
  for (const [name, end] of Object.entries({
    navigationToEntry: 'entry', engineModules: 'engine', projectModules: 'boot',
    registryAndSetup: 'physics', physics: 'physicsReady', waitForSave: 'construct',
    createRuntime: 'constructed', projectFiles: 'projectReady', runEntry: 'scene',
    loadScene: 'start', firstDraw: null,
  })) {
    const time = end ? frame.marks[end] : gameMs
    if (!Number.isFinite(time) || time < last - 0.01) throw new Error('Missing or out-of-order startup phase: ' + name)
    phases[name + 'Ms'] = Math.round(time - last)
    last = time
  }
  function elapsed(start, end) {
    const duration = frame.marks[end] - frame.marks[start]
    if (!Number.isFinite(duration) || duration < 0) throw new Error('Missing or out-of-order renderer phase: ' + start)
    return Math.round(duration)
  }
  const renderer = {
    webglMs: elapsed('webgl', 'webglReady'),
    studioEnvironmentMs: frame.marks.studio === undefined ? null : elapsed('studio', 'studioReady'),
    // The message carries immutable blob references. Include decoding and
    // local IndexedDB reads in the separate hint-to-usable-pixels interval.
    atlasPreviewMs: frame.marks.atlasReceived === undefined ? null : elapsed('atlasRequested', 'atlasReceived'),
    atlasLookupMs: frame.marks.atlasUsable === undefined ? null : elapsed('atlasHint', 'atlasUsable'),
    atlasPreviewMiss: frame.marks.atlasMiss !== undefined,
    particleAtlasMs: frame.marks.particlesReady === undefined ? null : elapsed('particlesRequested', 'particlesReady'),
    particleAtlasMiss: frame.marks.particlesMiss !== undefined,
  }
  const { id, durationMs, marks } = await app.eval(`({
    id: ${play}.build.id, durationMs: ${play}.build.durationMs,
    marks: ['request', 'saved', 'built', 'frame'].map(key =>
      performance.timeOrigin + performance.getEntriesByName('foliage:play:' + key, 'mark')[0].startTime)
  })`)
  const [request, saved, built, create] = marks
  if (request < at - 1 || saved < request || built < saved || create < built) throw new Error('Stale editor Play timings')
  const editor = {
    toRequestMs: Math.round(request - at), saveMs: Math.round(saved - request),
    buildWaitMs: Math.round(built - saved), releaseAndSetupMs: Math.round(create - built),
    toNavigationMs: Math.round(frame.origin - create),
  }
  return {
    totalMs: Math.round(frame.at - at), buildId: id, buildMs: durationMs,
    beforeGameMs: Math.round(frame.origin - at), editor, gameMs: Math.round(gameMs), bundle, phases, renderer, load: frame.load,
  }
}

export async function start(app, selector) {
  await app.eval(`window.addEventListener('click', () => {
    window.__perfClick = { at: performance.timeOrigin + performance.now(), buildStatus: ${play}.buildStatus }
  }, { capture: true, once: true })`)
  await app.click({ text: 'Play', selector })
  await app.waitFor(`${play}.status === 'playing'`, 'Play to start', 60_000)
  const click = await app.eval('window.__perfClick')
  const { totalMs, ...frame } = await firstFrame(app, click.at)
  return { playMs: totalMs, buildAtClick: click.buildStatus, ...frame }
}

// Measure a real Tuning command through the first draw with the new exposure.
// The dev RPC round trip to dispatch the command is included, polling is not.
export async function tune(app) {
  // Watch the entire interval, including the frame caused by making the
  // control. A new look can enable lighting and post before the first move,
  // keeping the game busy while that move waits for delivery.
  await app.eval(`(() => {
    const trace = window.__perfSlider = { published: [] }
    trace.unsubscribe = window.__foliageSliders.subscribe(({ doc }, prev) => {
      if (doc === prev.doc) return
      const slider = doc.sliders.find(s => s.id === 'perfExposure')
      if (slider && slider.value !== trace.published.at(-1)?.value) {
        trace.published.push({ value: slider.value, at: performance.timeOrigin + performance.mark('foliage:tuning:published').startTime })
      }
    })
  })()`)
  const first = await app.gameEval(`(() => {
    const game = window.__game
    const mark = name => performance.timeOrigin + performance.mark('foliage:tuning:' + name).startTime
    const trace = window.__perfSlider = { changes: [] }
    const fromHost = game.sliders.fromHost
    const render = game.view.render
    trace.restore = () => { game.sliders.fromHost = fromHost; game.view.render = render }
    game.sliders.fromHost = function (doc, ...args) {
      const slider = doc.sliders.find(s => s.id === 'perfExposure')
      if (!slider || slider.value === trace.changes.at(-1)?.value) return fromHost.call(this, doc, ...args)
      const received = mark('received')
      const result = fromHost.call(this, doc, ...args)
      trace.changes.push({ value: slider.value, received, applied: mark('applied') })
      return result
    }
    game.view.render = function (...args) {
      const change = trace.changes.at(-1)
      if (!change || change.frame) return render.apply(this, args)
      const { look, renderer } = this
      const { beginFrame, draw } = look
      const frame = { exposure: game.environment.look?.exposure, post: look.usesPost, programsBefore: renderer.info.programs.length }
      const timed = (fn, field) => function (...values) {
        const start = performance.now()
        const value = fn.apply(this, values)
        frame[field] = performance.now() - start
        return value
      }
      look.beginFrame = timed(beginFrame, 'lightingMs')
      look.draw = timed(draw, 'drawMs')
      change.start = mark('render')
      try {
        const result = render.apply(this, args)
        change.drawn = mark('drawn')
        change.frame = { ...frame, renderMs: change.drawn - change.start, programsAfter: renderer.info.programs.length,
          postSubmitMs: look.usesPost && !look.flat2d.active ? look.post.lastSubmitMs : null }
        return result
      } finally {
        look.beginFrame = beginFrame
        look.draw = draw
      }
    }
    return game.firstFrameAt
  })()`)
  const now = () => performance.timeOrigin + performance.now()
  const commands = [now()]
  const made = await app.call('tool:sliders', { make: [{
    id: 'perfExposure', label: 'Exposure', min: 0.25, max: 3, step: 0.05,
    targets: [{ on: 'environment', field: 'look.exposure' }],
  }] })
  if (made.isError) throw new Error(made.text)
  for (const exposure of [1.75, 0.75, 1.5, 1]) {
    if (await app.gameEval('window.__game.environment.look?.exposure') === exposure) throw new Error('Expected a change in exposure')
    commands.push(now())
    const result = await app.call('tool:sliders', { values: { perfExposure: exposure } })
    if (result.isError) throw new Error(result.text)
    await app.waitForGame(`window.__perfSlider?.changes.at(-1)?.frame?.exposure === ${exposure}`, 'a frame with the new exposure')
    if (first !== await app.gameEval('window.__game.firstFrameAt')) throw new Error('Tuning restarted the game')
  }
  const published = await app.eval('(window.__perfSlider.unsubscribe(), window.__perfSlider.published)')
  const changes = await app.gameEval('(window.__perfSlider.restore(), window.__perfSlider.changes)')
  const [make, ...frames] = commands.map((at, index) => {
    const change = changes[index]
    const event = published[index]
    if (!change || !event || event.value !== change.value) throw new Error('Missing Tuning phase')
    // If both messages land before a frame, only the moved value is drawn.
    if (index === 0 && !change.frame) return null
    const { frame, drawn, received, applied, start } = change
    if (!frame || drawn < at) throw new Error('Missing Tuning frame')
    const previous = changes[index - 1]
    const blocked = previous?.frame ? Math.max(0, Math.min(received, previous.drawn) - Math.max(event.at, previous.start)) : 0
    return {
      ...frame, commandToDrawMs: Math.round(drawn - at),
      commandToPublishMs: Math.round(event.at - at), deliveryMs: Math.round(received - event.at),
      deliveryDuringPreviousRenderMs: Math.round(blocked),
      applyMs: Math.round(applied - received), waitForRenderMs: Math.round(start - applied),
    }
  })
  return { commandToDrawMs: frames.map(f => f.commandToDrawMs), make, frames }
}

// Use an external edit to exercise the real file watcher, build queue and
// automatic restart. A newer build alone doesn't prove its code ran.
export async function editBehavior(app, dir, name) {
  const project = await app.eval('window.__foliage.project.getState().project.path')
  const behavior = { 'Lantern platformer': 'GemCounter.ts', 'Capsule rings': 'ScoreKeeper.ts', 'Top-down map': 'TakeCrates.ts' }[name]
  const file = realpathSync(join(project, 'behaviors', behavior))
  const rel = relative(realpathSync(join(dir, 'projects')), file)
  if (isAbsolute(rel) || rel.split(sep)[0] === '..') throw new Error('Expected a disposable demo copy')
  const original = readFileSync(file, 'utf8')
  const updated = original.replace(/(\bdescription:\s*['"])/, '$1Edited during benchmark. ')
  if (updated === original) throw new Error('Expected a description in ' + behavior)
  const previous = await app.eval(`(() => {
    const runs = window.__perfInspections = []
    window.__perfObserver = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.dataset?.ageGame === 'inspect') runs.push(Number(new URL(node.src).searchParams.get('build')))
      }
    })
    window.__perfObserver.observe(document.body, { childList: true, subtree: true })
    return ${play}.build.id
  })()`)
  const at = performance.timeOrigin + performance.now()
  writeFileSync(file, updated + '\nObject.assign(globalThis, { __foliageBenchEdit: true })\n')
  const { totalMs, ...frame } = await firstFrame(app, at, true)
  if (frame.buildId <= previous) throw new Error('The edited behavior did not trigger a new build')
  await app.waitFor(`${play}.behaviors.some(b => b.name === '${behavior.slice(0, -3)}' &&
    b.description?.startsWith('Edited during benchmark. '))`, 'the editor to receive the updated behavior')
  const inspections = await app.eval('(window.__perfObserver.disconnect(), window.__perfInspections)')
  return { behavior, editMs: totalMs, inspections, ...frame }
}

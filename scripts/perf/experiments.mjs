import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Runs last in the disposable Capsule rings copy. Exercise the real composer,
// background editors, engine writes, save and undo checkpoints together.
export async function measureExperiments(app) {
  if (app.options.env?.FOLIAGE_SCRIPTED_ONLY !== '1') throw Error('Experiments require scripted-only automation')
  const game = await app.eval('window.__foliage.project.getState().project.path')
  const scene = dir => readFileSync(join(dir, 'scenes', 'main.scene.json'), 'utf8')
  const before = scene(game)
  const names = ['Trial crate A', 'Trial crate B']
  for (const name of names) {
    const queued = await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'box', name }]] })
    if (!queued) throw Error('Could not queue the scripted experiment')
  }
  // The benchmark must also work without Claude installed.
  await app.eval(`window.__foliage.agent.setState(s => ({
    providers: s.providers.map(p => p.id === 'claude' ? { ...p, installed: true, authenticated: true, problem: null } : p)
  }))`)
  await app.waitFor("document.querySelector('[data-agent-panel] textarea')", 'the chat composer')
  await app.click('[data-agent-panel] textarea')
  await app.type('Try different crates')
  await app.click('[data-testid=try-separately]')
  await app.click('[data-agent-panel] button[aria-label="How many versions"]')
  await app.click({ text: 'Two versions to compare', selector: '[role=menuitem]' })
  await app.waitFor("document.querySelector('[data-testid=try-separately]').textContent.includes('Try 2 versions')", 'two versions')
  await app.eval(`(() => {
    const send = document.querySelector('[data-agent-panel] button[aria-label="Send message"]')
    if (!send || send.disabled) throw Error('Cannot start experiments')
    const start = performance.now()
    let peak = 0
    const stop = window.__foliage.agent.subscribe(({ threads }) => {
      const running = threads.filter(t => t.running).length
      peak = Math.max(peak, running)
      const done = threads.filter(t => t.items.some(i => i.kind === 'reply-end' && i.after))
      if (threads.some(t => t.outcome === 'error')) {
        stop()
        window.__experimentResult = { failed: true }
        return
      }
      if (done.length !== 2 || running || done.some(t => t.finishing)) return
      stop()
      window.__experimentResult = { peak, elapsedMs: Math.round(performance.now() - start) }
    })
    send.click()
  })()`)
  const result = await app.waitFor('window.__experimentResult', 'both scripted experiments to save', 120_000)
  if (result.failed) throw Error('Scripted experiment failed')
  const copies = await app.eval('window.__foliage.experiments.getState().list.map(e => e.dir)')
  if (result.peak !== 2 || copies.length !== 2) throw Error('Expected two overlapping experiments')
  const edits = copies.map(dir => JSON.parse(scene(dir)).entities.map(e => e.name).filter(name => names.includes(name)))
  if (edits.some(e => e.length !== 1) || new Set(edits.flat()).size !== 2 || scene(game) !== before) {
    throw Error('Experiment changes were lost or escaped their copies')
  }
  const hosts = await app.eval("window.bridge.invoke('experiments:hosts')", 15_000)
  if (new Set(hosts.map(h => h.pid)).size !== 2 || !copies.every(dir => hosts.some(h => h.dir === dir))) {
    throw Error('Each concurrent experiment needs its own editor')
  }
  return { ...result, hostMemoryMB: hosts.map(h => h.memoryMB || null) }
}

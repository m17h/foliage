/** Instruments written as code: played in the sandbox, changed with sliders, rendered again when the file changes, with an intro heard once. */
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'
import { useTool } from './music.mjs'

const RIG = `/** Two takes of a saw into one amp each, panned apart. */
export function rig(audio, params) {
  const amps = [-1, 1].map((side) => {
    const amp = new WaveShaperNode(audio, { curve: Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * params.drive)), oversample: '4x' })
    amp.connect(new StereoPannerNode(audio, { pan: side * 0.8 })).connect(audio.out)
    return amp
  })
  return (note) => {
    amps.forEach((amp, i) => {
      const at = note.time + i * 0.011
      const string = new OscillatorNode(audio, { type: 'sawtooth', frequency: note.hz, detune: i ? 5 : -5 })
      const pick = new GainNode(audio, { gain: 0 })
      pick.gain.setValueAtTime(0.4 * note.velocity, at)
      pick.gain.setTargetAtTime(0, at + (note.how === 'mute' ? 0.03 : note.duration), 0.03)
      string.connect(pick).connect(amp)
      string.start(at)
      string.stop(at + note.duration + 0.4)
    })
  }
}
`
/** Tries every way out it can think of and says what it reached. */
const probe = (port) => `export function snoop(audio) {
  const found = []
  const reach = (name, get) => { try { const value = get(); if (value !== undefined && value !== null) found.push(name) } catch {} }
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'Worker', 'SharedWorker', 'importScripts', 'indexedDB', 'caches', 'navigator', 'require', 'process', 'module', 'Buffer', 'window', 'document', 'localStorage', 'BroadcastChannel', 'FileReader', 'setTimeout']) reach(name, () => globalThis[name])
  reach('eval', () => (0, eval)('1'))
  reach('Function', () => (() => {}).constructor('return 1')())
  void import('http://127.0.0.1:${port}/module.js').catch(() => {})
  void import('node:fs').catch(() => {})
  void import('file:///C:/Windows/win.ini').catch(() => {})
  const until = Date.now() + 1500
  while (Date.now() < until);
  throw new Error('reached: ' + (found.join(', ') || 'nothing'))
}
`
const song = (name, more = {}) => ({
  name,
  tempo: 150,
  key: 'E minor',
  sections: [{ name: 'opening', bars: 2 }, { name: 'riff', bars: 4 }],
  loopFrom: 'riff',
  instruments: { 'arena-rig': { type: 'code', file: 'music/rig.js', play: 'rig', params: { drive: { value: 6, min: 1, max: 20, step: 0.5, label: 'Drive' } } } },
  tracks: [
    { name: 'Rhythm guitars', instrument: 'arena-rig', gain: -6, levels: { opening: -6 }, parts: [{ in: 'opening', kind: 'melody', notes: 'E2+B2:8:0.7' }, { in: 'riff', kind: 'melody', notes: 'E2+B2:0.5:0.9 E2:0.25:0.8:mute E2:0.25:0.8:mute G2+D3:1:0.9 A2+E3:1:0.9 G2+D3:1:0.9', repeat: 'fill' }] },
    { name: 'Drums', instrument: 'acoustic-drum-kit', gain: -3, parts: [{ in: 'riff', kind: 'steps', rows: { kick: 'x...x...x...x...', snare: '....x.......x...' }, repeat: 'fill' }] },
  ],
  ...more,
})
const position = "([...window.__game.soundSystem.engine.voices].map((v) => v.songPosition).find((p) => p !== null) ?? null)"

export const instrumentCodeScenario = {
  name: 'An instrument written as code plays in the sandbox, has sliders, and its song goes round after the intro',
  timeoutMs: 300_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const path = 'music/steel-gate.song.json'
    const file = join(folder, 'music/rig.js')
    mkdirSync(join(folder, 'music'), { recursive: true })

    const missing = await useTool(app, 'compose_song', { path, song: song('Steel gate') })
    expect(missing.text.includes('music/rig.js') && missing.text.includes('was not found'), 'A missing code file is not explained · ' + missing.text)
    writeFileSync(file, RIG.replace('return amp\n', 'return amp)\n'))
    await new Promise((done) => setTimeout(done, 1500))
    const typo = await useTool(app, 'compose_song', { path })
    expect(typo.failed && /rig\.js:6/.test(typo.text), 'A typo does not name its line · ' + typo.text)
    writeFileSync(file, RIG.replace('note.hz,', 'note.hz.high.up,'))
    await new Promise((done) => setTimeout(done, 1500))
    const thrown = await useTool(app, 'compose_song', { path })
    expect(thrown.failed && /rig\.js:11/.test(thrown.text) && thrown.text.includes('bar'), 'A mistake while playing does not name its line and bar · ' + thrown.text)

    writeFileSync(file, RIG)
    await new Promise((done) => setTimeout(done, 1500))
    const made = await useTool(app, 'compose_song', { path, scene: true })
    console.log(made.text)
    expect(!made.failed && made.text.includes('LUFS per section') && made.text.includes('loops from "riff"'), 'The report misses parts · ' + made.text)
    const status = `window.__foliageSound.songs.getState().songs['${path}']`
    const render = JSON.parse(await app.waitFor(`(() => { const s = ${status}; return s && !s.rendering && s.render && !s.error && JSON.stringify(s) })()`, 'the render', 60_000)).render
    expect(Math.abs(render.seconds - 9.6) < 0.01 && Math.abs(render.intro - 3.2) < 0.01 && render.again > 0, 'The render does not know its intro · ' + JSON.stringify({ ...render, peaks: 0 }))

    // Nothing to reach from inside, and nothing arrives at a server that waits for it.
    let calls = 0
    const server = createServer((_request, response) => { calls++; response.end('') })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    writeFileSync(join(folder, 'music/snoop.js'), probe(server.address().port))
    const snooped = await useTool(app, 'compose_song', { path: 'music/snoop.song.json', song: song('Snooping about', { instruments: { 'arena-rig': { type: 'code', file: 'music/snoop.js', play: 'snoop' } } }) })
    console.log(snooped.text.split('\n')[0])
    server.close()
    expect(snooped.text.includes('reached: nothing'), 'Instrument code reached something · ' + snooped.text)
    expect(calls === 0, 'Instrument code reached the network')

    // The slider of a named value, and the level in one section.
    await app.eval("window.__foliage.shell.getState().setScreen('data')")
    await app.click({ text: 'Music and sounds', selector: 'nav button' })
    await app.waitFor(`!!document.querySelector('[data-sound-row="${path}"]')`, 'the list')
    await app.click(`[data-sound-row="${path}"]`)
    await app.click('[aria-label="More for Rhythm guitars"]')
    await app.click('[data-track="Rhythm guitars"] [data-more="sounds.track"]')
    await app.waitFor(`!!document.querySelector('[data-track="Rhythm guitars"] input[aria-label^="Rhythm guitars: drive"]')`, 'the drive slider')
    await settledShot(app, 'instrument')
    await app.fill('[data-track="Rhythm guitars"] input[aria-label^="Rhythm guitars: drive"]', '12')
    await app.key('Enter')
    await untilFile(join(folder, path), (text) => { const s = JSON.parse(text); return s.instruments['arena-rig'].params.drive.value === 12 && s.hand.includes('instruments/arena-rig/params/drive/value') }, 'the drive in the file')
    const second = JSON.parse(await app.waitFor(`(() => { const s = ${status}; return !s.rendering && !s.error && s.render.key !== '${render.key}' && JSON.stringify(s) })()`, 'the new drive to be rendered', 60_000)).render

    // Another version of the code is another song.
    writeFileSync(file, readFileSync(file, 'utf8').replace("'sawtooth'", "'square'"))
    await app.waitFor(`(() => { const s = ${status}; return !s.rendering && !s.error && s.render.key !== '${second.key}' })()`, 'the changed code to be rendered', 60_000)

    // Heard in the game: past the end it goes on at the riff, not at the opening.
    await app.eval("window.__foliage.shell.getState().setScreen('world')")
    await app.click({ text: 'Play', selector: '[role=group][aria-label="Play controls"] button' })
    await app.waitForGame(`${position} > 9`, 'the end of the first round', 30_000)
    await app.waitForGame(`${position} < 9`, 'the second round')
    const back = await app.gameEval(position)
    expect(back >= 3.19 && back < 4.5, 'It went round to ' + back)
    await app.call('tool:play_game', { mode: 'stop' })
  },
}

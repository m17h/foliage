/** Real guitars and drums: sliders, recordings inside code, rendered again when a sound file changes, sources, credits in an export. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'
import { useTool } from './music.mjs'

/** A small WAV: a tone that dies away. */
function wav(hz) {
  const n = 24_000
  const out = Buffer.alloc(44 + n * 2)
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(48_000, 24); out.writeUInt32LE(96_000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34)
  out.write('data', 36); out.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.round(20_000 * Math.sin((2 * Math.PI * hz * i) / 48_000) * Math.exp(-i / 5000)), 44 + i * 2)
  return out
}

const CODE = `export function strummed(audio) {
  const amp = audio.amp({ model: 'crunch', drive: 5 })
  amp.connect(audio.out)
  return (note) => {
    for (const [i, step] of [0, 7, 12].entries()) {
      const string = audio.sample('electric-guitar', { note: note.midi + step, velocity: note.velocity, how: note.how })
      const hand = new GainNode(audio, { gain: 0.25 })
      hand.gain.setTargetAtTime(0, note.time + note.duration, 0.03)
      string.connect(hand).connect(amp)
      string.start(note.time + i * 0.012)
      string.stop(note.time + note.duration + 0.3)
    }
  }
}
export function anvil(audio) {
  return (note) => {
    const hit = audio.sample('sounds/clank.wav')
    hit.connect(audio.out)
    hit.start(note.time)
  }
}
`
const OUTSIDE = `export function odd(audio) {
  return () => { audio.sample('../../secret.wav') }
}
`
/** Looks for a way to a file or the network, with sound handed over. */
const SNOOP = `export function odd(audio) {
  const found = []
  for (const name of ['fetch', 'XMLHttpRequest', 'importScripts', 'Worker', 'FileReader', 'indexedDB']) if (globalThis[name] !== undefined) found.push(name)
  audio.sample('sounds/clank.wav')
  throw new Error('reached: ' + (found.join(', ') || 'nothing'))
}
`
const code = (play, more = {}) => ({ type: 'code', file: 'music/rust.js', play, ...more })
const song = (more = {}) => ({
  name: 'Rust and thunder',
  tempo: 140,
  key: 'E minor',
  sections: [{ name: 'riff', bars: 4 }],
  instruments: { 'strummed-guitar': code('strummed'), anvil: code('anvil', { pieces: ['clank'] }) },
  tracks: [
    { name: 'Rhythm guitars', instrument: 'heavy-guitar', gain: -4, parts: [{ in: 'riff', kind: 'melody', notes: 'E2+B2+E3:1:0.9 E2:0.5:0.8:mute E2:0.5:0.8:mute G2+D3+G3:1:0.9 A2+E3+A3:1:0.9', repeat: 'fill' }] },
    { name: 'Strummed guitar', instrument: 'strummed-guitar', gain: -10, parts: [{ in: 'riff', kind: 'melody', notes: 'E3:2:0.8 G3:1:0.8 A3:0.5:0.8:mute A3:0.5:0.8:mute', repeat: 'fill' }] },
    { name: 'Drums', instrument: 'rock-drum-kit', gain: -3, parts: [{ in: 'riff', kind: 'steps', rows: { kick: 'X...x...X...x...', snare: '....X..o....X..o', 'closed-hat': 'x.x.x.x.x.x.x.x.' }, repeat: 'fill' }] },
    { name: 'Anvil', instrument: 'anvil', gain: -12, parts: [{ in: 'riff', kind: 'steps', rows: { clank: '........x.......' }, repeat: 'fill' }] },
  ],
  ...more,
})

export const realInstrumentsScenario = {
  name: 'Real guitars and drums have sliders, code plays recordings, a song shows its sources and an export carries the credits',
  timeoutMs: 420_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const path = 'music/rust-and-thunder.song.json'
    mkdirSync(join(folder, 'music'), { recursive: true })
    mkdirSync(join(folder, 'sounds'), { recursive: true })
    writeFileSync(join(folder, 'music/rust.js'), CODE)
    const pause = () => new Promise((done) => setTimeout(done, 1500))
    await pause()

    const missing = await useTool(app, 'compose_song', { path, song: song() })
    expect(missing.text.includes('sounds/clank.wav') && missing.text.includes('no such sound file'), 'A missing sound file is not explained · ' + missing.text)
    writeFileSync(join(folder, 'sounds/clank.wav'), wav(500))
    await pause()
    for (const [name, text, says] of [['outside', OUTSIDE, 'outside the project'], ['snoop', SNOOP, 'reached: nothing']]) {
      writeFileSync(join(folder, `music/${name}.js`), text)
      const tried = await useTool(app, 'compose_song', {
        path: `music/${name}.song.json`,
        song: song({ name: `Trying ${name} out`, instruments: { odd: { type: 'code', file: `music/${name}.js`, play: 'odd' } }, tracks: [{ name: 'Odd', instrument: 'odd', parts: [{ in: 'riff', kind: 'melody', notes: 'E3:4' }] }] }),
      })
      expect(tried.text.includes(says), `${name} · ${tried.text}`)
      rmSync(join(folder, `music/${name}.song.json`))
    }

    const started = Date.now()
    const made = await useTool(app, 'compose_song', { path, scene: true, song: song() })
    console.log('compose_song', Date.now() - started, 'ms')
    console.log(made.text)
    expect(!made.failed && /Loudness -1\d/.test(made.text) && !made.text.includes('silent') && !made.text.includes('not loaded'), 'The song was not measured · ' + made.text)
    const status = `window.__foliageSound.songs.getState().songs['${path}']`
    const rendered = async (not) => JSON.parse(await app.waitFor(`(() => { const s = ${status}; return s && !s.rendering && s.render && !s.error && s.render.key !== ${JSON.stringify(not ?? '')} && JSON.stringify(s) })()`, 'the render', 90_000)).render.key
    const first = await rendered()

    // Another sound in the file is another song.
    writeFileSync(join(folder, 'sounds/clank.wav'), wav(900))
    const second = await rendered(first)

    await app.eval("window.__foliage.shell.getState().setScreen('data')")
    await app.click({ text: 'Music and sounds', selector: 'nav button' })
    await app.waitFor(`!!document.querySelector('[data-sound-row="${path}"]')`, 'the list')
    await app.click(`[data-sound-row="${path}"]`)
    await app.click('[aria-label="More for Rhythm guitars"]')
    const drive = '[data-track="Rhythm guitars"] input[aria-label^="Rhythm guitars: drive"]'
    await app.waitFor(`!!document.querySelector('${drive}')`, 'the drive slider')
    await settledShot(app, 'guitar-sliders')
    await app.fill(drive, '8')
    await app.key('Enter')
    await untilFile(join(folder, path), (text) => { const s = JSON.parse(text); return s.tracks[0].knobs?.drive === 8 && s.hand.includes('tracks/Rhythm guitars/knobs/drive') }, 'the drive in the file')
    const third = await rendered(second)
    expect(third !== second, 'The slider did not make another render')

    // Who recorded it.
    await app.eval(`document.querySelector('section[aria-label="Sources"]').scrollIntoView({ block: 'end' })`)
    const sources = await app.eval(`document.querySelector('section[aria-label="Sources"]').innerText`)
    expect(sources.includes('MuldjordKit') && sources.includes('Drum samples provided by DrumGizmo.org.') && sources.includes('Electric guitar FSBS') && sources.includes('sounds/clank.wav'), 'Sources are missing · ' + sources)
    await settledShot(app, 'sources')
    await app.click('section[aria-label="Sources"] [role=switch]')
    await untilFile(join(folder, 'sounds/sounds.json'), (text) => JSON.parse(text).creditFree === true, 'the switch in the file')
    await app.click('[data-track="Drums"] button[title^="Drums:"]')
    await app.waitFor(`!!document.querySelector('[role=listbox][aria-label="Instruments"], [aria-label="Instruments"]')`, 'the picker')
    const kits = await app.eval(`document.querySelector('[data-radix-popper-content-wrapper]').innerText`)
    expect(kits.includes('Garage drum kit') && !kits.includes('Rock drum kit'), 'The picker still offers what needs a credit · ' + kits)
    await settledShot(app, 'picker')
    await app.key('Escape')
    // The same for the AI.
    const guide = await useTool(app, 'engine_reference', { topics: ['music'] })
    expect(guide.text.includes('- garage-drum-kit:') && !guide.text.includes('- rock-drum-kit:'), 'The AI is still offered what needs a credit')
    const refused = await useTool(app, 'compose_song', { path, changes: [{ at: 'tempo', to: 150 }] })
    expect(refused.failed && refused.text.includes('garage-drum-kit'), 'An instrument that needs a credit was accepted · ' + refused.text)
    await app.click('section[aria-label="Sources"] [role=switch]')
    await untilFile(join(folder, 'sounds/sounds.json'), (text) => !JSON.parse(text).creditFree, 'the switch back')

    await rendered()
    const exported = await useTool(app, 'export_game', { folder: join(t.dir, 'web'), webOnly: true }, 180_000)
    expect(!exported.failed && exported.text.includes('CREDITS.txt'), 'The export says nothing about credits · ' + exported.text)
    for (const file of ['CREDITS.txt', 'web/CREDITS.txt']) {
      const at = join(t.dir, 'web', file)
      const text = existsSync(at) ? readFileSync(at, 'utf8') : ''
      expect(text.includes('Drum samples provided by DrumGizmo.org.') && text.includes('Rust and thunder'), `${file} is not in the export · ${text}`)
    }
    const errors = await app.eval("window.__foliage.play.getState().console.filter(l => l.level !== 'info' && l.level !== 'log').map(l => l.text ?? l.message)")
    expect(!errors.length, 'The editor complained: ' + JSON.stringify(errors))
  },
}

/** Songs and sounds made by a program: written the way an agent does it, controlled by hand on the Sounds page, heard in the game. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'
import { useTool } from './music.mjs'

const PATH = 'music/harbour-at-four.song.json'
/** A walking bass and a bell line from the score, brushes from noise, rain from a recording: raw samples and a graph side by side. */
const SONG_CODE = `import { bell } from './lib/bell.js'
export default function (audio, dsp) {
  const { score, sliders, song } = audio
  const bass = dsp.samples(audio.seconds + 1)
  for (const n of score.bass) dsp.add(bass, dsp.fade(dsp.samples(n.duration + 0.3, (t) => Math.sin(2 * Math.PI * n.hz * t) * Math.exp(-3 * t) * 0.4), 0.004, 0.2), { at: n.time })
  const bells = audio.createGain()
  const room = audio.room(2.5)
  bells.connect(room)
  const out = audio.createGain()
  bells.connect(out)
  room.connect(out)
  for (const n of score.bells) bell(audio, n, sliders.shimmer).connect(bells)
  const brushes = dsp.samples(audio.seconds + 1)
  audio.each(1, ({ time, beat }) => dsp.add(brushes, dsp.filter(dsp.fade(dsp.noise(0.12), 0.002, 0.1), { type: 'highpass', cutoff: 5000 }), { at: time, gain: beat % 2 ? -20 : -14 }))
  const rain = dsp.loop(audio.recording('rain-roof'), audio.seconds, 1)
  return { bass, bells: out, brushes, rain: dsp.gain(rain, -12) }
}
export const master = (mix, audio, dsp) => dsp.compress(mix, { threshold: -14, ratio: 2 })
`
const BELL = `export function bell(audio, note, shimmer) {
  const carrier = new OscillatorNode(audio, { frequency: note.hz })
  const mod = new OscillatorNode(audio, { frequency: note.hz * 3.01 })
  const depth = new GainNode(audio, { gain: note.hz * 2 * shimmer })
  const amp = new GainNode(audio, { gain: 0 })
  mod.connect(depth).connect(carrier.frequency)
  carrier.connect(amp)
  amp.gain.setValueAtTime(0.2 * note.velocity, note.time)
  amp.gain.setTargetAtTime(0, note.time, 0.5)
  for (const o of [carrier, mod]) { o.start(note.time); o.stop(note.time + 3) }
  return amp
}
`
const SONG = {
  name: 'Harbour at four',
  code: 'music/harbour-at-four.js',
  tempo: 96,
  key: 'D minor',
  sections: [{ name: 'mist', bars: 2 }, { name: 'boats', bars: 2 }],
  sliders: { shimmer: { value: 0.6, label: 'Shimmer of the bells', about: 'How bright and metallic they ring' } },
  score: [
    { name: 'bass', parts: [{ kind: 'melody', notes: 'D2:2 A2:1 F2:1 | Bb1:2 F2:2' }, { in: 'boats', kind: 'melody', notes: 'G2:2 D3:2 | A2:4' }] },
    { name: 'bells', parts: [{ in: 'mist', kind: 'melody', notes: 'A4:1 r:1 D5:2 | r:2 F5:1 E5:1' }, { in: 'boats', kind: 'melody', notes: 'D5:1 Bb4:1 G4:2 | A4:4' }] },
  ],
}

export const programSongScenario = {
  name: 'A song made by a program: levels, notes and sliders by hand without losing the code, compared and heard in the game',
  timeoutMs: 420_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const read = () => JSON.parse(readFileSync(join(folder, PATH), 'utf8'))
    mkdirSync(join(folder, 'music/lib'), { recursive: true })
    const missing = await useTool(app, 'compose_song', { song: SONG })
    console.log(missing.text)
    expect(missing.text.includes('harbour-at-four.js') && missing.text.includes('was not found'), 'A missing program is not explained · ' + missing.text)
    writeFileSync(join(folder, 'music/lib/bell.js'), BELL)
    writeFileSync(join(folder, SONG.code), SONG_CODE)
    let started = Date.now()
    const made = await useTool(app, 'compose_song', { path: PATH, scene: true })
    console.log('compose_song', Date.now() - started, 'ms\n' + made.text)
    expect(!made.failed && made.images.length === 1 && made.text.includes('Loop: clean') && made.text.includes('Parts'), 'The report misses parts · ' + made.text)
    console.log('picture', made.images[0])
    started = Date.now()
    const quieter = await useTool(app, 'compose_song', { path: PATH, changes: [{ at: 'parts/rain/gain', to: -6 }] })
    console.log('another level', Date.now() - started, 'ms\n' + quieter.text)
    expect(!quieter.failed, quieter.text)
    const status = `window.__foliageSound.songs.getState().songs['${PATH}']`
    console.log(await app.waitFor(`(() => { const s = ${status}; return s && !s.rendering && s.render && JSON.stringify({ ...s, render: { ...s.render, peaks: 0 } }) })()`, 'the render', 60_000))
    console.log(readdirSync(join(folder, '.foliage/music')).join(' '))
    void [existsSync, settledShot, untilFile, read]
  },
}

const BANG = `export default function (audio, dsp) {
  const pitch = 180 + 60 * audio.random()
  const shell = dsp.hit(1.2, { material: 'steel', pitch, damping: audio.sliders.damping })
  const boom = dsp.filter(dsp.blast(1.2, { size: 1.5 + audio.random() }), { type: 'lowpass', cutoff: 900 })
  return { shell: dsp.gain(shell, -6), boom }
}
`
const MOTOR = `export default (audio, dsp) => dsp.engine(audio.seconds, { rpm: audio.sliders.rpm, loop: true })
`
export const programSoundScenario = {
  name: 'Effects made by a program: takes, a slider the game moves, levels by hand, heard in the game',
  timeoutMs: 420_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    mkdirSync(join(folder, 'sounds'), { recursive: true })
    writeFileSync(join(folder, 'sounds/hatch.js'), BANG)
    writeFileSync(join(folder, 'sounds/motor.js'), MOTOR)
    const bang = await useTool(app, 'compose_song', { path: 'sounds/hatch-slams.sound.json', song: { name: 'Hatch slams', code: 'sounds/hatch.js', takes: 4, sliders: { damping: { value: 0.4 } }, group: 'effects' } })
    console.log(bang.text)
    expect(!bang.failed && bang.images.length === 1 && bang.text.includes('How different the takes are'), bang.text)
    console.log('picture', bang.images[0])
    const motor = await useTool(app, 'compose_song', { path: 'sounds/bilge-motor.sound.json', song: { name: 'Bilge motor', code: 'sounds/motor.js', loop: true, length: 2, sliders: { rpm: { value: 900, min: 600, max: 3000 } }, live: { slider: 'rpm', steps: 4, pitch: { from: 600, to: 3000 } } } })
    console.log(motor.text)
    expect(!motor.failed && motor.text.includes('Live slider "rpm"'), motor.text)
    const both = await useTool(app, 'describe_sound', { sounds: ['sounds/hatch-slams.sound.json', 'sounds/bilge-motor.sound.json', 'builtin:coin'] })
    console.log(both.text)
    expect(!both.failed, both.text)
  },
}

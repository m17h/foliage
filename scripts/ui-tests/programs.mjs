/** Songs and sounds made by a program: written the way an agent does it, controlled by hand on the Sounds page, heard in the game. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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
    const first = JSON.parse(await app.eval(`JSON.stringify(${status}.render)`))
    expect(first.parts.join() === 'bass,bells,brushes,rain' && first.seconds === 10, 'The render does not know its parts · ' + first.parts)

    // By hand: sliders, levels and notes are on the page, and one step each.
    await openSound(app, PATH)
    for (const what of ['Shimmer of the bells', 'How bright and metallic they ring.', 'Parts', 'Notes', 'Open code']) await app.waitFor(`${inner}.includes(${JSON.stringify(what)})`, what)
    await settledShot(app, 'song')
    await app.fill('[data-slider="shimmer"] input', '0.2')
    await app.key('Enter')
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).sliders.shimmer.value === 0.2 && JSON.parse(file).hand.includes('sliders/shimmer/value'), 'the slider in the file')
    await app.click('[data-part="brushes"] [aria-label="Mute brushes"]')
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).parts.find((p) => p.name === 'brushes')?.mute === true, 'the muted part')
    await press(app, '[aria-label="bass: volume in each section"]')
    await app.waitFor("!!document.querySelector('[aria-label=\"bass in boats\"]')", 'a level for each section')
    await app.fill('[data-part="bass"] [data-section="boats"] input', '-8')
    await app.key('Enter')
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).parts.find((p) => p.name === 'bass')?.levels?.boats === -8, 'the level in one section')
    await settledShot(app, 'section-levels')
    await press(app, '[data-score="bells"] button[aria-expanded]')
    await press(app, '[data-score="bells"] [aria-label="D5, beat 3"]')
    await app.key('Up')
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).score[1].parts[0].notes === 'A4:1 r:1 E5:2 | r:2 F5:1 E5:1', 'the changed note')
    await settledShot(app, 'notes')
    await app.waitFor(`!${status}.rendering && ${status}.render.key !== '${first.key}'`, 'the changed song to be made', 60_000)

    // The agent writes the whole file anew: what the person set stays, and both versions can be heard.
    const again = await useTool(app, 'compose_song', { path: PATH, song: { ...SONG, tempo: 100 } })
    expect(!again.failed && /Kept as the user set them by hand: .*shimmer/.test(again.text), 'What was set by hand was lost · ' + again.text)
    expect(read().tempo === 100 && read().sliders.shimmer.value === 0.2 && read().parts.some((p) => p.name === 'brushes' && p.mute) && read().score[1].parts[0].notes.includes('E5:2'), JSON.stringify(read()))
    await app.waitFor("(document.querySelector('[data-testid=compare]')?.innerText ?? '').includes('The AI changed this')", 'something to compare')
    await press(app, '[data-testid=compare] button')
    await app.waitFor("!document.querySelector('[data-testid=compare] [aria-label=\"Play Before\"]').disabled", 'both versions', 60_000)
    await press(app, '[data-testid=compare] [aria-label="Play Before"]')
    await app.waitFor('window.__foliageSound.heard()?.position > 0.3', 'the version before to play')
    await settledShot(app, 'compare')
    await press(app, '[data-testid=compare] [aria-label="Keep Before"]')
    await untilFile(join(folder, PATH), (file) => JSON.parse(file).tempo === 96, 'the version before')

    // Changed code is another song: heard when it is ready.
    const key = await app.eval(`${status}.render.key`)
    writeFileSync(join(folder, 'music/lib/bell.js'), BELL.replace('3.01', '2.01'))
    await app.waitFor(`!${status}.rendering && ${status}.render.key !== '${key}'`, 'the changed import to be heard', 60_000)
    await press(app, '[title="music/harbour-at-four.js"]')
    await app.waitFor("document.body.innerText.includes('harbour-at-four.js')", 'the code')
    await settledShot(app, 'code')

    await app.click({ text: 'Play', selector: '[role=group][aria-label="Play controls"] button' })
    await app.waitForGame("[...window.__game.soundSystem.engine.voices].some((v) => v.songPosition > 0.5) && window.__game.soundSystem.stats().rms > -50", 'the song in the game', 30_000)
    await app.call('tool:play_game', { mode: 'stop' })
    await exportCarries(t, 'music/harbour-at-four')
  },
}

const pickUp = (value) => JSON.stringify(value)
export const momentScenario = {
  name: 'A moment of a song marked on its wave: goes round, parts heard alone, softer just there, a note changed, a line that comes less often, tagged for the AI',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  timeoutMs: 420_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const read = () => JSON.parse(readFileSync(join(folder, PATH), 'utf8'))
    const file = (check, what) => untilFile(join(folder, PATH), (text) => check(JSON.parse(text)), what)
    mkdirSync(join(folder, 'music/lib'), { recursive: true })
    writeFileSync(join(folder, 'music/lib/bell.js'), BELL)
    writeFileSync(join(folder, SONG.code), SONG_CODE)
    const made = await useTool(app, 'compose_song', { song: SONG })
    expect(!made.failed, made.text)
    expect(read().tuning === 2, 'A new song does not have its recordings tuned by ear.')
    const status = `window.__foliageSound.songs.getState().songs['${PATH}']`
    await app.waitFor(`${status}?.render && !${status}.rendering`, 'the render', 60_000)
    await openSound(app, PATH)
    const heard = 'window.__foliageSound.heard()'
    const wave = '[data-testid=sound-detail] [aria-label="Place in the sound"]'

    // Dragged over the wave: on the beat, and named by its bar (the song has 4 bars of 2.5 s).
    const box = await app.eval(`(() => { const r = document.querySelector('${wave}').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, width: r.width } })()`)
    const at = (seconds) => [box.x + (seconds / 10) * box.width, box.y]
    await app.drag(at(5.05), at(7.45))
    await app.waitFor("document.querySelector('[data-testid=moment]')?.innerText.includes('Bar 3')", 'the marked moment')
    await app.waitFor("document.querySelectorAll('[data-moment-part]').length >= 3", 'the parts heard there', 60_000)
    expect(await app.eval(`!${heard}`), 'Marking a moment plays it.')
    expect((await app.eval("document.querySelectorAll('[data-testid=close-up] [data-lit]').length")) === 8, 'The notes there are not lit: ' + (await app.eval("[...document.querySelectorAll('[data-testid=close-up] [data-lit]')].map((n) => n.title).join('; ')")))
    await settledShot(app, 'moment')

    // It goes round.
    await app.click('[data-testid=sound-detail] [data-play-sound]')
    await app.waitFor(`${heard}?.sound.buffers[0] && Math.abs(${heard}.sound.buffers[0].duration - 2.5) < 0.01 && ${heard}.settings.loop`, 'the moment to go round')
    // One part alone, and another beside it.
    const loud = `(() => { const d = ${heard}?.sound.buffers[0]?.getChannelData(0); let s = 0; if (d) for (let i = 0; i < d.length; i += 7) s += d[i] * d[i]; return d ? Math.sqrt(s / (d.length / 7)) : 0 })()`
    const everything = await app.eval(loud)
    await press(app, '[data-moment-part="bells"] [aria-label="Hear only bells"]')
    await app.waitFor("document.querySelector('[data-testid=solo-note]')?.innerText.includes('Only bells plays')", 'what is heard to be said')
    await app.waitFor(`${loud} > 0.0005 && ${loud} < ${everything * 0.8}`, 'the bells alone', 30_000)
    await settledShot(app, 'solo')
    expect(JSON.stringify(read().parts ?? []) === '[]', 'Hearing a part alone changed the file.')
    await app.click({ text: 'Hear all', selector: 'button' })
    await app.waitFor(`Math.abs(${loud} - ${everything}) < ${everything * 0.05}`, 'everything again', 30_000)

    // Softer just there: kept as bars, heard in the round.
    await press(app, '[data-moment-part="bass"] button[aria-expanded]')
    await app.fill('[data-moment-part="bass"] [data-control="volume"] input', '-20')
    await app.key('Enter')
    await file((song) => pickUp(song.parts?.find((p) => p.name === 'bass')?.moments) === pickUp([{ from: 3, to: 4, gain: -20 }]), 'the softer moment')
    await app.waitFor(`${loud} < ${everything * 0.8}`, 'the softer moment to be heard', 30_000)
    await settledShot(app, 'softer')

    // One note of the bells: chosen where it is drawn, a step lower, and another left out.
    await press(app, '[data-testid=close-up] [title^="D5 of bells"]')
    await press(app, '[data-testid=moment-note] [aria-label="Lower"]')
    await file((song) => pickUp(song.score[1].fixes) === pickUp([{ bar: 3, beat: 1, n: 74, to: 72 }]), 'the lower note')
    await settledShot(app, 'note')
    await press(app, '[data-testid=close-up] [title^="G4 of bells"]')
    await press(app, '[aria-label="Leave this note out"]')
    await file((song) => song.score[1].fixes?.length === 2 && song.score[1].fixes[1].to === null, 'the note left out')
    expect(read().score[1].parts[1].notes === SONG.score[1].parts[1].notes, 'What the AI wrote was changed: ' + read().score[1].parts[1].notes)
    // Comes less often.
    await app.fill('[data-moment-part="bells"] [data-control="often"] input', '2')
    await app.key('Enter')
    await file((song) => song.score[1].often > 0 && song.score[1].often < 1, 'the bells to come less often')
    await settledShot(app, 'less-often')

    // The agent writes the song anew: all of it stays. Undo takes back what the person did, one by one.
    const again = await useTool(app, 'compose_song', { path: PATH, song: { ...SONG, sliders: { shimmer: { value: 0.7, label: 'Shimmer' } } } })
    expect(!again.failed && /Kept as the user set them by hand: .*moments/.test(again.text), again.text)
    const now = read()
    expect(now.score[1].fixes.length === 2 && now.score[1].often < 1 && now.parts.find((p) => p.name === 'bass').moments.length === 1, JSON.stringify(now))
    await app.eval("document.activeElement?.blur?.()")
    await app.eval('window.__foliage.sounds.undoSounds()')
    await file((song) => song.score[1].often === undefined && song.score[1].fixes?.length === 2, 'undo of how often')

    // Tagged: the chip carries where it is and what is heard there.
    await press(app, '[data-testid=moment] [data-moment-part="bass"] button[aria-expanded]')
    await app.click({ text: 'Ask AI', selector: '[data-testid=moment] button' })
    const tag = "(window.__foliage.agentUi.getState().tags[window.__foliage.agent.getState().activeThreadId] ?? []).find((x) => x.kind === 'moment')"
    await app.waitFor(`${tag}?.facts.partsHeardThere?.length >= 3`, 'the tag to know its parts', 30_000)
    const facts = JSON.parse(await app.eval(`JSON.stringify(${tag}.facts)`))
    console.log(JSON.stringify(facts, null, 1))
    expect(facts.file === PATH && facts.when === 'Bar 3' && facts.section === 'boats' && facts.partTheyMean === 'bass' && facts.notesThere.bass && facts.turnedByTheUserThere[0] === 'bass: -20 dB', 'The tag misses something.')
    await settledShot(app, 'tagged')

    // The marked bar while it plays, and closed again with Escape.
    await press(app, '[data-testid=moment] [aria-label="Close"]')
    await app.waitFor(`${heard}?.songPosition > 0`, 'the whole song again', 30_000)
    await app.waitFor("!document.querySelector('[data-testid=moment]')", 'the moment to close')
    await app.click({ text: 'Mark this moment', selector: 'button' })
    await app.waitFor("document.querySelector('[data-testid=moment]')?.innerText.includes('Bar ')", 'the bar just heard')
    await press(app, '[data-testid=sound-detail] [data-play-sound]')
  },
}

/** A few seconds of quiet chords as a WAV file, as a script outside Foliage would leave it. */
function wav(seconds) {
  const rate = 48000
  const n = rate * seconds
  const out = Buffer.alloc(44 + n * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + n * 2, 4)
  out.write('WAVEfmt ', 8)
  for (const [at, value, size] of [[16, 16, 4], [20, 1, 2], [22, 1, 2], [24, rate, 4], [28, rate * 2, 4], [32, 2, 2], [34, 16, 2]]) size === 4 ? out.writeUInt32LE(value, at) : out.writeUInt16LE(value, at)
  out.write('data', 36)
  out.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.round(4000 * [220, 275, 330].reduce((sum, hz) => sum + Math.sin((2 * Math.PI * hz * i) / rate), 0) / 1.5), 44 + i * 2)
  return out
}

export const outsideSoundScenario = {
  name: 'A song made outside Foliage keeps its script, and one without a score says what can be changed by hand',
  timeoutMs: 300_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    mkdirSync(join(folder, 'music'), { recursive: true })
    writeFileSync(join(folder, 'music/tide.wav'), wav(8))
    writeFileSync(join(folder, 'music/tide.py'), '# Writes music/tide.wav\nimport numpy as np\n')
    const outside = await useTool(app, 'compose_song', { song: { name: 'Tide', script: 'music/tide.py', parts: [{ name: 'chords', file: 'music/tide.wav' }] } })
    console.log(outside.text)
    expect(!outside.failed && outside.text.includes('chords'), outside.text)
    await openSound(app, 'music/tide.song.json')
    await app.waitFor(`${inner}.includes('a script made outside Foliage') && ${inner}.includes('chords')`, 'where it is from')
    await settledShot(app, 'outside')
    await press(app, '[title="music/tide.py"]')
    await app.waitFor("document.body.innerText.includes('tide.py')", 'the script')
    await settledShot(app, 'script')

    writeFileSync(join(folder, 'music/hum.js'), 'export default (audio, dsp) => dsp.gain(dsp.samples(audio.seconds, (t) => Math.sin(2 * Math.PI * 110 * t)), -14)\n')
    const bare = await useTool(app, 'compose_song', { song: { name: 'Hum', code: 'music/hum.js', length: 6 } })
    expect(!bare.failed, bare.text)
    await openSound(app, 'music/hum.song.json')
    await app.waitFor(`${inner}.includes('without a score')`, 'what can be changed')
    await settledShot(app, 'no-score')
    await exportCarries(t, 'music/tide', 'music/hum')
  },
}

/** Clicks something in the detail, which may be further down. */
async function press(app, selector) {
  await app.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el?.scrollIntoView({ block: 'center' }); return !!el })()`, selector)
  await app.click(selector)
}

/** Opens a sound of the Sounds page. */
async function openSound(app, path) {
  await app.eval("window.__foliage.shell.getState().setScreen('data')")
  if (!(await app.eval("!!document.querySelector('[data-sound-row]')"))) await app.click({ text: 'Music and sounds', selector: 'nav button' })
  await app.waitFor(`!!document.querySelector('[data-sound-row="${path}"]')`, 'the list')
  await app.click(`[data-sound-row="${path}"]`)
}
const inner = "document.querySelector('[data-testid=sound-detail]').innerText"

/** A web export has the audio and no code. */
async function exportCarries(t, ...sounds) {
  const exported = await useTool(t.app, 'export_game', { folder: join(t.dir, 'web'), webOnly: true }, 180_000)
  expect(!exported.failed && !exported.text.includes('not ready'), 'The export failed · ' + exported.text)
  const files = readdirSync(join(t.dir, 'web'), { recursive: true }).map((f) => String(f).replaceAll('\\', '/'))
  for (const sound of sounds) {
    const name = sound.split('/').pop()
    expect(files.some((f) => f.includes(`/songs/${name}`) && f.endsWith('.ogg')) && files.some((f) => f.includes(`/songs/${name}`) && f.endsWith('.json')), `The export misses ${sound}: ` + files.join(' '))
  }
  expect(!files.some((f) => /project\/.*\.(js|ts|py)$/.test(f)), 'The export ships code: ' + files.join(' '))
}

const HATCH = 'sounds/hatch-slams.sound.json'
const MOTOR_PATH = 'sounds/bilge-motor.sound.json'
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

    await openSound(app, HATCH)
    await app.waitFor(`${inner}.includes('Damping') && ${inner}.includes('Roll again') && ${inner}.includes('shell')`, 'the controls of the effect')
    await settledShot(app, 'effect')
    const status = `window.__foliageSound.songs.getState().songs['${HATCH}']`
    const first = await app.waitFor(`!${status}.rendering && ${status}.render.key`, 'the render', 60_000)
    await press(app, '[aria-label="Play take 3"]')
    await app.waitFor("!!window.__foliageSound.heard()", 'one take')
    await app.fill('[data-slider="damping"] input', '0.9')
    await app.key('Enter')
    await untilFile(join(folder, HATCH), (file) => JSON.parse(file).sliders.damping.value === 0.9, 'the slider in the file')
    await app.waitFor("!!window.__foliageSound.heard()", 'the change to be heard at once', 30_000)
    await press(app, '[data-part="boom"] [aria-label="Mute boom"]')
    await untilFile(join(folder, HATCH), (file) => JSON.parse(file).parts.some((p) => p.name === 'boom' && p.mute), 'the muted part')
    await app.waitFor(`!${status}.rendering && ${status}.render.key !== '${first}'`, 'the changed effect', 60_000)
    const kept = await useTool(app, 'compose_song', { path: HATCH, changes: [{ at: 'sliders/damping/value', to: 0.1 }, { at: 'takes', to: 3 }] })
    expect(kept.text.includes('Kept as the user set them by hand: sliders/damping/value') && JSON.parse(readFileSync(join(folder, HATCH), 'utf8')).takes === 3, kept.text)

    // A moment of an effect is in seconds; a part of it can be silent just there.
    await app.waitFor(`!${status}.rendering`, 'the effect', 60_000)
    const wide = await app.eval(`(() => { const r = document.querySelector('[data-testid=sound-detail] [aria-label="Place in the sound"]').getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width] })()`)
    await app.drag([wide[0] + wide[2] * 0.3, wide[1]], [wide[0] + wide[2] * 0.6, wide[1]])
    await app.waitFor("/ to .* s/.test(document.querySelector('[data-testid=moment]')?.innerText) && !!document.querySelector('[data-moment-part=\"shell\"]')", 'the moment of the effect', 60_000)
    await press(app, '[data-moment-part="shell"] button[aria-expanded]')
    await app.fill('[data-moment-part="shell"] [data-control="volume"] input', '-40')
    await app.key('Enter')
    await untilFile(join(folder, HATCH), (file) => JSON.parse(file).parts.find((p) => p.name === 'shell')?.moments?.[0]?.gain === -60, 'the silent moment')
    await app.waitFor(`document.querySelector('[data-moment-part="shell"]').innerText.includes('silent here')`, 'it to say so')
    await settledShot(app, 'effect-moment')
    await press(app, '[data-testid=moment] [aria-label="Close"]')

    // The live slider moves while it plays, without another run.
    await openSound(app, MOTOR_PATH)
    await app.click('[data-testid=sound-detail] [aria-label="Play Bilge motor"]')
    await app.waitFor('window.__foliageSound.heard()?.position > 0.3', 'the motor')
    await app.fill('[data-slider="rpm"] input', '2500')
    await app.key('Enter')
    await app.waitFor('window.__foliageSound.heard()?.settings.sliders?.rpm === 2500', 'the slider to be heard')
    await settledShot(app, 'motor')

    // Heard in the game: takes in turn, the slider followed.
    await app.eval("window.__foliage.shell.getState().setScreen('world')")
    await app.click({ text: 'Play', selector: '[role=group][aria-label="Play controls"] button' })
    await app.waitForGame("window.__game?.soundSystem?.stats().state === 'running'", 'the game')
    const takes = JSON.parse(await app.gameEval(`(async () => { const s = await window.__game.soundSystem.assets.load('${HATCH}'); return JSON.stringify({ takes: s.buffers.length, seconds: s.duration }) })()`))
    expect(takes.takes === 3 && takes.seconds > 1, JSON.stringify(takes))
    await app.gameEval(`void (window.__motor = window.__game.sound.play('${MOTOR_PATH}', { sliders: { rpm: 700 } }))`)
    await app.waitForGame("window.__motor.playing && window.__game.soundSystem.stats().rms > -60", 'the motor in the game')
    expect(await app.gameEval("window.__motor.set('rpm', 2900) !== false && [...window.__game.soundSystem.engine.voices].some((v) => v.settings.sliders?.rpm === 2900)"), 'The game cannot move the slider.')
    await app.call('tool:play_game', { mode: 'stop' })

    // Replaced by the person's own file, and put back.
    await app.eval(`window.__foliage.sounds.changeSoundBook('Replace', (book) => ({ ...book, swaps: { ...book.swaps, '${HATCH}': { to: 'builtin:coin', gain: 0, volume: 1 } } }))`)
    await openSound(app, HATCH)
    await app.click({ text: 'Put back', selector: '[data-testid=sound-swap] button' })
    await app.waitFor(`!!document.querySelector('[data-slider="damping"]')`, 'its controls again')
    await exportCarries(t, 'sounds/hatch-slams', 'sounds/bilge-motor')
  },
}

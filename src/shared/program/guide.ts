/**
 * What an agent reads about sound made by a program: `engine_reference("sound-as-code")`, the first
 * and often the only topic for music and effects, and `sound-helpers` and `sound-recordings`, read
 * when wanted. The examples are run by src/main/music/program-guide.test.ts, which also keeps the
 * first topic short and the lists complete.
 */
import { recordedZones, recordingNames } from '../music/recorded'
import { LIMITS_TEXT, PROGRAM_LIMITS } from './format'
import { HIT_MATERIALS, HIT_SHAPES, VOWEL_NAMES } from './models'
import { PLACE_NAMES } from './processors'
import { recordingTable } from './recordings'

export const EXAMPLE_SONG = {
  path: 'music/last-ferry.song.json',
  song: {
    name: 'Last ferry', code: 'music/last-ferry.js', tempo: 76, key: 'D dorian',
    sections: [{ name: 'quay', bars: 4 }, { name: 'crossing', bars: 4 }],
    score: [
      { name: 'reed', parts: [
        { in: 'quay', kind: 'melody', notes: 'r:1 A4:0.5:0.5 C5:0.5:0.6 E5:1.5:0.9 D5:0.5:0.6 | B4:2.5:0.7 r:1.5 | r:1 A4:0.5:0.5 C5:0.5:0.6 G5:1.5:1 E5:0.5:0.7 | F5:1:0.8 D5:2:0.6 r:1' },
        { in: 'crossing', kind: 'melody', notes: 'A4+F5:3:0.8 E5:1:0.6 | G4+D5:3:0.7 r:1 | A4+C5:1.5:0.8 B4:0.5:0.6 G4:2:0.6 | r:4' }] },
      { name: 'bass', parts: [{ kind: 'melody', notes: 'D2:3 A2:1:0.6 | G2:3 D2:1:0.6 | A2:3 E2:1:0.6 | D2:2 C2:2:0.7 | Bb1:4 | C2:4 | F2:2 G2:2 | A2:3 A1:1:0.6' }] }],
    sliders: { air: { value: 0.35, label: 'Air in the reed', about: 'More breath, less tone' } },
    parts: [{ name: 'water', gain: -3 }],
  },
  code: `export default function (audio, dsp) {
  const { score, sliders, song, seconds } = audio
  const [reed, bass, hull] = [1, 2, 3].map(() => dsp.samples(seconds + 2))
  // Samples of your own: two reeds a little apart that beat, and the air of the bellows.
  for (const n of score.reed) {
    const air = dsp.filter(dsp.noise(n.duration + 0.2, 'pink'), { type: 'bandpass', cutoff: n.hz * 2, q: 2 })
    const tone = dsp.samples(n.duration + 0.2, (t, i) => {
      const swell = 1 - Math.exp(-t * (6 + 20 * n.velocity)) // soft notes speak late
      const wave = (hz) => Math.tanh(3 * swell * Math.sin(2 * Math.PI * hz * t))
      return swell * ((wave(n.hz) + wave(n.hz * 1.004)) * (1 - sliders.air) + air[i] * 4 * sliders.air)
    })
    dsp.add(reed, dsp.fade(tone, 0.02, 0.18), { at: n.time, gain: -20 + 6 * n.velocity })
  }
  // A graph: the reed in a room.
  const near = audio.play(dsp.filter(reed, { cutoff: 3200 }))
  const player = audio.createGain()
  near.connect(player)
  near.connect(audio.room(2.4)).connect(player)
  for (const n of score.bass) {
    const pluck = dsp.samples(n.duration + 0.4, (t) => Math.sin(2 * Math.PI * n.hz * t + 2 * Math.exp(-9 * t) * Math.sin(4 * Math.PI * n.hz * t)) * Math.exp(-1.6 * t))
    dsp.add(bass, dsp.fade(pluck, 0.004, 0.3), { at: n.time, gain: -13 + 4 * n.velocity })
    // The hull answers late, never twice the same.
    const knock = dsp.hit(0.8, { material: 'wood', shape: 'box', pitch: 90 + 40 * audio.random(), hardness: 0.2 })
    dsp.add(hull, knock, { at: n.time + song.beat * 1.5 + 0.03 * audio.random(), gain: -3 })
  }
  // Water that swells every two bars, so it ends where it began.
  const water = dsp.filter(dsp.loop(dsp.noise(12, 'pink'), seconds, 2), { cutoff: 900 })
    .map((v, i) => v * (0.55 - 0.45 * Math.cos(Math.PI * i / audio.sampleRate / song.bar)))
  return { reed: player, bass, hull, water: dsp.gain(water, -6) }
}
// If you want: the whole, after the person's levels.
export const master = (mix, audio, dsp) => dsp.compress(mix, { threshold: -20, ratio: 2 })
`,
}

export const EXAMPLE_SOUND = {
  path: 'sounds/crate-lands.sound.json',
  song: { name: 'Crate lands on the deck', code: 'sounds/crate-lands.js', takes: 5, radius: 30, volume: 0.7, sliders: { weight: { value: 0.6, label: 'Weight' } } },
  code: `export default function ({ sliders, random, recording }, dsp) {
  const heavy = sliders.weight * (0.85 + 0.3 * random())
  const thud = dsp.hit(0.7, { material: 'wood', shape: 'box', size: 0.4 + heavy, hardness: 0.35, pitch: 150 - 80 * heavy })
  const crack = dsp.cut(recording('wood-break', { pitch: -3 * random() }), 0, 0.25) // another take each time
  const rattle = dsp.samples(0.9)
  for (let at = 0.05, level = -10; level > -34; at += 0.03 + 0.07 * random(), level -= 3 + 4 * random())
    dsp.add(rattle, dsp.hit(0.12, { material: 'plywood', size: 0.15, hardness: 0.6 }), { at, gain: level })
  return { thud, crack: dsp.fade(dsp.gain(crack, -14), 0.001, 0.1), rattle }
}
`,
}

/** JSON on one line, with room to read. */
const line = (value: unknown): string =>
  Array.isArray(value) ? `[${value.map(line).join(', ')}]` : value && typeof value === 'object' ? `{ ${Object.entries(value).map(([k, v]) => `"${k}": ${line(v)}`).join(', ')} }` : JSON.stringify(value)
const shown = ({ path, song }: { path: string; song: { name: string; score?: { name: string; parts: object[] }[] } }): string => {
  const { score, ...rest } = song
  const lines = score?.map((l) => `    { "name": "${l.name}", "parts": [\n${l.parts.map((p) => `      ${line(p)}`).join(',\n')}] }`).join(',\n')
  return `{ "path": "${path}", "song": {\n  ${line(rest).slice(2, -2)}${lines ? `,\n  "score": [\n${lines}]` : ''} } }`
}

export const soundAsCodeReference = (): string => `## Sound as code: music, ambience, effects

Write the sound yourself, as a program: every sample and every note is yours. Foliage runs it once, keeps the audio, and puts
the person's controls around it: sliders, the level of each part, notes, takes, compare. Games ship audio, never code. Make
songs, ambience and effects this way. Instrument lists (\`music\`), recipes and built-in sounds (\`sound\`) are a shortcut for a
quick test, or when the user asks for them.

### Way of working

1. **Make it for this game.** One sentence first: what is the player doing, what should they feel, and what is in it that no
   other game's would have? Then choose sounds and notes that say it.
2. Write the program with your file tools, then its file with \`compose_song\` (songs and sounds). The answer says where the
   loop goes round and whether it is clean, how loud each part is where, how different the takes are, and faults, with a
   picture. It is measured on the finished audio: don't check that again.
   A set of sounds side by side, to balance them: \`describe_sound { sounds: [...] }\`.
3. **Clean numbers are not quality.** They find accidents. With none left the work begins: hold it against your sentence and
   name its weakest thing. A tune nobody would hum, a held note in which nothing happens, bars that only repeat, a hit without
   weight. Rework that, in notes and sound rather than levels, at least once more, and go on while you can name one. If it is
   not better, \`keep: "before"\` takes the last changes back.
   **A strange sound is a spice.** Be bold with it, and decide where it comes, how often, what it answers and how it has changed when it
   comes back. "How often" and "how strange" are good sliders for a song's own oddity.
   **Tune what is struck.** Metal, bells and FM ring at pitches of their own: \`dsp.hit(1, { pitch: n.hz, tuned: 1 })\` makes an instrument of
   one, whole ratios do it for FM. Out of tune is a colour too, where you mean it. What the answer notices (a part beside its notes, a
   sound that keeps coming back) is for your judgement, not a list to clear.
4. When taste decides, offer \`versions\`: the user hears them side by side and picks one.
5. Put it into the game. Say that nobody has listened yet, and what to listen for.

### A song and an effect (the form, not sounds to copy)

\`\`\`json
${shown(EXAMPLE_SONG)}
\`\`\`
\`\`\`js
// ${EXAMPLE_SONG.song.code}
${EXAMPLE_SONG.code}\`\`\`
\`\`\`json
${shown(EXAMPLE_SOUND)}
\`\`\`
\`\`\`js
// ${EXAMPLE_SOUND.song.code}
${EXAMPLE_SOUND.code}\`\`\`

### The program

\`export default function (audio, dsp)\`, async if you like; it may import project files and npm packages
installed in the project (\`npm install tonal\`; plain JavaScript, no Node modules; credited by themselves). Return a Float32Array, [left, right], an
AudioBuffer, a node, or an object of those by part name (so the person can set each level). Your levels stay: only a whole
over full scale is turned down, and the answer says so.
- \`audio\`: a Web Audio context (every usual node; \`OfflineAudioContext\` too), 48 kHz, and \`seconds\` and \`length\` (samples) of one round,
  \`sliders\`, \`take\`, \`random()\` (the same every run, another per take), \`score.<name>\`: notes { time, duration, hz, midi, velocity, how,
  bar, beat, section, piece }, \`song\` { beat, bar (both in seconds), sections [{ name, start, end }] }, \`at(bar, beat)\` seconds, \`each(beats, fn)\`,
  \`hz("E2")\`, \`play(samples, { at })\` a node, \`room(seconds)\`, \`recording(name)\` samples, \`sample(name, { note })\` a node.
- \`dsp\`, on samples: samples, noise, hit, blast, engine, voice; filter, saturate, transient, compress, crush, ring, flange, echo,
  space, pitch, reverse, cut, fade, envelope, gain, peak, speaks, normalize, pan, add, mix, loop. Options: \`sound-helpers\`. Your own DSP is as welcome.
- Real recordings (metal, wood, steps, weather, creatures, instruments): \`sound-recordings\`.

**Loops** (songs; sounds with \`"loop": true\`): one round is \`audio.length\`. Let sounds ring on past it: what is longer is laid over the
start, after an \`intro\` too. Never cut or fade the end.
**Limits:** ${LIMITS_TEXT}. Long pieces and many parts are fine. No network, no files.

### The file

Songs: tempo, key, timeSignature, sections [{ name, bars }], or just \`length\` (seconds); order, loop (true), intro (seconds played once) or
loopFrom (a section), volume, layers [{ name, on }] the game raises, score: write tune, bass and drums there, for only then can the
person change notes. Its parts: melody (pitch:beats:velocity, r rests), \`{ "kind": "steps", "repeat": "fill", "rows": { "kick": "x...x...", "snare": "....X..o" } }\`
(16 to a bar; the note's piece is "kick"), \`{ "kind": "chords", "progression": "Dm7 G9:2 C" }\`; more in \`music\`.
Sounds: takes (to ${PROGRAM_LIMITS.takes}; never one twice in a row), loop, length, volume, radius (meters it carries), group. A slider the game moves while it
sounds (an engine's speed): \`live\`, in \`sound-helpers\`.
Both: sliders { name: { value, min 0, max 1, label, about } }, the three to five things a person would want to turn, good at every value; parts
[{ name, gain dB, levels { section: dB }, moments [{ from, to, gain }] in bars, mute, layer }]; seed. Lines of the score may have often (0..1: the
share of the times it comes that is heard) and fixes [{ bar, beat, n, to }] (one note there changed; null: left out). What the person set by hand stays when you write the file again.
Small changes: \`changes: [{ "at": "sliders/air/value", "to": 0.6 }, { "at": "parts/water/gain", "to": -8 }]\`.
Made with Python or another tool? \`parts: [{ "name": "drums", "file": "music/drums.wav" }]\`, and \`script\` names the file that made it.

In the game: \`"scene": true\` or \`game.music.play("music/last-ferry.song.json")\`; \`game.sound.play("sounds/crate-lands.sound.json", { at: entity.position })\`
or a sound component (\`sound\`). Composing and mixing, by genre: \`music-craft\`.
`

const instruments = (): string => recordingNames().map((name) => {
  const pieces = [...new Set(recordedZones(name)!.flatMap((z) => z.piece ?? []))]
  return pieces.length ? `${name}/{${pieces.join(', ')}}` : name
}).join(', ')

export const soundRecordingsReference = (): string => `## Recordings for sounds and songs made by a program

\`audio.recording(name, { take, pitch })\` gives samples to cut, bend and layer (pitch in semitones, faster or slower with it);
\`audio.sample(name)\` gives a node to connect and start. Without \`take\` every take of your sound gets another one. Write the
name whole and in quotes. Most real sounds are several of these at once with something of your own: a crack, a body, a tail. A single
one as it is sounds like a library. Licences and credits are kept with the project and go into exports.

${recordingTable()}
(bed: steady; make it as long as you need with \`dsp.loop(audio.recording("fire"), audio.seconds, 1)\`)

**Instruments**, note by note: \`audio.sample("cello", { note: n.midi, velocity: n.velocity })\`, tuned, at an even loudness; stop it yourself.
Bows and horns speak 50 to 200 ms late. For notes that must be on the beat, start inside: \`source.start(n.time, dsp.speaks(source))\`, faded in over 5 ms.
Options and \`audio.amp\` for guitars: \`music-code\`. ${instruments()}.

**Sound files of the project**: \`audio.recording("sounds/clank.wav")\`, \`audio.sample("sounds/clank.wav", { note, root: "C3" })\`.
`

const list = (names: readonly string[]): string => names.join(', ')

export const soundHelpersReference = (): string => `## Helpers for sounds made by a program

Everything in \`dsp\` takes sound (Float32Array, [left, right] or AudioBuffer) and gives new sound; only \`add\` writes into its target.
Times are seconds, levels dB, pitches Hz unless it says semitones. Every option may be left out.

### Making sound

- \`samples(seconds, (t, i) => value)\`, silence without the function; \`noise(seconds, "white" | "pink" | "brown" | "blue")\`.
- \`hit(seconds, { material, shape, size, thickness, pitch, hardness, grit, damping, bounces, bounceTime, tuned })\`: a struck object. material ${list(HIT_MATERIALS)};
  shape ${list(HIT_SHAPES)}; size its longest side in meters; pitch tunes its lowest resonance, tuned 0..1 pulls
  the others to whole multiples of it, so it plays a note; hardness 0 a fist, 0.5 wood, 1 steel; damping 1 as the
  material, 4 held in a hand, 0.5 hanging free. Peaks at -1 dB.
- \`blast(seconds, { size, tail, bright, roar })\`: size 0.02 a pistol, 1 a grenade, 20 a car, 200 a building. Peaks at -1 dB.
- \`engine(seconds, { rpm, cylinders, uneven, load, pipe, muffler, mechanical, rough, loop })\`: loop fits whole turns into the length.
- \`voice(seconds, { pitch, to, contour, size, vowel, toVowel, rough, growl, breath })\`: a throat. size 0.4 a small animal, 1 a person, 2 a bear, 4 a dragon;
  contour [[0..1 of its length, semitones], ...]; vowels ${list(VOWEL_NAMES)}.
- Any number of a model may be [lowest, highest]: picked by chance.

### Changing it

- \`filter(x, { type, cutoff, to, glide, q, gain })\`: lowpass, highpass, bandpass, peak, notch, lowshelf, highshelf, formant (vowel, toVowel).
- \`saturate(x, { kind: "tape" | "tube" | "clip" | "fold", amount, mix })\`, \`crush(x, { bits, rate, mix })\`, \`ring(x, { pitch, to, mix })\`.
- \`transient(x, { attack, sustain })\` dB more or less of each; \`compress(x, { threshold, ratio, attack, release, makeup, mix })\`.
- \`flange(x, { rate, depth, delay, feedback, mix })\`, \`echo(x, { time, feedback, damp, mix })\`, \`space(x, { place, size, damp, mix })\`: ${list(PLACE_NAMES)}.
- \`pitch(x, semitones)\` like a tape; \`reverse(x)\`; \`cut(x, from, to)\`; \`fade(x, in, out)\`; \`envelope(x, [[seconds, 0..1], ...])\`.
- \`gain(x, dB)\`, \`peak(x)\`, \`speaks(x)\` seconds until it is heard, \`normalize(x, dB)\`, \`pan(x, -1..1)\`.
- \`add(target, x, { at, gain, pan })\` lays a sound into another; \`mix([[x, { at, gain, pan }], y])\` a new stereo one as long as needed.
- \`loop(x, seconds, blend)\`: steady sound of any length going round without a seam.

### More of \`audio\`

\`buffer(samples)\` an AudioBuffer; \`play(samples, { at, loop, pitch })\` a started source; \`room({ seconds, darken, delay })\` a convolver;
\`each(beats, ({ time, duration, index, bar, beat, section }) => {})\`; \`process((output, input, time) => {})\` a node with your own code, blocks of 128;
\`amp({ model, drive, tone })\` a guitar amp; \`takes\`, \`loop\`, \`intro\` as in the file. \`console.log\` comes back in the answer.

### A slider the game moves (sounds)

\`\`\`json
{ "name": "Patrol boat motor", "code": "sounds/motor.js", "loop": true, "length": 3,
  "sliders": { "rpm": { "value": 900, "min": 600, "max": 3600 } },
  "live": { "slider": "rpm", "steps": 6, "pitch": { "from": 600, "to": 3600 } } }
\`\`\`
\`\`\`js
export default (audio, dsp) => dsp.engine(audio.seconds, { rpm: audio.sliders.rpm, cylinders: 6, loop: true })
\`\`\`
The program runs at ${2} to ${PROGRAM_LIMITS.steps} steps between min and max and the game glides between them. \`pitch\` says how its pitch goes from min to max (any
unit), so that in between it slides instead of fading. Let nothing else jump between steps: same random numbers, same rhythm.
\`const motor = entity.sound.play("sounds/motor.sound.json", { sliders: { rpm: 800 } }); motor?.set("rpm", 2400)\`. A live slider called
\`distance\` (meters) follows by itself how far away the sound is: near crack, far rumble. \`near\` in the file: full volume within that many meters.
`

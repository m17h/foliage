/** `engine_reference("music-code")`: instruments and whole scores written as code. Its examples are run by code.test.ts. */
export const musicCodeReference = (): string => `## Instruments written as code

The sounds that carry a song are worth building for it, and any sound at all can be. An instrument is a function in a project file
(\`music/<song>.js\`; write it with your file tools) that builds Web Audio nodes. It plays offline in a
sandbox, once per change, and the game gets the audio: heavy graphs cost the player nothing.

\`\`\`json
"instruments": {
  "arena guitars": { "type": "code", "file": "music/arena.js", "play": "guitars",
    "params": { "drive": { "value": 9, "min": 1, "max": 30, "step": 0.5, "label": "Drive" } } },
  "arena kit": { "type": "code", "file": "music/arena.js", "play": "kit", "pieces": ["snare", "riser"] }
}
\`\`\`
Tracks use it like any other instrument: parts, gain, pan, sends, effects, levels, layers. With
\`pieces\` it is a kit for \`steps\` rows. \`params\` become sliders on the Sounds page: give the three to
five values a person would want to turn, with plain labels and a range where every value sounds good.

\`\`\`js
// Two takes of every chord, panned apart, the second one late and a little out of tune, each take
// through ONE amp: that is what makes a guitar wall. What is built here is shared by all notes.
export function guitars(audio, params) {
  const takes = [[-0.85, 0, -4], [0.85, 0.011, 5]].map(([pan, late, cents]) => {
    const amp = new GainNode(audio, { gain: params.drive })
    amp.connect(new BiquadFilterNode(audio, { type: 'highpass', frequency: 110 }))
      .connect(new WaveShaperNode(audio, { curve: Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 3)), oversample: '4x' }))
      .connect(new BiquadFilterNode(audio, { type: 'peaking', frequency: 2400, Q: 0.8, gain: 5 }))
      .connect(new BiquadFilterNode(audio, { type: 'lowpass', frequency: 4600 }))
      .connect(new GainNode(audio, { gain: 0.3 })).connect(new StereoPannerNode(audio, { pan })).connect(audio.out)
    return { amp, late, cents }
  })
  // Called once per note, in time.
  return (note) => {
    const length = note.how === 'mute' ? 0.07 : note.duration
    for (const { amp, late, cents } of takes) {
      const t = note.time + late
      const gain = new GainNode(audio, { gain: 0 })
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.linearRampToValueAtTime(0.3 * note.velocity, t + 0.004)
      gain.gain.setTargetAtTime(0, t + length, 0.02)
      const string = new OscillatorNode(audio, { type: 'sawtooth', frequency: note.hz, detune: cents })
      string.detune.setValueAtTime(cents + 20, t) // the pick bends the string
      string.detune.setTargetAtTime(cents, t, 0.02)
      string.connect(gain).connect(amp)
      string.start(t)
      string.stop(t + length + 0.2)
    }
  }
}

// A snare in a big room whose sound is cut off, and a riser that ends where its note ends.
export function kit(audio) {
  const room = audio.room(1.4, { darken: 0.3 })
  const gate = new GainNode(audio, { gain: 0 })
  room.connect(gate).connect(audio.out)
  return (note) => {
    const t = note.time
    const noise = new AudioBufferSourceNode(audio, { buffer: audio.noise('white', 3), loop: true })
    const filter = new BiquadFilterNode(audio, { type: 'bandpass', frequency: 1800, Q: 0.6 })
    const gain = new GainNode(audio, { gain: 0 })
    noise.connect(filter).connect(gain).connect(audio.out)
    noise.start(t, audio.random() * 2)
    if (note.piece === 'snare') {
      gain.gain.setValueAtTime(0.6 * note.velocity, t)
      gain.gain.setTargetAtTime(0, t, 0.05)
      gain.connect(room)
      gate.gain.setValueAtTime(0.5, t)
      gate.gain.linearRampToValueAtTime(0, t + 0.24)
      noise.stop(t + 0.5)
    } else {
      const end = t + audio.song.bar
      filter.frequency.setValueAtTime(400, t)
      filter.frequency.exponentialRampToValueAtTime(9000, end)
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.25 * note.velocity, end)
      gain.gain.setValueAtTime(0, end)
      noise.stop(end)
    }
  }
}

// A voice, a bow, a lead: notes that touch are one phrase, so the pitch slides over and the vibrato
// comes late and grows.
export function lead(audio) {
  return ({ phrase }) => {
    if (!phrase) return // inside a phrase that is already sung
    const [first] = phrase
    const last = phrase[phrase.length - 1]
    const end = last.time + last.duration
    const osc = new OscillatorNode(audio, { type: 'sawtooth', frequency: first.hz })
    const gain = new GainNode(audio, { gain: 0 })
    const vibrato = new OscillatorNode(audio, { frequency: 5.6 })
    const depth = new GainNode(audio, { gain: 0 })
    vibrato.connect(depth).connect(osc.detune)
    osc.frequency.setValueAtTime(first.hz * 0.96, first.time)
    for (const note of phrase) {
      osc.frequency.exponentialRampToValueAtTime(note.hz, note.time + 0.06)
      osc.frequency.setValueAtTime(note.hz, note.time + Math.max(0.06, note.duration - 0.01))
      gain.gain.linearRampToValueAtTime(0.25 * note.velocity, note.time + 0.05)
      depth.gain.setTargetAtTime(0, note.time, 0.03)
      if (note.duration > 0.4) depth.gain.setTargetAtTime(28, note.time + 0.3, 0.15)
    }
    gain.gain.setTargetAtTime(0, end, 0.06)
    osc.connect(new BiquadFilterNode(audio, { type: 'lowpass', frequency: 3200 })).connect(gain).connect(audio.out)
    for (const o of [osc, vibrato]) { o.start(first.time); o.stop(end + 0.5) }
  }
}

// No notes needed: a whole texture, or a whole score, can play itself.
export function rain(audio) {
  audio.each(0.25, ({ time, duration, section }) => {
    if (audio.random() > (section === 'storm' ? 0.9 : 0.3)) return
    const drop = new OscillatorNode(audio, { frequency: 2000 + audio.random() * 3000 })
    const gain = new GainNode(audio, { gain: 0 })
    const at = time + audio.random() * duration
    gain.gain.setValueAtTime(0.03, at)
    gain.gain.setTargetAtTime(0, at, 0.008)
    drop.connect(gain).connect(new StereoPannerNode(audio, { pan: audio.random() * 2 - 1 })).connect(audio.out)
    drop.start(at)
    drop.stop(at + 0.06)
  })
}
\`\`\`

**note**: time, duration (seconds), hz, midi, velocity 0..1, how ("mute", "ah": the fourth part of a melody
note, \`"E2:0.5:0.9:mute"\`, or a part's \`"how"\`), piece, section, bar, beat (from 1), index, previous,
next (notes; may be null), phrase.
**audio**: a Web Audio context: Oscillator (with PeriodicWave), Gain, BiquadFilter, IIRFilter, WaveShaper,
Delay, DynamicsCompressor, Convolver, StereoPanner, ConstantSource, AudioBufferSource, ChannelSplitter and
ChannelMerger nodes, as constructors or \`audio.create…()\`; \`createBuffer\`, \`createPeriodicWave\`. No Analyser,
Panner or worklets. And: \`audio.out\` (connect here); \`audio.song\` {tempo, beat, bar (seconds), beatsPerBar, bars,
seconds, key, transpose, sections [{name, start, end, bar, bars}]}; \`audio.notes\`; \`audio.hz("E2")\` (follows the song's
key slider; use it for every pitch you write yourself); \`audio.at(bar, beat)\` seconds;
\`audio.noise("white" | "pink" | "brown", seconds, channels)\`; \`audio.room(seconds, {darken, delay})\` a reverb;
\`audio.random()\` (the same every time); \`audio.each(beats, fn)\`;
\`audio.process((output, input, time) => {})\` a node with your own DSP, sample by sample: \`output[channel][i]\`,
blocks of 128.

- Plain JavaScript, one file, no imports. No network, files, timers or DOM.
- Take times from \`note.time\`, never \`audio.currentTime\`. Loops need nothing from you: what rings over the
  end is heard at the start.
- Lengths in beats from \`audio.song.beat\`, so the tempo slider works.
- Build noise, rooms and amps once, outside the note function. Stop every source.
- Shared by all notes of one track. Two tracks with the same instrument each get their own.
- A mistake is reported with its line and bar.
- What you build has no standard loudness, and basses and drums of your own usually come out far too loud: read the
  first table before judging the mix.
`

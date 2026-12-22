/**
 * The engine reference's sound section (`engine_reference("sound")`, and in
 * the project's ENGINE_GUIDE.md): sound recipes, the sound component, scene
 * music and ambience, game code, and how to judge a sound you cannot hear.
 */
import { BUILTIN_SOUNDS } from './library'
import { AMBIENCE_IDS } from './scene'

const byCategory = (() => {
  const groups = new Map<string, string[]>()
  for (const s of BUILTIN_SOUNDS) {
    const list = groups.get(s.category ?? 'other') ?? []
    list.push(s.id + (s.loop ? '*' : ''))
    groups.set(s.category ?? 'other', list)
  }
  return [...groups].map(([c, ids]) => `${c}: ${ids.join(', ')}`).join('\n')
})()

export const SOUND_GUIDE = `## Sound

To **make** music, ambience and effects read \`sound-as-code\` first: you write them as programs. This topic is
about playing them in the game, the built-in sounds, and recipes.

Sound plays in Play and in exported games, never in the editor (the user
previews with play buttons). Scenes with \`environment.sound\` make their own
sounds: ambience, weather (rain, wind, thunder), water lapping at terrain
shores, effects carrying theirs (a campfire crackles, an explosion booms), and
the engine characters' footsteps by surface (terrain paint layer, material,
names: grass, dirt, stone, wood, sand, snow, water, metal) with jumps and
landings. Scenes without it (made before sound) only play sound components
and code. New scenes come with \`"sound": {}\`.

### Scene sound (environment.sound)

Set it live with \`set_environment\` \`sound\` (fields merged; \`{}\` turns it on, null off).

\`\`\`json
"sound": { "automatic": true, "ambience": "auto", "ambienceVolume": 0.6,
           "music": "assets/music/theme.ogg", "musicVolume": 0.6, "volume": 1 }
\`\`\`
- \`ambience\`: auto (from the weather, mood, time of day and terrain; an empty world with only a sky is
  silent), none,
  ${AMBIENCE_IDS.join(', ')}.
- \`music\`: a song you wrote (\`music/<name>.song.json\`), an audio file or a
  .sound.json, looping while the scene runs; the same track keeps playing into
  the next scene that names it; empty: none.
- \`automatic: false\` silences what plays by itself (effects, weather, water,
  footsteps). An effect component's \`"sound"\` is false (silent) or a sound
  carried instead of the effect's own, with \`"soundVolume"\`; an effect file
  carries one with a top-level \`"sound": "builtin:fire"\` (loops while it
  plays, one-shots when it starts). The character behaviors have Step sounds / Step volume parameters.
- Sliders drive volumes: \`{ on: "environment", field: "sound.musicVolume" }\`,
  \`{ on: "object:<id>", field: "sound.volume" }\`.

### The sound component

\`\`\`json
"sound": { "sound": "builtin:waterfall", "volume": 1, "spatial": true, "radius": 40 }
\`\`\`
Fields: sound (builtin:<id>, a .sound.json or an audio file path), volume
0..2, loop (omitted: the sound's own), autoplay (true), spatial (true: comes
from the object, fades with distance, muffled behind walls; false: heard
everywhere), radius (m, omitted: the sound's), pitch (0.1..4), group, fadeIn
(s), muffle (true), on (also plays whenever \`game.events.emit(name)\`). An
object made only for a sound is an empty object with this component. 2D:
sounds pan by screen position and fade outside the view.

### Game code

\`\`\`ts
game.sound.play('coin')                                  // heard everywhere
game.sound.play('explosion', { at: entity.position })    // a place (Vector3 or [x,y,z])
const hum = entity.sound.play('portal', { volume: 0.5 }) // follows the object
hum?.fadeTo(0, 2); hum?.stop(0.5)
entity.sound.play()                                      // the component's sound
const motor = car.sound.play('sounds/motor.sound.json', { sliders: { rpm: 900 } })
motor?.set('rpm', 2400)                                  // a sound's live slider; car.sound.set(...) works too
game.sound.footstep(feet, { volume: 0.8, by: entity })   // picks the surface itself
game.sound.surfaceAt(point)                              // 'grass' | 'stone' | ...
game.music.play('assets/music/boss.ogg', { fade: 2 }); game.music.stop(3)
game.sound.setVolume('music', 0.5)   // master, effects, ambience, music, voices, interface
game.sound.ambience = 'cave'; game.sound.muted = true
\`\`\`
Options: volume, pitch, loop, at, radius, group, fadeIn, delay, muffle, sliders.
Behavior parameters of type \`"sound"\` show a sound picker:
\`hit: { type: 'sound', default: 'builtin:hit', label: 'Hit sound' }\`, then
\`game.sound.play(params.hit, { at: entity })\`. Pickups: play 'coin', 'gem' or
'pickup' when collected; UI: 'ui-click', 'ui-confirm', 'ui-cancel'.

### Names and replaced sounds

The user finds, plays and swaps every sound by name on the Sounds page (Data
screen): give each .sound.json a real \`name\` ("Rusty gate creak", not "sound 1"),
and play them through \`game.sound\`, \`game.music\`, sound components and
parameters where those fit: a file opened with \`new Audio\` can't be swapped.
Your own Web Audio is fine for sound that must be made live (an engine that
follows the speed, an instrument the player plays): give it named parameters. Name sounds in code as whole strings ('sounds/zap.sound.json'), not
glued together, so the page can list where they play. What the user replaced
is in \`sounds/sounds.json\` (\`swaps\`: asked for -> what plays, \`gain\` dB):
code goes on naming the original. Don't undo a swap unasked.

### Built-in sounds (* loops)

For a quick test, or when the user asks for them: every game that uses them sounds alike.

${byCategory}

### Sound recipes (*.sound.json)

A shortcut for simple blips. Put them in \`sounds/\`. A recipe is layers the synthesizer renders;
\`"files": [...]\` instead plays audio files as variations (\`script\`: what made them, kept with them), and \`"code"\` is a program (\`sound-as-code\`).

\`\`\`json
{ "format": "foliage.sound", "version": 1, "name": "Zap", "category": "magic",
  "length": 0.5, "volume": 0.6, "radius": 30,
  "variation": { "pitch": 1, "volume": 1.5, "variants": 4 },
  "layers": [
    { "source": { "type": "tone", "wave": "saw", "pitch": [900, 1200], "to": 180, "glide": 0.25 },
      "filter": { "type": "lowpass", "cutoff": 6000, "to": 800 },
      "envelope": { "attack": 0.002, "decay": 0.3 }, "gain": 0.7 },
    { "source": { "type": "crackle", "rate": 300, "pitch": [3000, 8000] },
      "envelope": { "attack": 0.001, "decay": 0.12 }, "gain": 0.4 }
  ],
  "reverb": { "size": 0.4, "mix": 0.2 } }
\`\`\`
Sources: noise (color white|pink|brown|blue), tone (wave sine|triangle|square|saw,
pitch, to, glide, vibrato {rate, depth}, fm {ratio, index, to}, harmonics [..],
detune cents), modal (material wood|hollow-wood|metal|stone|glass|plastic|bell|earth,
pitch, ring, hardness 0..1, strike s, or modes [[ratio, seconds, gain]]), crackle
(rate, pitch, decay, size, cluster: fire, gravel, rain), bubbles (rate, pitch, rise,
decay: water), birds (rate or calls, pitch, notes, note, shapes down|up|chevron|warble|trill),
grains (rate, length, size, cluster: crunch of snow, sand, gravel), friction
(material, pitch, rate, to, jitter, ring: stick-slip creaks and squeaks). Layer:
start, length, gain,
envelope {attack, hold, decay, sustain, release} or [[t, level], ...], filter
(lowpass|highpass|bandpass|peak|notch|lowshelf|highshelf: cutoff, to, glide, q,
gain dB, wander {rate, depth octaves}; formant: vowel a|e|i|o|u, toVowel, cutoff
sizes the voice: 1000 an adult, 2000 a bird) or a list, drive 0..1, pan (stereo),
tremolo {rate, depth, shape}, wander {rate, depth} (slow swells), repeat {count,
every, gain, pitch}. Sound: length s, loop, stereo, width, reverb {size, mix,
damp}, group, volume, radius, variation {pitch semitones, volume dB, variants},
priority low|normal|high, duck (music dips), maxInstances, cooldown s.
Numbers take a value or [min, max] (picked per variant; per pop/bubble/call in
crackle, bubbles, birds). Every source peaks at 1 before its filters, and a
whole render is leveled (one-shots by their loudest 50 ms at -12 dBFS, loops
by their average at -18 dBFS), so layer gains are relative and \`volume\` sets
how loud it plays. Loops render a seamless cycle: keep them stationary (no
fade in or out), 4..9 s. "Make my own from this…" copies any built-in.

### Judging a sound you cannot hear

\`compose_song\` answers with the measurements when it writes a sound; \`describe_sound\` measures any, and several
side by side with \`sounds\`, to balance them. Read it as:
- Brightness (spectral centroid): < 500 Hz deep or dull (thuds, rumble),
  1-3 kHz present (voices, clicks, most effects), > 5 kHz hissy (too much
  white noise or FM index). Energy by band says where the weight is.
- Loudness over time: the shape. A hit peaks in the first slice and falls
  ~60 dB by the end; a whoosh rises then falls; a loop stays even (a slow
  wave of ±6 dB is natural: wind, shore). Silence (-120) in a one-shot's
  last slices means \`length\` is too long; not falling means it is cut off.
- Pitch with high clarity (> 0.9) is a clean tone: right for chimes and UI,
  wrong for impacts or footsteps (they should be noise-like, clarity < 0.6).
- Clipped samples: lower gains or drive. A loop seam above 2: a click.
- In the spectrogram, layers show as bands; a sweep as a slanting line;
  crackle as dots; reverb as a fading smear. Compare variants' loudness:
  within 3 dB of each other repeats sound natural, not mechanical.
Then say plainly that no one has listened yet, and what the user should
listen for.
`

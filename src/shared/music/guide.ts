/**
 * `engine_reference("music")`: how to write a song for a game, and how to judge it without hearing
 * it. Adapted from the music guide of the owner's Sound Engine (see ./README.md). The instrument
 * list is made from the presets, so it never drifts.
 */
import { instrumentList, kitPieces } from './format'

const recorded = (): string => instrumentList().filter((i) => i.recorded).map((i) => `- ${i.id}: ${i.description}${i.kit ? ` Pieces: ${kitPieces({}, i.id)!.join(', ')}.` : ''}`).join('\n')
const instruments = (): string => {
  const groups = new Map<string, string[]>()
  for (const item of instrumentList()) {
    if (item.kit || item.recorded) continue
    groups.set(item.category, [...(groups.get(item.category) ?? []), item.id])
  }
  return [...groups].map(([category, ids]) => `- ${category}: ${ids.join(', ')}`).join('\n')
}
const kits = (): string => instrumentList().filter((i) => i.kit && !i.recorded).map((i) => `- ${i.id}: ${kitPieces({}, i.id)!.join(', ')}`).join('\n')

let text: string | undefined
/** Built on first use: listing the instruments reads every preset. */
export const musicReference = (): string => (text ??= `## Music (songs you write)

A song is a project file, \`music/<name>.song.json\`: notes, chords and drum patterns the editor
renders to audio in the background. The user plays it, changes tempo, key, volumes and instruments
by hand, and swaps it on the Sounds page (Data screen), so it needs a real name ("Lantern Street
at dusk", not "Theme 1"). Write and change songs with \`compose_song\`: it checks the notes, saves,
measures the result (you can't hear it) and draws it.

\`\`\`json
{ "path": "music/lantern-street.song.json", "scene": true, "song": {
  "name": "Lantern Street at dusk", "description": "Cozy town, evening, unhurried",
  "tempo": 88, "key": "D major", "swing": 0.2,
  "sections": [{ "name": "verse", "bars": 8 }, { "name": "bridge", "bars": 4 }],
  "order": ["verse", "bridge", "verse"],
  "layers": [{ "name": "danger", "on": false }],
  "tracks": [
    { "name": "Piano", "instrument": "felt-piano", "gain": -6, "pan": -0.15, "sends": { "room": -12 },
      "parts": [{ "in": "verse", "kind": "chords", "progression": "Dadd9 Bm7 Gmaj7 A7sus4 Dadd9 F#m7 Gmaj7 A7", "style": "broken", "velocity": 0.8 },
                { "in": "bridge", "kind": "chords", "progression": "Em7 A7 F#m7 Bm7", "style": "pad" }] },
    { "name": "Flute tune", "instrument": "flute", "gain": -5, "sends": { "hall": -12 },
      "parts": [{ "in": "verse", "bar": 1, "kind": "melody", "notes": "F#5:1.5:0.65 A5:0.5:0.75 B5:1:0.9 A5:1:0.7 | F#5:2:0.7 r:2 | ..." }] },
    { "name": "Bass", "instrument": "double-bass", "gain": -4,
      "parts": [{ "in": "verse", "kind": "chords", "progression": "D Bm G A D F#m G A", "style": "bass", "rhythm": "x.....x.x.......", "octave": 2 }] },
    { "name": "War drums", "instrument": "orchestral-percussion-kit", "layer": "danger",
      "parts": [{ "kind": "steps", "rows": { "taiko": "X..o..x.X..o.xx." }, "repeat": "fill" }] }] } }
\`\`\`
Change part of it: \`{ "path": "music/lantern-street.song.json", "changes": [{ "at": "tracks/Piano/gain", "to": -9 }, { "at": "tracks/Flute tune/parts/1/notes", "to": "..." }, { "at": "tracks/+", "to": {...} }, { "at": "layers/danger", "to": null }] }\` (names or numbers from 1; + adds; null removes). With only \`path\` it measures the song again. What the user set by hand (\`hand\`) stays.

Song fields: name, description, tempo, key ("D minor", "F# dorian"), transpose (semitones, all),
timeSignature [4, 4], swing 0..1, loop (true; false: a stinger that rings out), volume 0..1 (in the
game), sections [{name, bars, on}], order, loopFrom (the section it goes round to; what comes before plays once), bars (without sections), layers [{name, on}], tracks,
instruments (your own), buses, master, humanize {timing ms, velocity}, seed.
Track: name, instrument, gain dB, levels {section: dB} (louder or softer there), out (a bus it plays through, for one amp or compressor over several tracks), pan -1..1, mute, layer, transpose, sends {room|hall|echo: dB},
effects, parts. Part: in (section or list; left out: every section), bar (from 1, in the section),
repeat (number or "fill"), velocity (multiplier; [0.6, 1] swells from one to the other over the part), transpose, mute, and its kind:
- melody: \`notes\` "D5:1 F5:0.5 A5:0.5:0.9 r:1" (pitch:beats:velocity:how, r rests; how is a word for instruments written as code, like mute; C4+E4+G4 together, | is only for the eye).
- chords: \`progression\` "Dm7 Bbmaj7 F:2 C/E:2" (a bar each, or :beats; m 7 maj7 m7 dim aug sus2 sus4 add9 9 11 13 m7b5), style block|pad|stab|arp|strum|broken|bass|root, octave, voicing close|open|drop2|spread, rhythm "x..x..x." (stab, strum, bass), arp {pattern, rate "1/16", octaves, gate}.
- steps: \`rows\` {piece or note: "x...X..o"} (x hit, X accent, o ghost, 1-9 level, _ holds, . rest; 16 a bar; stepsPerBeat 3 for triplets).
- notes: \`notes\` [{t beat, n pitch, d beats, v 0..1}].
A part is cut where its section ends.

### Instruments (dry, so give them a send)

Recorded: real players, note by note. Best for anything acoustic. Stay in the range given; velocity
changes the tone, not only the loudness; held notes hold, struck and plucked ones ring out.
${recorded()}

Synthesized: electronic, retro and strange sounds (no recorded nylon guitar or choir yet:
nylon-pluck and vowel-choir-pad stand in for them).
${instruments()}
Kits (steps rows):
${kits()}

Mix both worlds when it suits the game: strings over a synth bass, a kalimba over an 808.

Written as code: any sound at all, with sliders for the person: \`engine_reference("music-code")\`.

Your own from these: \`instruments: { "mine": { "type": "preset", "name": "round-synth-bass", "transpose": 12, "effects": [...] } }\` or a synth
of layers. Effects (tracks, buses, master): filter {mode, freq}, eq {bands}, drive, compressor,
transient, delay {time "1/8d"}, chorus, phaser, reverb {preset, decay}, widener, gain, limiter, duck {key: track,
amount dB} (steps back when that track plays: bass and pads under the kick). Every field:
\`engine_reference("music-fields")\`.

### Writing something good

Work like a producer. The bar is a theme people leave the menu open for.

1. **Name it first**: a genre and two or three qualities ("80s arena rock, heroic, neon"; "quiet piano, one
   cello, forgiving"), then who plays: usually 6 to 12 parts with one job each (floor, rhythm, chords, tune,
   answer, air, moments). If you could swap the instruments of two of your songs, neither has a sound yet.
2. **Build its sound.** One to three instruments made for this song carry its identity; the rest can come from the
   lists. Genres live in how things are played and recorded: two takes of a guitar panned apart into one amp, a
   snare in a room that is cut off, a bass that growls on some notes only, a voice that slides between vowels. Write those
   as code (\`engine_reference("music-code")\`), or as a synth of layers when that is enough: vibrato that comes
   late (\`lfo\` with \`delay\` and \`fadeIn\`), a scoop into the note (points on \`pitch\`), a second take (\`start\` and
   \`pan\` per layer), one amp for all notes (\`effects\` of the instrument).
3. **Arrange it.** 45 to 100 s, 3 to 5 sections, no two with the same instruments. An opening that plays once, then
   \`"loopFrom": "verse"\`. Hold something back for the last section. Announce every new section: a fill in the bar before, a
   riser that stops dead, a beat of silence, a crash and a low boom on the one. Vary a part when it returns.
4. **Mix it in passes**, with the table \`compose_song\` gives (below).

- Harmony: i VI III VII epic; i iv v i dark; I V vi IV bright; ii7 V7 Imaj7 warm; i VII VI VII
  heroic minor; I II lydian wonder; phrygian danger. 7ths and 9ths soften, sus opens. Another section gets other
  chords, and its last bar leads back.
- Tempo: cozy 70-95 BPM, exploring 80-115, combat 125-160, boss 90-110 half time or 150+.
- Melody: a short motif people can hum, repeated with a change (A A' B A'), mostly steps, one leap
  a phrase that then falls back, a single high point, a rest at every phrase end. Chord tones on
  strong beats and long notes. Velocities follow the phrase (0.6 in, 0.9 at the peak, 0.55 at the end).
- Bass locks to the kick and moves (fifths, octaves, steps into the next chord). Drums: ghost notes
  and accents make the groove. Kick/snare/hats: four on the floor
  \`x...x...x...x...\` \`....x.......x...\` \`..x...x...x...x.\`; laid back \`x.....x...x.....\` \`....x..o....x..o\`
  \`x.xox.x.x.xox.x.\`; driving \`x..x..x.x..x..x.\` toms with \`....X.......X...\`.

### Judging it without hearing it

\`compose_song\` answers with a table: every instrument's level in every section, in brackets how far it stands out of all the
others in its clearest band, then where its energy is and how wide it is. Two to four passes, one question each:

1. **Is what matters on top?** In each section the tune and what carries the genre stand out (above 0); support sits
   from -2 to -8; under -12 nobody hears it. Change \`gain\`, or \`levels\` for one section ({"verse": -6}).
2. **Does everyone have a place?** One owner under 100 Hz at a time, others high-passed; duck bass and pads under the
   kick. Two parts in one band: move one an octave, cut it there, or let them take turns.
3. **Does it move?** Sections 1 to 4 LU apart, quiet pieces up to 8, the climax loudest. Crest under 8 dB sounds squashed.
4. **Is it wide and clear?** Bass, kick, snare and lead in the middle; doubled parts, pads and percussion to the sides
   (sides around -3 to -8). Energy above 2 kHz near zero sounds muffled, unless that is the idea.

Then fix the findings that are not marked (idea). They come from averages: a genre can be right to ignore one; say why. The picture
should show a tune like hills, and no two sections alike. Say plainly that no one has listened yet, and what to
listen for.

### Playing it

Scene music: \`"scene": true\` in \`compose_song\`, or \`set_environment\` \`sound: {music: "music/x.song.json"}\`.
\`\`\`ts
game.music.play('music/boss.song.json', { fade: 2 }); game.music.stop(3)
game.music.layer('danger', 1)              // fades a layer in while the song goes on; 0 fades it out
game.music.section('bridge')               // moves there at the next bar and stays; null plays on
game.music.sting('music/victory.song.json')// a short song over the music, which steps back for it
\`\`\`
Layers are one song in step with itself: write the calm version first, then put what combat adds
(drums, bass ostinato, brass) in a layer with \`"on": false\`. It must sound right both ways.
Stingers: \`"loop": false\`, 1 to 3 bars, the same key or tempo as the music around them; win: rise to
the tonic, bright, final chord held; lose: fall, slower, minor, soft; pickup: 2 or 3 quick notes.
Songs play from rendered audio: the first Play after writing one may start it a few seconds late;
exports always carry the audio.
`)

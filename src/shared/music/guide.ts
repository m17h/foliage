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
export const musicReference = (): string => (text ??= `## Music (songs from instrument lists)

Songs are written as code first of all (\`sound-as-code\`): any sound, any form. This topic is the shortcut, songs of ready instruments and
synths, and the notation of notes, chords and drum rows, which a \`score\` uses too.

A song with tracks is a project file, \`music/<name>.song.json\`: notes, chords and drum patterns the editor
renders to audio in the background. The user plays it, changes tempo, key, volumes and instruments
by hand, and swaps it on the Sounds page (Data screen), so it needs a real name ("Lantern Street
at dusk", not "Theme 1"). \`compose_song\` checks the notes, saves, measures the result (you can't
hear it) and draws it. This topic is the format and the way of working; read \`music-craft\` (hooks,
arrangement, sounds, mix, genres) before composing, and \`music-code\` for sounds of your own.

### How to write one

A song is good when someone wants to hear it again, not when the checks are quiet. The bar is a theme
people leave the menu open for. A first draft is rarely that: most of the work comes after it, and it goes into
notes and sounds more than volumes. Quality comes before speed. Adapt or skip steps when the piece is small or you know better.

1. **Brief.** What is the player doing while it plays, and what should they feel? Name a genre and era and what
   makes this song recognisable within two bars. If it could serve another game as well, it has no idea yet.
2. **Hooks.** Before writing the song, sketch at least three ideas of 2 to 4 bars as notes, in your own words, not only as
   descriptions. They differ in rhythm, shape and harmony, and one is not your first instinct. Tune or riff
   with its bass is enough. Take the one that fits the brief and is hardest to mistake for another song; say why.
   When the choice is the user's (they asked for ideas, or like to decide), offer two to five as \`versions\` instead:
   \`{ "ask": "Which tune fits the harbour?", "versions": [{ "name": "Rising line", "about": "starts low, opens up", "song": {...} }] }\`,
   each a whole short song with a name that says what differs. They hear them side by side and you are told which they kept,
   with their note. \`versions\` with \`changes\` does the same for one part of a song there is.
3. **Sounds.** The two or three sounds that carry the genre are made for this song: code, a synth of layers, or a
   listed one changed by effects. The rest come from the lists. What each one does over time (a late vibrato, a
   filter that opens, a scoop into the note) matters more than which wave it starts from.
4. **Map.** For each section: its harmony, who leads, what is new, what is held back, how it hands over to the next.
5. **Write it.** Develop the hook instead of adding new ones: whole, in pieces, in the bass, answered, with a
   new end. Accompaniment people notice is written as notes with a figure of its own; chord styles are
   quick sketches. When a part returns, something about it is new.
6. **Read it back.** \`compose_song\` answers with what the notes really do in each section and at each change. Compare it
   with your map: plans often don't make it into the notes. Write in what is missing.
7. **Mix**, a question at a time (below).
8. **Revise.** Name the weakest thing: the tune, a sound, an accompaniment, a change. Rewrite that, and
   keep the earlier version if the new one isn't clearly better (\`keep: "before"\` puts back the song from before this reply's
   changes; the user can compare the two by ear on the Sounds page). Stop when you can't name one, not when the checks are quiet.
9. Say plainly that no one has listened yet, and ask the user one specific question about it ("does the river part
   lift enough?"). Their ear decides over every rule here.

### The file

\`\`\`json
{ "path": "music/first-tram.song.json", "scene": true, "song": {
  "name": "First tram on Copper Street", "description": "City before sunrise, empty tram, slowly awake",
  "tempo": 104, "key": "E dorian", "swing": 0.15,
  "sections": [{ "name": "depot", "bars": 2 }, { "name": "street", "bars": 4 }, { "name": "river", "bars": 4 }],
  "loopFrom": "street",
  "layers": [{ "name": "late", "on": false }],
  "instruments": {
    "tram reed": { "type": "synth", "layers": [
      { "source": { "type": "osc", "wave": "pulse", "pulseWidth": 0.3, "pitch": { "base": { "points": [[0, -0.6], [0.07, 0]] }, "lfo": { "rate": 5.2, "depth": 0.22, "delay": 0.35, "fadeIn": 0.4 } } },
        "amp": { "attack": 0.03, "decay": 0.3, "sustain": 0.7, "release": 0.12 },
        "effects": [{ "type": "filter", "mode": "lowpass", "freq": 1500, "envAmount": 14, "envDecay": 0.25 }] },
      { "source": { "type": "osc", "wave": "saw", "fine": 9 }, "start": 0.012, "gain": -9, "pan": 0.4,
        "amp": { "attack": 0.06, "sustain": 0.8, "release": 0.15 } }],
      "effects": [{ "type": "drive", "mode": "tube", "amount": 5 }] } },
  "tracks": [
    { "name": "Reed tune", "instrument": "tram reed", "gain": -14, "levels": { "river": 2 }, "sends": { "echo": -16, "room": -12 },
      "parts": [{ "in": "street", "kind": "melody", "notes": "r:0.5 B4:0.5:0.7 E5:1:0.85 D5:0.25:0.6 C#5:0.75:0.8 r:1 | r:0.5 B4:0.5:0.7 F#5:1.5:0.9 E5:0.5:0.65 r:1 | r:0.5 B4:0.5:0.7 E5:1:0.85 D5:0.25:0.6 G5:1.25:0.95 F#5:0.5:0.7 | E5:2.5:0.7 r:1.5" },
                { "in": "river", "kind": "melody", "notes": "G5:0.5:0.9 F#5:0.25:0.7 E5:2.25:0.85 r:1 | A5:0.5:0.95 G5:0.25:0.7 E5:1.25:0.8 C#5:2:0.75 | G5:0.5:0.9 F#5:0.25:0.7 B5:2.25:1 r:1 | r:0.5 B4:0.5:0.6 D5:1:0.7 r:2" }] },
    { "name": "Wheels", "instrument": "vibraphone", "gain": -3, "pan": -0.3, "sends": { "room": -10 },
      "parts": [{ "in": ["depot", "street"], "kind": "melody", "repeat": "fill", "notes": "E4+B4:0.75:0.7 F#4:0.25:0.4 G4:0.5:0.55 r:0.5 C#5:0.5:0.6 B4:0.5:0.45 r:1 | D4+A4:0.75:0.7 F#4:0.25:0.4 G4:0.5:0.55 r:0.5 B4:1:0.6 r:1" },
                { "in": "river", "kind": "chords", "progression": "Cmaj7 A7 Cmaj7 Bm7", "style": "arp", "arp": { "pattern": "updown", "rate": "1/8" }, "velocity": [0.5, 0.8] }] },
    { "name": "Bass", "instrument": "double-bass", "gain": -4,
      "parts": [{ "in": "street", "kind": "melody", "repeat": "fill", "notes": "E2:1:0.9 r:0.5 B2:0.5:0.6 D3:0.5:0.7 r:0.5 E2:0.5:0.6 F#2:0.5:0.6 | G2:1:0.85 r:0.5 D3:0.5:0.6 A2:1:0.75 C#3:0.5:0.6 D#3:0.5:0.65" },
                { "in": "river", "kind": "melody", "notes": "C3:1.5:0.85 G2:0.5:0.6 E2:1:0.7 G2:1:0.6 | A2:1.5:0.85 E2:0.5:0.6 C#3:1:0.7 E3:1:0.65 | C3:1.5:0.85 G2:0.5:0.6 C3:1:0.7 A#2:1:0.65 | B2:2:0.8 r:2" }] },
    { "name": "Brushes", "instrument": "lofi-kit", "gain": -3, "sends": { "room": -14 },
      "parts": [{ "in": "street", "kind": "steps", "repeat": 3, "rows": { "kick": "x.....x...x.....", "snare": "....x..o.o..x...", "shaker": "o.x.o.x.o.x.o.xo" } },
                { "in": "street", "bar": 4, "kind": "steps", "rows": { "kick": "x.....x...x.....", "snare": "....x..o.3456789" } },
                { "in": "river", "kind": "steps", "repeat": 3, "rows": { "kick": "X...x...x.x.x...", "rim": "....X.......X..o", "shaker": "x.xox.xox.xox.xo" } },
                { "in": "river", "bar": 4, "kind": "steps", "rows": { "kick": "X.......", "rim": "....X..." } }] },
    { "name": "Late strings", "instrument": "string-section-tremolo", "layer": "late", "gain": -12, "sends": { "hall": -10 },
      "parts": [{ "in": ["street", "river"], "kind": "notes", "notes": [{ "t": 0, "n": "B4", "d": 16, "v": 0.6 }] }] }],
  "master": { "effects": [{ "type": "compressor", "ratio": 2 }] } } }
\`\`\`
It shows the format, not a style to copy: a sound of its own, a figure instead of chords, a drum fill, a pause before the loop.

Change part of it: \`{ "path": "music/first-tram.song.json", "changes": [{ "at": "tracks/Wheels/gain", "to": -11 }, { "at": "tracks/Reed tune/parts/1/notes", "to": "..." }, { "at": "tracks/+", "to": {...} }, { "at": "layers/late", "to": null }] }\` (names or numbers from 1; + adds; null removes). With only \`path\` it measures the song again, so a long one can
also be written and edited with your file tools (add \`"format": "foliage.song", "version": 1\`). A refused song is kept as a draft: send
only the \`changes\` that correct it. What the user set by hand (\`hand\`) stays.

Song fields: name, description, tempo, key ("D minor", "F# dorian"), transpose (semitones, all),
timeSignature [4, 4], swing 0..1, loop (true; false: a stinger that rings out), volume 0..1 (in the
game), sections [{name, bars, on}], order, loopFrom (the section it goes round to; what comes before plays once), bars (without sections), layers [{name, on}], tracks,
instruments (your own), buses {name: {effects}}, master {effects: [...], loudness LUFS}, humanize {timing ms, velocity}, seed.
Track: name, instrument, gain dB, levels {section: dB} (louder or softer there), out (a bus it plays through, for one amp or compressor over several tracks), pan -1..1, mute, layer, transpose, sends {room|hall|echo: dB},
effects, parts. Part: in (section or list; left out: every section), bar (from 1, in the section),
repeat (number or "fill"), velocity (multiplier; [0.6, 1] swells from one to the other over the part), transpose, mute, and its kind:
- melody: \`notes\` "D5:1 F5:0.5 A5:0.5:0.9 r:1" (pitch:beats:velocity:how, r rests; how is a word for instruments written as code, like mute; C4+E4+G4 together, | is only for the eye).
- chords: \`progression\` "Dm7 Bbmaj7 F:2 C/E:2" (a bar each, or :beats; m 7 maj7 m7 dim aug sus2 sus4 add9 9 11 13 m7b5), style block|pad|stab|arp|strum|broken|bass|root, octave, voicing close|open|drop2|spread, rhythm "x..x..x." (stab, strum, bass), arp {pattern, rate "1/16", octaves, gate}.
- steps: \`rows\` {piece or note: "x...X..o"} (x hit, X accent, o ghost, 1-9 level, _ holds, . rest; 16 a bar; stepsPerBeat 3 for triplets). A row repeats until the bar is full: \`"X"\` hits 16 times, one hit is \`"X..............."\`.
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

### Reading the answer

**Faults** (clipping, silence, a click at the loop, a part nobody can hear) are to be fixed. Everything
else is an observation: a clash, a leap, a repeated bar or a long line can be the best thing in the song. Decide
whether you meant it, and leave it if you did. Numbers find surprises; they don't know what is good.

The table has every instrument's level in every section, in brackets how far it stands out of all the others in its
clearest band, then where its energy is and how wide it is. One question a pass:

1. **Is what matters on top?** In each section the tune and what carries the genre stand out (above 0); support sits
   from -2 to -8; under -12 nobody hears it. Thin or lower what covers it before raising it; \`levels\` is for one section.
2. **Does everyone have a place?** One owner under 100 Hz at a time; duck bass and pads under the kick if the genre does.
   Two parts in one band: move one an octave, cut it there, or let them take turns.
3. **Does it move?** Sections 1 to 4 LU apart, quiet pieces up to 8. Crest under 8 dB sounds squashed.
4. **Is it wide and clear?** Low parts and the lead in the middle, pairs and textures at the sides. Hardly
   anything above 2 kHz sounds muffled, unless that is the idea.

The picture should show a tune like hills, and no two sections alike.

### Playing it

Scene music: \`"scene": true\` in \`compose_song\`, or \`set_environment\` \`sound: {music: "music/x.song.json"}\`.
\`\`\`ts
game.music.play('music/boss.song.json', { fade: 2 }); game.music.stop(3)
game.music.layer('danger', 1)              // fades a layer in while the song goes on; 0 fades it out
game.music.section('bridge')               // moves there at the next bar and stays; null plays on
game.music.sting('music/victory.song.json')// a short song over the music, which steps back for it
\`\`\`
Layers are one song in step with itself: write the calm version first, then put what combat adds
(drums, bass ostinato, brass) in a layer with \`"on": false\`. It must sound right both ways; the answer measures it as it starts.
Stingers: \`"loop": false\`, 1 to 3 bars, the same key or tempo as the music around them; win: rise to
the tonic, bright, final chord held; lose: fall, slower, minor, soft; pickup: 2 or 3 quick notes.
Songs play from rendered audio: the first Play after writing one may start it a few seconds late;
exports always carry the audio.
`)

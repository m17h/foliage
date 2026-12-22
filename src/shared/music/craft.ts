/**
 * `engine_reference("music-craft")`: what makes a song worth hearing, in a form a composer who cannot
 * hear can act on. General first, then genres as starting points. Sources and reasons:
 * docs/research/2026-12-21-music-craft.md.
 */
export const musicCraftReference = (): string => `## Music craft

General principles first, then genres as starting points. Break any of it for a reason.

### Hooks

- A hook can be a tune, riff, bass line, rhythm, chord change or sound. Test: could someone hum or tap it after one
  hearing, and tell it from another game's?
- Rhythm makes it recognisable more than pitch. Give it one odd feature: a held note, a gap, an early entry, an
  unusual leap. Familiar outline, unexpected detail.
- Set up an expectation, then bend it: same start, different end; a chord held too long; a missing beat.
- Leave space. Another part can answer in the gaps.
- A tune that only walks up and down the scale in even notes, or spells the chords, is the first instinct. So is
  one chord a bar in the four most usual chords. Use them knowingly.
- Harmony can carry the idea: a chord from outside the key at the moment that matters, a bass that moves under a
  held chord, a pedal note under moving ones, two chords in one bar and then none for two.
- Phrases have velocities too: in softly, up to the peak, down at the end.

### Arrangement

- Think in roles, not instruments: lead, answer, harmony, bass, beat, texture. Two or three hold the attention at
  once. One role can be many layers: a chorus lead may be brass, synth and an octave.
- Double for a reason: an octave adds size and stays clear, unison thickens and blurs, thirds or sixths sweeten.
  Everything doubling everything is grey.
- Contrast needs a "less": thin, dark, narrow or half-time before the big part. Change how a part is played, not only
  whether it plays: ringing chords, then muted eighths, then wide open.
- Transitions: one or more in the last bar or two, and mark the first beat of the new section. A fill (toms, snare), a
  riser or reversed swell, drums out for a beat, a bass run into the new root, a pickup into the tune, a chord that
  wants to resolve; then a crash, a low hit, or a sudden drop to quiet. Quiet music needs them too: a breath, a held
  note that thins out, a new colour that enters just before.
- Groove is the relation of kick, bass and the off-beats. Write accents, ghost notes and pushes on purpose; random timing is not
  feel. Machine-tight is right for much electronic and chip music.
- An accompaniment has a figure of its own that could be recognised without the tune, and changes it when the
  section does.

### Loops for games

- It is heard for minutes. Let the lead rest for whole sections, keep the busiest part short, vary the second pass,
  and let the end pull back into the start.
- Leave room for effects and speech: not everything at 1 to 4 kHz all the time.
- Under play, a groove or texture can outlast a tune. A title screen can be a showpiece and start big, with an
  opening that plays once (\`loopFrom\`).

### Building sounds

- Ask of each main sound: how does it start, what happens while it is held, how does it end, what differs from note to note?
  A static wave with a volume envelope answers none of these.
- Size comes from layers with different jobs: attack, body, air. Take away from each what another has.
- Two takes, not one wide one: slightly different in tuning, tone and time, panned apart, each with less drive than one would need.
- Notes sung, bowed or blown belong together: they slide, share a breath, and the vibrato comes late. Struck and plucked ones differ
  by velocity in tone, not only in loudness.
- Shared parts make many notes one instrument: one amp, one body, one room for all of them.
- A listed instrument becomes this song's own with effects: a piano through a small speaker, plucked strings into a
  dotted delay, a choir under a slow filter.
- Noise is an instrument: breath on a flute, a pick, air under a snare, wind that opens with the harmony.
- Check a new sound alone: a song file with one track, measured with \`compose_song\`, then delete it. Its loudness, bands and
  crest tell whether it is as bright, sharp or wide as you meant.

### Mix

- Balance first, with everything playing, section by section. If the lead is hard to follow, lower or thin what
  covers it before raising it.
- Two parts in the same octave at the same time fight. Move one an octave, change its rhythm, or cut its band. Clear the
  lows from everything but kick and bass; watch 250 to 500 Hz when many parts add up.
- Depth: near is dry, bright and louder; far is wetter, darker, quieter. Put instruments in one or two shared
  spaces, and time echoes to the tempo.
- Width: low parts and the lead in the middle, pairs and textures at the sides. It must hold in mono.
- Ducking, bus compression and drive are style choices: obvious in dance, subtle elsewhere.
- Dull or thick? Fix the arrangement and the sounds before the master.

### Genres: what identifies them, and the usual trap

- Arena rock, metal: a riff, paired guitars, a big gated or roomy snare, harmony leads, fills into every section. Trap: one
  thin guitar and polite drums.
- Orchestral battle: a rhythmic low ostinato, brass for the theme, strings that move, drums that arrive in stages,
  harmony that shifts under a fixed pattern. Trap: everyone on block chords all the time.
- Adventure, folk: a singable line over drones or open fifths, one or two characterful solo players, hand percussion, dance
  rhythms. Trap: generic strings and flute.
- Exploration, ambient: slow change of colour, few events, long tails, one intention per area. Trap: a pad with nothing
  happening, or a tune that asks for attention.
- Cozy, lo-fi: sevenths and ninths, soft highs, late or loose drums, small instruments close up, parts in and out
  every 4 to 8 bars. Trap: the same four chords without a hook.
- Synthwave: pulsing bass, arpeggio, wide pads, big snare, a simple lead with slides and echo. Trap: sounds with no
  movement in filter or volume.
- House, techno, drum and bass: one strong loop that changes by filter, layers and removal in 8-bar blocks; tension by
  taking the kick or bass away. Trap: too many chords and melodies.
- Chiptune: three or four voices that do everything: fast arpeggios for chords, changing pulse width, a late quiet copy as
  echo, drums from noise and pitch drops. Trap: modern pads and reverb.
- Jazz, swing: walking bass mostly by step, ride pattern, short off-beat chords, call and response, a tune that leaves
  room. Trap: straight eighths and full chords on every beat.
- Horror: sounds without a clear source, close dissonance used sparingly, near-silence, irregular timing. Trap: constant
  loud clusters; after a minute they are wallpaper.
- Hybrids and genres not listed: name what each parent contributes (whose drums, whose harmony, whose sound) and let one lead.
- Stingers: one gesture, readable in half a second, in the key of the music around it.
`

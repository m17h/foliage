# Music and the Sounds page

Build plan item M5. The owner asked for two things: let the AI compose music in the engine, and list
every song and sound in one place where a person can hear it and swap it for their own.

**Nobody has listened to any of this yet.** Everything below was judged by measurement. The pieces
for the listening test are in `%LOCALAPPDATA%\Foliage\benchmarks\2026-12-21-music`.

## How it works

- **A song is a project file**, `music/<name>.song.json`: tempo, key, sections, layers, and tracks
  with an instrument and parts (melody, chords, drum steps, notes). A part belongs to a section and
  stops where it ends, so sections can be moved, repeated and turned off without touching notes.
- **Rendered ahead, shipped as audio.** A worker renders the song to one Ogg Opus stem per layer in
  `.foliage/music`. Play and exports only load audio. Rendering in the player's browser would have
  meant seconds of silence, the instruments in every export, and a second engine to keep identical.
- **Two engines side by side.** Effects keep Foliage's own recipes and synthesizer (short, made at
  load time, already in projects). Songs use the engine that came from Sound Engine. Joining them would
  have changed how existing effects sound and gained nothing a person can hear.
- **Loops** carry a quarter second of themselves on both sides, so the decoder never works at the seam.
- **Layers and sections** are how music follows the game: one song, the combat parts in a layer.
- **Replacing** is a table in `sounds/sounds.json`, looked up when a sound is asked for. That makes it
  one undo step, reversible, and valid for objects, scenes, effects and code alike. Code that opens a
  file itself, or builds a name while it runs, cannot be followed: the page says so, with the line.
- **Hand edits win.** A song remembers what the person set (`hand`); a new version from the agent
  keeps it.

- **Instruments as code** (M7 a): an agent builds any sound as Web Audio nodes in `music/<song>.js`. It plays in a sandbox,
  offline, and the song keeps its tracks, sliders and sections. Why, and what it changed: `docs/research/2026-12-21-music-gap.md`.

## What came from Sound Engine: kept, improved, rewritten

| Part | Decision | Why, and what it gained |
| --- | --- | --- |
| Music theory, melody, chord and step notation | Kept | Short to write, and a model gets it right. |
| Synths, effects | Kept | Good for electronic, retro and strange sounds. |
| Acoustic instruments | **Replaced with recordings** | Synthesized pianos, strings, brass and drums were the weakest part. 33 instruments and 3 kits are now real notes from two CC0 libraries (10.9 MB). They also cost less time than the synths. The twelve imitations they replace still play in old songs but are no longer offered. |
| Loop handling of effects | **Rewritten** | Filters and compressors started cold at each round. One of the six pieces had a jump at the seam 12.7 times larger than anything near it; now 0.3. |
| Mastering | Improved | Measured, gentle tone correction for the whole mix: at most 6 dB more air when dull, 3 dB less at 260 Hz when thick. `"tone": "as-is"` turns it off. |
| Loudness measurement | Improved | Silence decayed into denormal numbers, which made it about 40 times slower. Measured once instead of up to five times. |
| Format | Extended | Sections, layers, `velocity: [from, to]` for a swell, names that must mean something. |
| Critique | Extended | Clashing notes with their bars, bars that never change, a melody without shape or breath, tracks nobody will hear, and a picture. |
| SoundFont, ffmpeg, paid providers | Left out | Licence, size, cost. |

Lantern Square at dusk (83 s), rendered and checked in Node on the owner's PC: **16.4 s before,
about 7 s after**. Its stereo width went from 0.18 to 0.34.

## Measured in the app

| | Time |
| --- | --- |
| Short song (18 s, 4 instruments): `compose_song` with its check | 2.7 s |
| Full pieces (67 to 96 s, 6 to 12 instruments): `compose_song` | 6 to 17 s |
| Background render of a full piece, plus encoding | 5 to 13 s, plus 0.5 to 1 s |
| Play until the music is heard, song already rendered | 0.55 to 0.9 s |
| Play right after a full song was written | 0.9 to 1.1 s |
| A change by hand until it is heard (short song) | 1.1 to 1.7 s |

The seams were also measured in the decoded Ogg files: five of the six pieces have nothing at the
seam larger than a quarter of what is around it. `Letters never sent` has a jump about as large as its
surroundings; a piano note starts there. A project opened without its `.foliage` folder renders its songs
again first, so its music starts late by the render time, once.

## Weak, and what comes next

1. **Listen.** The owner's ear decides; then tune instrument levels and the default room sends.
2. **Guitar and voices** are still synthesized. No CC0 set of the right quality was in the two libraries.
3. **The recorded kick is soft**, without a beater click. `standard-kit` has a hard one.
4. Two or three loudness levels per note. More would make crescendos more real, for more megabytes.
5. `compose_song` and the background render each compute the song. Sharing the tracks would halve the
   work for a long piece.
6. Safari older than 18.4 cannot decode Ogg Opus, as far as its documentation says; not tried. A
   second format for web exports would fix it.
7. A piano roll, once the simple controls have proven themselves.

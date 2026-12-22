# Music

**Songs made by a program** (`"code"` instead of `tracks`), the default for new music, are `../program`; they share the notation of
notes, the engine's measurements, the sandbox, the caches and the rendered files described here. This folder is songs with tracks.

Songs are project files (`music/<name>.song.json`, format `foliage.song`): notes, chords, drum
patterns, instruments, sections and layers. The editor renders them to audio on the user's machine;
the game only plays that audio.

| File | What it does |
| --- | --- |
| `format.ts` | The file format, validation with errors that name the place and what is allowed |
| `compile.ts` | Lays the sections out and turns a song into the engine's own spec |
| `render.ts` | Song to audio: one stem per layer, all under the full mix's mastering gain |
| `work.ts` | The pieces a render and a check are made of (a track, a bus, a measurement), each complete in itself, so several can be made side by side |
| `check.ts`, `mix.ts` | What a composer who cannot hear needs: every instrument in every section, faults to fix, and observations (clashes, repetition) that can be meant |
| `heard.ts` | The song read back from its notes: what each section has, what happens at each change, where the tune returns |
| `measure.ts` | What `mix.ts` needs to know of a track, measured in short pieces |
| `kept.ts` | A made track as it is kept on disk |
| `versions.ts` | Versions to compare by ear: the song before the last changes, and those the AI offers (`.foliage/earlier/`, at most 1.5 MB, not in git or exports) |
| `edit.ts` | Changes by place ("tracks/Piano/gain"), for the agent's tool and the hand controls |
| `tone.ts` | A last touch to the whole mix: air for a dull one, less 250 Hz for a thick one |
| `recorded.ts`, `recorded.json` | The recorded instruments: which note is where in which file |
| `sources.ts` | Who recorded what, under which licence, which credit a song needs, and the text of `CREDITS.txt` |
| `rendered.ts` | The description of a rendered song, its cache names and what makes it out of date |
| `ogg.ts` | Writes and reads Ogg Opus files |
| `guide.ts`, `craft.ts`, `code/guide.ts` | `engine_reference("music")`, `("music-craft")` and `("music-code")`; the first read is `../program/guide.ts` |
| `code/` | Instruments written as code: a Web Audio graph in plain JavaScript (`graph.ts`), a track played by one (`play.ts`), what a song needs played (`jobs.ts`), the sandbox's worker (`sandbox-worker.ts`) |
| `engine/` | The synthesizer, effects, music theory, mastering and analysis |

Everything here runs without a browser: in the editor's worker, in tests and in Node scripts.

**Making a song.** `renderSteps` and `checkSteps` hand out rounds of work and take the answers; whoever runs them decides where
the work is done, and the sound does not depend on it. Tests and scripts do it on the spot (`doHere`). In the editor
(`src/renderer/src/music`) `workshop.ts` gives it to up to six helper workers (`helpers.ts`), and code instruments to the sandbox.
A made track is kept in memory (at most 384 MB) and, when it took 250 ms or more, on disk outside the project
(`src/main/music/track-store.ts`: `song-tracks` in Foliage's own data folder, at most 1 GB, 30 days unused; runs of programs lie there too). Its name is a hash of
everything its sound depends on, so a volume, a pan, a mute or a master effect needs only the mix. `node scripts/song-speed.mjs
<song>` measures the waits in the real app.

**The same song must give the same samples.** `same-sound.test.ts` compares samples of songs that cover presets, code, guitars,
buses, ducking and master effects with `same-sound.json`, on the spot, through helpers and from kept tracks. If a change is meant
to alter the sound, raise `SONG_RENDER_VERSION` and write the file again (the test says how).

**A project's code never runs in the renderer of songs.** `codeJobs(doc)` lists what its code instruments have to play;
`src/main/music/instrument-sandbox.ts` plays it in an isolated process; `renderSong` and `checkSong` get the audio as `played`.
`playHere` runs code directly and is only for this repository's own code (tests, scripts). A song names its code file, and
`withSongCode` puts the text in before a song is validated, rendered or compared, so changed code is a changed song.

**A loop with an intro** (`loopFrom`) is rendered to its end and then its loop's first seconds once more, with the end ringing
over them; the loop goes round between there and the end (`loopSpan` in `rendered.ts`).

**Recordings in code** (`code/sounds.ts`). `audio.sample("electric-guitar", { note })` or `audio.sample("sounds/door.ogg")`: names
must stand in the code as text, so a song knows its sounds before it plays and is rendered again when one changes. The
sandbox gets decoded audio, never files: a first pass that plays nothing lists the stretches needed, the main process hands
those over once under a random name, then the real pass plays.

**The guitar** is a dry recording (`engine/music/instruments/fretted.ts`: strokes, strings, mutes, bends, slides, two takes) and an amp
(`engine/dsp/amp.ts`, the `amp` effect and `audio.amp`). Everything on a track goes through one amp. How it was measured:
`docs/research/2026-12-21-real-instruments.md`.

## Credit

`engine/` started as a copy of `packages/core` of the owner's own **Sound Engine** project (used
with the owner's permission; it depends only on zod). The loudness measurements follow the public
standards ITU-R BS.1770-4 and EBU R128.

The recorded instruments (`src/renderer/src/music/recorded/*.ogg`, 26.9 MB) come from five libraries, each licence read at its
source on 2026-12-21. `sources.ts` is the list the app works with:

- [VCSL](https://github.com/sgossner/VCSL), the Versilian Community Sample Library: CC0 1.0
- [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE), by Versilian Studios (Sam Gossner) with Ivy Audio (Simon
  Dalzell): CC0 1.0
- [Electric guitar FSBS, direct](https://github.com/freepats/electric-guitar-FSBS-direct), by the FreePats project: CC0 1.0
- [Big Rusty Drums](https://github.com/sfzinstruments/karoryfer.big-rusty-drums), by Karoryfer Samples (`garage-drum-kit`): CC0 1.0
- [MuldjordKit](https://github.com/freepats/muldjordkit), by Lars Muldjord (`rock-drum-kit`): **CC BY 4.0**, "Drum samples provided
  by DrumGizmo.org."

A recording that needs a credit gets it by itself: exports carry `CREDITS.txt`, the Sounds page shows a song's sources, and the
project can hide such instruments for person and agent alike. A new source needs an entry in `sources.ts` (a test fails
without one).

CC0 asks for nothing; the makers would like to be named, and ask that the samples are not sold as
samples. `scripts/music-samples/build.mjs` makes the files again: `sources.mjs` lists every
recording that is used, `prepare.mjs` trims, tunes, levels and loops them. To add an instrument, add
its notes there, its source in `sources.ts` and a preset in `engine/presets/instruments/recorded.ts`.

Not brought over: the 135 MB SoundFont and its player, ffmpeg, granular synthesis, ambience and effect specs, and
the paid generators (Foliage makes its effects with `src/shared/program` and `src/shared/sound`).

Changed for Foliage: parts can stop at the end of a section (`until`), a track that did not change
is not rendered again, mastering reports its gain so stems stay in balance
(`applyMaster` `curve`), effects on a loop run on into its next round so the seam has no click
(`applyLoopEffects`), recorded instruments play beside the synths (the twelve presets they replace
still work but are not listed), and the critique keeps only the rules that concern music. Improvements to
the sound are listed in `docs/design/2026-12-21-music-and-sounds.md`.

The engine's files are not checked with the repo's strictest index rules (`@ts-nocheck` on their
first line); they pass TypeScript's `strict` without `noUncheckedIndexedAccess`.

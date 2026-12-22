# Music

Songs are project files (`music/<name>.song.json`, format `foliage.song`): notes, chords, drum
patterns, instruments, sections and layers. The editor renders them to audio on the user's machine;
the game only plays that audio.

| File | What it does |
| --- | --- |
| `format.ts` | The file format, validation with errors that name the place and what is allowed |
| `compile.ts` | Lays the sections out and turns a song into the engine's own spec |
| `render.ts` | Song to audio: one stem per layer, all under the full mix's mastering gain |
| `check.ts`, `mix.ts` | What a composer who cannot hear needs: every instrument in every section, faults to fix, and observations (clashes, repetition) that can be meant |
| `heard.ts` | The song read back from its notes: what each section has, what happens at each change, where the tune returns |
| `edit.ts` | Changes by place ("tracks/Piano/gain"), for the agent's tool and the hand controls |
| `tone.ts` | A last touch to the whole mix: air for a dull one, less 250 Hz for a thick one |
| `recorded.ts`, `recorded.json` | The recorded instruments: which note is where in which file |
| `rendered.ts` | The description of a rendered song, its cache names and what makes it out of date |
| `ogg.ts` | Writes and reads Ogg Opus files |
| `guide.ts`, `craft.ts`, `code/guide.ts` | `engine_reference("music")`, `("music-craft")` and `("music-code")` |
| `code/` | Instruments written as code: a Web Audio graph in plain JavaScript (`graph.ts`), a track played by one (`play.ts`), what a song needs played (`jobs.ts`), the sandbox's worker (`sandbox-worker.ts`) |
| `engine/` | The synthesizer, effects, music theory, mastering and analysis |

Everything here runs without a browser: in the editor's worker, in tests and in Node scripts.

**A project's code never runs in the renderer of songs.** `codeJobs(doc)` lists what its code instruments have to play;
`src/main/music/instrument-sandbox.ts` plays it in an isolated process; `renderSong` and `checkSong` get the audio as `played`.
`playHere` runs code directly and is only for this repository's own code (tests, scripts). A song names its code file, and
`withSongCode` puts the text in before a song is validated, rendered or compared, so changed code is a changed song.

**A loop with an intro** (`loopFrom`) is rendered to its end and then its loop's first seconds once more, with the end ringing
over them; the loop goes round between there and the end (`loopSpan` in `rendered.ts`).

## Credit

`engine/` started as a copy of `packages/core` of the owner's own **Sound Engine** project (used
with the owner's permission; it depends only on zod). The loudness measurements follow the public
standards ITU-R BS.1770-4 and EBU R128.

The recorded instruments (`src/renderer/src/music/recorded/*.ogg`, 10.9 MB) are made from two sample
libraries, both released as **CC0 1.0** (public domain), checked at their source on 2026-12-21:

- [VCSL](https://github.com/sgossner/VCSL), the Versilian Community Sample Library
- [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE), by Versilian Studios (Sam
  Gossner) with Ivy Audio (Simon Dalzell)

CC0 asks for nothing; the makers would like to be named, and ask that the samples are not sold as
samples. `scripts/music-samples/build.mjs` makes the files again: `sources.mjs` lists every
recording that is used, `prepare.mjs` trims, tunes, levels and loops them. To add an instrument, add
its notes there and a preset in `engine/presets/instruments/recorded.ts`.

Not brought over: the 135 MB SoundFont and its player, ffmpeg, granular synthesis, ambience and effect specs, and
the paid generators (Foliage makes its effects with `src/shared/sound`).

Changed for Foliage: parts can stop at the end of a section (`until`), a track that did not change
is not rendered again (`TrackCache`), mastering reports its gain so stems stay in balance
(`applyMaster` `curve`), effects on a loop run on into its next round so the seam has no click
(`applyLoopEffects`), recorded instruments play beside the synths (the twelve presets they replace
still work but are not listed), and the critique keeps only the rules that concern music. Improvements to
the sound are listed in `docs/design/2026-12-21-music-and-sounds.md`.

The engine's files are not checked with the repo's strictest index rules (`@ts-nocheck` on their
first line); they pass TypeScript's `strict` without `noUncheckedIndexedAccess`.

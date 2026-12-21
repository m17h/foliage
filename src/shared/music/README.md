# Music

Songs are project files (`music/<name>.song.json`, format `foliage.song`): notes, chords, drum
patterns, instruments, sections and layers. The editor renders them to audio on the user's machine;
the game only plays that audio.

| File | What it does |
| --- | --- |
| `format.ts` | The file format, validation with errors that name the place and what is allowed |
| `compile.ts` | Lays the sections out and turns a song into the engine's own spec |
| `render.ts` | Song to audio: one stem per layer, all under the full mix's mastering gain |
| `check.ts` | What a composer who cannot hear needs: levels, clashes, repetition, the melody's shape |
| `edit.ts` | Changes by place ("tracks/Piano/gain"), for the agent's tool and the hand controls |
| `rendered.ts` | The description of a rendered song, its cache names and what makes it out of date |
| `ogg.ts` | Writes Opus packets into an Ogg file |
| `guide.ts` | `engine_reference("music")` |
| `engine/` | The synthesizer, effects, music theory, mastering and analysis |

Everything here runs without a browser: in the editor's worker, in tests and in Node scripts.

## Credit

`engine/` started as a copy of `packages/core` of the owner's own **Sound Engine** project (used
with the owner's permission; it depends only on zod). The loudness measurements follow the public
standards ITU-R BS.1770-4 and EBU R128. No code or audio of any other project is included.

Not brought over: sample and SoundFont playback, granular synthesis, ambience and effect specs, and
the paid generators (Foliage makes its effects with `src/shared/sound`).

Changed for Foliage: parts can stop at the end of a section (`until`), a track that did not change
is not rendered again (`TrackCache`), mastering reports its gain so stems stay in balance
(`applyMaster` `curve`), and the critique keeps only the rules that concern music. Improvements to
the sound are listed in `docs/design/2026-12-21-music-and-sounds.md`.

The engine's files are not checked with the repo's strictest index rules (`@ts-nocheck` on their
first line); they pass TypeScript's `strict` without `noUncheckedIndexedAccess`.

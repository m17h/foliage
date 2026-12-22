# Sound made by a program

A song (`music/<name>.song.json`) or a sound (`sounds/<name>.sound.json`) with `"code": "<file>.js"` is made by that program. The
file is the **frame**: name, sliders, the level of each part, takes, notes, loop, volume. The program returns samples, nodes of a Web
Audio graph, or both, as one sound or as parts by name. It runs in the editor, once per change; the game plays the audio
and never gets the code. Why: `docs/design/2026-12-22-sound-as-code.md`. What agents read: `guide.ts`
(`engine_reference("sound-as-code")`, `("sound-helpers")`, `("sound-recordings")`).

| File | What it does |
| --- | --- |
| `format.ts` | The fields a frame has for its program (sliders, parts, takes, live slider), and the limits, said in one place |
| `song.ts` | A song's frame: length or tempo and sections, its score, and the notes as the program gets them |
| `frame.ts` | From a frame to the runs it needs, and the two keys: of a run, and of the finished audio |
| `code.ts` | The files a program is made of and the recordings it names, read from the text without running it |
| `run.ts`, `job.ts` | One run: `audio` and `dsp` in, parts out |
| `audio.ts`, `dsp.ts`, `models.ts`, `processors.ts` | What a program is given: the context, helpers for samples, physical models, processors |
| `lay.ts` | Tails laid over the loop's start, after an intro too |
| `mix.ts`, `make.ts` | Parts mixed as the person set them (level, level per section, mute), layer by layer, then the program's `master` |
| `report.ts` | The answer for someone who cannot hear: loop, levels per part and section, takes, faults, observations |
| `printed.ts` | What the program printed with `console.log`, whole up to 8,000 characters |
| `score.ts` | What a person changed about a line without rewriting it: how often it comes (`often`), single notes at one moment (`fixes`) |
| `moment.ts`, `solo.ts` | A moment someone marks on the Sounds page: its name in bars, the parts and notes heard there, a part turned down just there (`moments`); some parts heard alone |
| `tuning.ts`, `listen.ts` | The pitch that sounds against the pitch written, note by note; which sounds stand out and come back the same; both said in the answer in a line or two, and only when there is something to say |
| `notes.ts` | What the Sounds page changes in a score, and which of tempo, sections and key a program goes by |
| `rendered.ts` | The description of a sound's rendered files (songs use `../music/rendered.ts`) |
| `recordings.ts`, `recordings.json`, `sources.ts` | The recorded effects: takes, character, where each is from |
| `any.ts` | What songs and sounds of every kind have in common |

Elsewhere: `src/main/music` (bundling, the sandbox, runs kept on disk), `src/renderer/src/music/program-work.ts` (mixing and
encoding in the song worker), `src/runtime/sound/live.ts` (a live slider in the game), `src/renderer/src/sounds-page` (hand controls).

**Two keys.** A run's key covers everything the program can see: its files, the sliders, take, seed, score and recordings. Levels
and mutes are only in the key of the finished audio, so changing one mixes again and never runs the program.
Raise `PROGRAM_RENDER_VERSION` when a run or a mix comes out differently.

**Nothing is changed in level unless it is said.** A whole over full scale is turned down to -1 dB, and the answer says by how much.

**Old songs keep their sound.** Recorded instruments have a second tuning by the pitch an ear hears (`ear` in `../music/recorded.json`,
made by `scripts/music-samples/ear.mjs`), and a muted guitar that stays in tune. Only a song or sound with `"tuning": 2` uses them;
`compose_song` writes that into new files and leaves files from before as they are. A new way to tune gets the next number.

**What a person changes at a moment is data of its own.** `parts[].moments` (levels, in bars, or seconds without a tempo),
`score[].often` and `score[].fixes` lie beside what the AI wrote and stay when it writes the notes anew. A fix names its note by
bar, beat and written pitch; when no such note is there any more, it does nothing. Levels never run the program; the other two do.

**Random numbers are seeded**, `Math.random` too: the same file gives the same sound. Each take has its own.

**Audio made elsewhere** (Python, a DAW) is a part: `"parts": [{ "name": "drums", "file": "music/drums.wav" }]`, with `"script"`
naming the file that made it. A sound with `"files"` may name its `"script"` as well.

**Live sliders** (sounds): the program runs at 2 to 8 values of one slider; the game plays the two nearest at once, and with a `pitch`
it bends between them. A live slider called `distance` follows the distance to the listener by itself.

**Programs are untrusted.** They run in the instrument sandbox (`src/main/music/instrument-sandbox.ts`): a hidden page of its
own process without network or files, a fresh worker per run. `src/main/music/program-here.ts` runs code directly and is only for
this repository's own code (tests).

## The recordings

53 names, 173 takes, in `src/renderer/src/music/recorded-effects` (with their LICENSE), made by `scripts/sound-recordings`
(`sources.json` says where every take is from). All are offered as CC0:

- [VCSL](https://github.com/sgossner/VCSL), the Versilian Community Sample Library
- The [Red Library](https://archive.org/details/sound-effect-libraries-red-gold-sunset-editorial), whose CC0 mark is the word of whoever uploaded it: worth a second look before a public release

A game that plays one carries the audio it was made into, and names the sources in `CREDITS.txt`.

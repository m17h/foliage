# Music craft: how an agent that cannot hear writes music worth hearing

Research for BUILD-PLAN §4m M7b, 2026-12-21. Nothing in the product changed. Labels used throughout:

- **[Proven]** published evidence, linked. "Proven" means that study found it, not that it holds everywhere.
- **[Measured]** I measured it today on our own songs (§2).
- **[Inferred]** my judgement, or common studio practice without a study behind it.
- **†** I saw only the search extract or abstract of that source, not the full page.

## 1. In short

1. **I found no program we could bundle that reliably tells good music from bad.** The best-known open
   scorer rated a song *higher* after its parts were moved into different keys, in two of three songs (§2).
   Scorers must not choose or steer.
2. **What helps is a process, facts and a person.** The strongest human evidence is for remembering
   and developing a theme. The clearest known failure is that models plan well and then don't write
   what they planned. So: brief, several hooks, instruments built for this song, arrangement, *read the
   notes back against the brief*, mix by section, one or two revisions, then the person's ear.
3. **Our guide pushes towards the middle.** It asks for few instruments, gives one level table, one
   melody recipe and one velocity curve, never mentions a genre or a reference, and says to fix every
   warning. The floor theme breaks several of these rules, and would get warnings for good notes.
4. **The engine also holds the agent back.** Sharing one amp between tracks, or making a track louder in one
   section, works only through tricks nobody documents. An intro cannot play once before the loop.
5. **Build first:** a per-section report of who is in front and what changes at each boundary; a blind
   A/B player for the person; a read-back step; a small library of excellent worked songs.

## 2. What I measured

### A quality model against deliberate damage

Audiobox Aesthetics (the small ONNX version) in Node, 25 s of each song from bar 5, equal loudness.
CE = enjoyment, PQ = production quality, both 1 to 10. Synth stand-ins replaced the recorded instruments.

Change against the original, for Lantern Square / Over the fern hills / Ambush (originals: CE 7.26 / 7.51 / 6.88):

| Damage | Enjoyment (CE) | Quality (PQ) |
| --- | --- | --- |
| Tune moved up a semitone, so it is in the wrong key | -0.01 / -0.06 / -0.06 | -0.02 / -0.01 / -0.05 |
| Tune replaced by random notes of the key | -0.03 / +0.03 / -0.05 | -0.04 / +0.01 / -0.03 |
| No tune at all | -0.06 / **+0.11** / -0.15 | -0.03 / -0.04 / 0 |
| **Every pitched part moved by its own random interval** | **+0.12** / -0.20 / **+0.02** | -0.02 / -0.18 / -0.03 |
| All written loudness the same | -0.15 / +0.02 / +0.03 | -0.08 / -0.05 / -0.01 |
| Track levels scrambled by up to 9 dB | -0.10 / -0.01 / -0.42 | -0.21 / -0.18 / **+0.16** |
| First two bars repeated for ever | **-0.72 / -0.50** / -0.01 | 0 / -0.06 / -0.07 |

It is deaf to wrong notes and to a missing tune. It noticed endless repetition in two of three songs and bad
levels only sometimes. Our own note checker did flag the wrong-key versions of all three songs. It
raised a new warning for scrambled levels in only one of three.

### The floor theme against our songs

Space Game 2's title theme and the M5 songs, whole pieces, same method:

| Piece | Enjoyment | Quality |
| --- | --- | --- |
| **Title theme (the owner's floor)** | **6.98** | **7.48** |
| Lantern Square / Letters never sent / Over the fern hills | 7.77 / 7.71 / 7.51 | 8.20 / 7.88 / 7.91 |
| Ambush / Boss / Tide pool | 7.31 / 7.05 / 6.85 | 7.20 / 7.51 / 7.76 |
| A plain 440 Hz tone | 2.94 | 7.51 |

Enjoyment puts the theme the owner loves below five of the six full songs the owner called "not super
great". One listener and one small model, so this is a warning, not a statistic.

### What differs, in facts

| | Title theme | M5 songs |
| --- | --- | --- |
| Instruments built for the song | nearly all | **none in 8 files** |
| Own buses / tracks with effects | yes / most | **none / 0 to 2 per song** |
| Layers of sound | about 40 | 5 to 12 |
| Energy above 2 kHz | 9.8% | 1.3 to 2.9% in four of the five I compared, 8.7% in one |
| Energy at 250 to 500 Hz | 10.4% | 22.6 to 32.1% |
| Events at section changes | crash, tom fill or riser at most of them | 0 to 4 parts written for a section's last bar per song |

The spectrum gap is partly genre, but our songs are thick and dull and **no check says so**. This is a
description, not a target: brightness does not predict preference (§3).

### Our checker on good notes

- The title theme, transcribed to our format, gets three **"sounds like a mistake"** warnings for F# against
  G in a passing tension, and an idea that its solo needs a rest. Obeying the guide would sand it down.
- A riser made of pure noise is reported twice as a wrong note against the guitars: the checker
  treats every non-drum track as pitched.

## 3. What is known

### Language models writing music

- **Theme memory works for listeners. [Proven]** [Mnemotif](https://arxiv.org/html/2612.09442) (Dec 2026)
  keeps the theme and its variants as explicit objects and asks what the listener expects next. 20 blind
  listeners preferred it to the same agent with tools only in 72% of 180 choices, 77% for thematic
  development. Three songs, notes only.
- **Plans get lost. [Proven]** [Music Atelier](https://www.ijcai.org/proceedings/2026/0614.pdf) (IJCAI
  2026) checked 15 models with a judge validated against 15 music experts. The best, Claude Sonnet 4, realised about **50%** of the ideas it
  had stated. Texture and key survive (48%, 39%); melody, genre and structure ideas mostly do not (16%, 18%,
  21%). Asking "did you do it?" is useless: the judge said yes to 93% of unrealised ideas. Turning each idea
  into a neutral question about the notes cut that to 22%. Current models are probably better; the
  method still applies.
- **Measure and revise fixes structure. [Proven, not by ear]** [Libretto](https://arxiv.org/html/2606.22708)
  (Claude Code with Opus 4.8) raised passes of its own structure tests from 62 to 94%. Short excerpts of
  real music raised one task from 2/8 to 6/8; lessons in theory gave no gain. Feedback was written in musicians'
  words without target numbers. No listeners judged it.
- **Several candidates. [Proven elsewhere]** Asking for several answers with their probabilities raised
  diversity 1.6 to 2.1 times and human ratings of creative *writing* by 26%
  ([Verbalized Sampling](https://arxiv.org/html/2510.01171v2)). For music this is **[Inferred]**.
- **More agents mostly add complexity. [Proven, by a model judge]**
  [CoComposer](https://arxiv.org/html/2509.00132v1): on par in enjoyment with a single agent.
- **Chasing a scorer backfires. [Proven]** Tuning a model on Audiobox helped 14 listeners at first, but
  too much of it removed variety and pauses ([SMART](https://arxiv.org/html/2504.16839)).
- **Naming a genre changes the result. [Anecdote]** One developer's bare request to Claude gave "ringtone";
  a named genre brought drums, bass, lead and pads ([josh.ing](https://www.josh.ing/blog/claude-composer)).
  Another fixed a poor cymbal only by [comparing it with a recording](https://daz.is/blog/claude-code-does-music/).

### What listeners like

- **Balance is judged as a whole. [Proven]** Across mixes of 10 songs rated by 13 to 22 listeners, almost no
  measured feature predicted preference; brightness, crest and loudness range did not
  ([De Man et al.](https://joshreiss.github.io/documents/2015/DeMan%20Reiss%20-%20AES138.pdf)). Numbers
  find faults; they are not goals.
- **Expectation, then surprise. [Proven]** Pleasure is highest when a confident expectation is broken, or
  an uncertain one resolved ([Cheung 2019](https://pubmed.ncbi.nlm.nih.gov/31708393/)†). Medium syncopation
  beats none and too much ([Witek 2014](https://research.birmingham.ac.uk/files/189045021/Rhythm_syncopation_movement_and_pleasantness.pdf)†).
- **Tunes that stick [Proven]** are faster, with a common overall contour and some unusual turns
  ([Jakubowski](https://research.gold.ac.uk/19405)). A tune that is only stepwise and safe has half of that.
- **Random timing is not feel. [Proven]** Quantised grooves were rated like the original performance and
  exaggerated timing worse ([Senn 2016](https://pmc.ncbi.nlm.nih.gov/articles/PMC5050221)); listeners
  prefer human-like drift to random jitter ([Hennig 2011](https://pmc.ncbi.nlm.nih.gov/articles/PMC3202537)†).
  Write pushes, late notes and accents on purpose.

## 4. (a) The recommended process

Defaults, not gates: a small stinger may need steps 1, 3 and 7 only.

| Step | What the agent does | What informs it |
| --- | --- | --- |
| **1. Brief** | States what the player is doing, the named genre and era, two or three references for sound and form, what identifies the song within two bars, and a bar map: harmony, who leads, what is new, how each section hands over. | The person's words, tagged scenes, a reference file they gave |
| **2. Hooks** | Writes at least three really different 4 to 8 bar ideas (rhythm, contour, harmony, groove), one of them unexpected. Tune, bass and beat only. | The person picks in a blind player. If they are away, the agent chooses against the brief and says why. **Never a score.** |
| **3. Sound** | Builds or adapts the instruments that carry the genre, before arranging. | Each instrument alone: envelope, spectrum, picture, next to a reference |
| **4. Arrangement** | Develops the chosen hook by section: roles, doublings, answers, fills, a new thing at each return. | Boundary report: what enters, leaves and leads |
| **5. Read-back** | Describes the piece from its notes alone, by answering neutral questions ("what happens in bar 8?"), then compares with the brief and closes the gaps. | The notes as text, not memory of the plan |
| **6. Mix** | Balances per section with everything playing, then fixes masking, depth and width. | Level of each track per section; reference of the same genre |
| **7. Revise** | Names the weakest thing, changes it, keeps the better version. Once or twice, then stops. | Faults from the checker; the person's reaction |
| **8. The person** | Says nobody has listened, plays it, asks one specific question ("does the chorus lift enough?"). Their choices are saved as taste. | The only real judge |

**Where the evidence sits.** Theme reuse (4) and read-back (5) are proven in the narrow sense above. Hooks
(2) is inferred from writing. The order, with sound before arrangement, is inferred from how the floor
theme was made: its header states genre, tempo and a bar map before any note.

**The person's ear is worth most at step 2.** Choosing among three ten-second ideas costs half a minute and
steers everything after it; a verdict on a finished piece costs a rewrite. **[Inferred]**

## 5. (b) Feedback tools, ranked

| # | Tool | Verdict | Evidence |
| --- | --- | --- | --- |
| 1 | **Section report**: every track's ear-weighted level in every section, who leads, what enters and leaves at each boundary, whether a fill or lift is there, which parts share a register, spectrum per track | **Build** | The floor theme was mixed with such a script. Almost no global number predicts preference (De Man). Models read music far better as text than as audio: 93% against 80% on piano music ([PianoBench](https://arxiv.org/html/2611.03839v1)) |
| 2 | **Blind A/B player** for hooks, mixes and versions: equal loudness, random sides, choice and reason saved | **Build** | It asks the actual judge. About 150 rated clips gave a personal scorer 0.76 correlation in one study ([MuQ-Eval](https://arxiv.org/html/2603.22677)), so saved choices may be useful later |
| 3 | **Read-back**: `compose_song` lists facts by section; the agent answers its own brief as questions | **Build** (small) | Atelier: false "yes" from 93 to 22% |
| 4 | **Worked examples**: a few excellent songs in our format with notes on why they work, found by genre; the floor theme first | **Build** | Libretto: excerpts helped, theory lessons did not (8 cases, own tests) |
| 5 | **Reference profile**: the person drops in a track and gets tempo, sections, loudness curve, spectrum and width beside theirs, as differences and never a grade | **Build** after 1 | Engineers compare within the genre before processing ([Sound On Sound](https://www.soundonsound.com/techniques/mixing-essentials)) |
| 6 | **A hosted listener** (such as Gemini), opt-in, own key, asked neutral questions twice; answers are leads to verify | **Try** | A lighter Gemini found differences between *identical* files; a stronger one found real faults but was unreliable on tone ([agentic-mix-loop](https://github.com/saadkoker/agentic-mix-loop)) |
| 7 | **TuneJury's Apache audio head** as a "did this get much worse?" alarm | **Test before bundling** | 0.705 agreement with human pairs, but changing only the sound set reshuffled its ranking ([paper](https://arxiv.org/html/2606.17006)) |
| 8 | **Audiobox** | **Do not bundle** | §2. Also blind to a +10 dB shelf at 5 kHz (agentic-mix-loop) |

Tools 1 to 5 need no model. Any later scorer should first pass the damage test in §2, which works as a
cheap entrance exam.

### Licences and sizes, checked at the source

| Model | Code / weights | Size, runtime | Weak points |
| --- | --- | --- | --- |
| [Audiobox Aesthetics](https://github.com/facebookresearch/audiobox-aesthetics) | CC-BY-4.0 | 415 MB; [ONNX int8](https://huggingface.co/Microck/audiobox-aesthetics-onnx) 133 MB, runs in Node (5 s of CPU per 10 s) | Pairwise agreement 64 to 74% depending on set ([CMI-RewardBench](https://arxiv.org/html/2603.00610)); deaf to wrong notes |
| TuneJury audio head | Apache-2.0 for `A1_clap_audio_only.pt`; other heads CC-BY-NC | 4.9 MB plus a CLAP encoder; no ONNX found | Near chance (0.54) on newer generators; equal lengths only |
| [CLAP music](https://huggingface.co/laion/larger_clap_music) | Code CC0; weights Apache-2.0 | 776 MB; ONNX audio part 277 MB | Finds "sounds like X", not quality: r = 0.05 with people on synthetic audio ([Amuse](https://arxiv.org/pdf/2412.18940)) |
| [SongEval](https://github.com/ASLP-lab/SongEval) | CC-BY-NC-SA | 786 MB ONNX | **Non-commercial**; made for songs with vocals |
| [MuQ-Eval](https://github.com/dgtql/MuQ-Eval) | MIT head, CC-BY-NC encoder | 1.3 GB | **Non-commercial** in practice; hardly notices pitch or tempo damage |
| CMI-RM | CC-BY-NC-4.0 | 2.8 GB | **Non-commercial** |
| Qwen3-Omni / MiMo-Audio-7B | Apache-2.0 / MIT | about 70 / 15 GB | Too large; open models scored at most 6 points above a no-music control (PianoBench) |
| [Beat This!](https://huggingface.co/musetric/beat-this-onnx) | MIT | 191 MB ONNX | Useful only for imported references; our songs know their beats |
| essentia.js / madmom models / matchering | AGPL-3.0 / CC-BY-NC-SA / GPL-3.0 | | Do not bundle |

Gemini mixes audio to **one channel at 16 kbit/s** ([docs](https://ai.google.dev/gemini-api/docs/audio)), so it
cannot judge stereo or air. On the free tier, what is sent may be used to improve Google's products and be read by people
([terms](https://ai.google.dev/gemini-api/terms)): the person must be told. Claude takes no audio.

## 6. The craft, in a form an agent can act on

The full version is the `music-craft` text in §8. Here are its sources.

| Topic | Principle | Source |
| --- | --- | --- |
| Opening | The first two measures get special care; the intro tells you where you are | [Kondo and Yokota](https://www.nintendo.co.uk/Iwata-Asks/Iwata-Asks-Super-Mario-All-Stars/Vol-1-Super-Mario-History-Soundtrack-CD/3-Music-Follows-Function/3-Music-Follows-Function-219931.html) |
| Theme | One short signature returns whole, fragmented and disguised; a four-chord figure returns 14 times in one *Assassin's Creed* theme | [Phillips](https://gamedeveloper.com/audio/game-composers-and-the-importance-of-themes-repetition-in-game-music-pt-2-) |
| Loops | Tiring sets in after a few repeats: drop the tune on some passes, reorder parts, use silence | [Rethinking the audio loop](https://gamedeveloper.com/audio/rethinking-the-audio-loop-in-games) |
| Layers | Foreground, middle, background; octave doubling stays clear, too much doubling turns grey | [Open Music Theory](https://viva.pressbooks.pub/openmusictheory/chapter/core-principles-of-orchestration/)†, [Belkin](https://alanbelkinmusic.com/orchestration-basic-notions-pt-2/)† |
| Transitions | Stack several signals: fill, reversed cymbal, dropped drums, sweep | [MusicRadar](https://musicradar.com/tuition/tech/10-steps-to-more-effective-transitions-605656)† |
| Mix | Balance first, start in mono, clear lows from parts that don't need them, compare with a record | [Sound On Sound](https://www.soundonsound.com/techniques/mixing-essentials) |
| Rock | Two takes on opposite sides, less gain when doubling; a gated room on the snare | [ProSoundWeb](https://www.prosoundweb.com/in-the-studio-techniques-for-double-tracking-guitars/)†, [MusicRadar](https://www.musicradar.com/how-to/how-to-create-a-phil-collins-style-80s-gated-reverb-drum-sound)† |
| Chiptune | Few voices: changing pulse width, fast arpeggios as chords, a quieter late copy as echo | [LANDR](https://blog.landr.com/how-to-make-chiptune-music)†, [eMastered](https://emastered.com/blog/how-to-make-chiptune-music)† |
| Synthwave | Pulsing bass and arpeggio, light ducking, big snare against a dry kick | [EDMProd](https://www.edmprod.com/how-to-make-synthwave/)†, [Native Instruments](https://blog.native-instruments.com/synthwave/)† |
| Dance | 8-bar blocks; filters and a missing kick make tension | [Beat Kitchen](https://beatkitchen.io/guides/electronic-music/06-arrangement-and-energy/)†, [EDMProd](https://www.edmprod.com/ultimate-guide-build-ups/)† |
| Lo-fi | Sevenths, soft highs, loose drums, elements in and out every 4 to 8 bars | [Splice](https://splice.com/blog/how-to-make-lofi-music/)†, [Native Instruments](https://www.native-instruments.com/blogs/blog/lo-fi-hip-hop-beats)† |
| Combat, epic | Low ostinato and brass as threat, drums layered in over time, a theme for the villain | [Epic](https://www.gamedeveloper.com/audio/getting-making-game-music-that-fits---classic-genre-series---epic-music)†, [Boss](https://www.gamedeveloper.com/audio/getting-making-game-music-that-fits-classic-genre-series-boss-music)† |
| Horror | Dissonance with control; near-silence is stronger than silence | [Clusters](https://gamedeveloper.com/audio/composing-video-game-music-to-build-suspense-part-3-creepy-clusters)†, [Semi-silence](https://gamedeveloper.com/audio/composing-video-game-music-to-build-suspense-part-5-semi-silence)† |
| Jazz | Quarter-note bass mostly by step, swing from bass against ride | [Yamaha](https://hub.yamaha.com/guitars/bass/how-to-construct-walking-basslines)† |

### Sound effects

- **Layers with jobs:** transient, body, mechanism, tail; line up the attacks and treat the tail apart
  ([Splice](https://splice.com/blog/design-weapon-sound-video-games/)†,
  [Game Developer](https://gamedeveloper.com/audio/weapon-sound-design-for-sci-fi-shooters)†).
- **Several variants** of anything heard often, with small changes of pitch, timing and layer, not one
  sample shifted. Each weapon or character keeps its own signature.
- **Same process:** say what the thing is made of, how heavy and how far; make three different takes;
  compare envelope and spectrum with a real recording; let the person choose.
- **CLAP may help here more than in music. [Proven in one study]** [CTAG](https://ctag.media.mit.edu)† tuned a
  synthesizer towards a text prompt with CLAP and people recognised the results. Worth a separate test.
- Judge effects **inside a moment of play**: with the music, repeated ten times, beside the others.

## 7. Critical read of what we ship

### `guide.ts`: delete, change, add

| Now | Problem | Do |
| --- | --- | --- |
| "Fewer, well chosen instruments beat many" | Reads as "write thin". The floor has about 40 layers with few *roles* | Few roles at a time, as many layers as each role needs |
| Mood to mode and tempo tables, five progressions | The same few choices for every game | Start from a named genre and references |
| "(A A' B A'), mostly steps, one leap a phrase" | One melody type; no riffs, grooves, drones or textures | Describe hooks in general and what makes them stick |
| "0.6 in, 0.9 at the peak, 0.55 at the end" | A curve pasted on every phrase; the floor writes no velocities in its melodies | Accents that serve the phrase and style |
| Three drum patterns | They get copied | Describe groove by genre; look up a worked song |
| "45 to 100 s, 3 to 5 sections, no two with the same instruments. Start sparse, build" | Every song gets the same shape; an 80s menu theme starts big | Form comes from the function |
| "kick 0, snare -2, bass -3 ..." | Means nothing across instruments of different loudness, or across sections | Say who is in front in each section and read the levels |
| "fix every one that is not marked (idea)" | Sands off good tension (§2) | Fix faults; answer observations with "meant" or "change" |
| "Every loop lands near -16 LUFS" | The engine does it | Delete |
| Nothing on brief, reference, candidates, own sounds, transitions, answers, read-back, revising | One-pass composing | Add (§8) |

**Keep:** the format, the example, instrument lists, playing, layers, stingers, and "say plainly that no one has
listened". The example should show an instrument built for the song and a fill, since examples teach more
than advice. **[Inferred]**

### `check.ts` and `critique.ts`

- **Split faults from observations.** Faults: clipping, silence, a click at the seam, a track nobody can
  hear, a missing part. Everything musical is an observation: "F# against G for a beat in bar 23. Meant?"
- **Remove "it sounds like a mistake"** and the velocity numbers in the fix text. Skip unpitched instruments.
- **"Nothing measurable to fix"** reads as "done". Say "No faults found. This says nothing about whether it is good."
- **Say what is missing today:** nothing changes at a boundary, the hook never returns, a section without a clear
  lead, no instrument made for this song, a mix much thicker or duller than a same-genre reference.
- `unbalanced` repeats the fixed level table; `no-sidechain` suggests pumping to every song with a kick.
  Remove both.

### The engine: what the floor theme needs and songs cannot do

Read from `format.ts`, `compile.ts` and `engine/music/index.ts`. M7a will find more.

1. **Groups.** A track always goes dry to the mix; sends only add to it, so two guitars cannot simply share one
   amp, or drums one compressor. I found a trick that works: track gain -60 with a send of +60 into an own bus. It
   makes the sliders meaningless for the person. *Most important.*
2. **Level, pan and effects per section or bar.** Track gain is one number. A `gain` effect with
   `points` works (I moved a section by 11 dB), but its times are seconds from the start of the song, so changing the
   tempo or the order of sections breaks it, and the person cannot see it. Velocity also works but changes the tone.
3. **An intro that plays once**, then a loop start. Today the whole song loops.
4. **Bends, slides and vibrato on chosen notes.** Only a mono glide for a whole instrument.
5. **More than 32 tracks.** The theme has about 40 layers; groups make this matter less.
6. **Draft songs** that stay off the Sounds page until chosen, for step 2.

## 8. (c) Proposed text

**Where it belongs.** Shared instructions: at most one line ("Music and effects: read the `music` or `sound`
topic first; no one has heard it until the person has"). `engine_reference("music")` keeps the format and gets
the process below (2,763 characters for the 2,408 it replaces). A **new on-demand topic `music-craft`** holds the craft (6,669).

Everything below uses only what the engine can do today, except the line marked ⟨needs …⟩. Marked lines change when that
part is built.

### 8.1 In `music`: replaces "Writing something good" and "Judging it without hearing it"

```markdown
### How to write one

A song is good when someone wants to hear it again, not when the checks are quiet. You can't hear it, so
work in steps and let facts and the user stand in for your ears. Adapt or skip steps when the piece is small
or you know better. Craft by genre, sounds and mixing: engine_reference("music-craft").

1. Brief. What is the player doing while it plays, and what should they feel? Name a genre and era
   ("80s arena rock", "SNES forest level", "Nordic folk with drones") and two or three records or
   scores you know as reference for sound and form; never copy their tune. Decide what makes this song
   recognisable within two bars. Write a bar map: for each section its harmony, who leads, what is
   new, and how it hands over to the next.
2. Hooks. Sketch at least three ideas of 4 to 8 bars that differ in rhythm, shape, harmony and groove, one
   of them not your first instinct. Tune or riff, bass and beat are enough. Let the user choose when
   they are there; otherwise pick the one that fits the brief and is hardest to mistake for another
   song. Remove the sketches you don't use.
3. Sound. Decide which two or three sounds carry the genre and make those yours: your own
   `instruments`, or a built-in one with effects. Check them alone before arranging.
4. Arrange. Develop the hook instead of adding new ones: whole, in pieces, in the bass, answered by another
   part, with a new ending. Give each section one clear lead. Every return brings something new, and
   each new section is announced.
5. Read it back. Put the brief aside and describe the song from its notes alone: what is heard in
   each section, what happens in the last bar before each change, where the hook returns. Then
   compare with the brief. Plans often don't make it into the notes; write in what is missing.
6. Mix. Decide who is in front, beside and behind in each section, then set gains, room and
   filters to make that true. ⟨needs the section report: read each track's level per section⟩
7. Revise. Name the weakest thing, change that, and keep the earlier version if it isn't clearly better.
   One or two rounds, then stop.
8. Say plainly that no one has listened yet, and ask the user one specific question about it ("does the
   chorus lift enough?"). Their ear decides over every rule here.

### Reading the answer of compose_song

Faults (clipping, silence, a click at the loop, a part nobody can hear) are to be fixed. Everything
else is an observation: a clash, a leap, a repeated bar or a long line can be the best thing in the song.
Decide whether you meant it and leave it if you did. Numbers are for finding surprises and for
comparing with a reference of the same genre, not for reaching a target. No faults doesn't mean good.
```

### 8.2 New topic `music-craft`

````markdown
## Music craft

General principles first, then genres as starting points. Break any of it for a reason.

### Hooks
- A hook can be a tune, riff, bass line, rhythm, chord change or sound. Test: could someone hum or tap
  it after one hearing, and tell it from another game's?
- Rhythm makes it recognisable more than pitch. Give it one odd feature: a held note, a gap, an early
  entry, an unusual leap. Familiar outline, unexpected detail.
- Set up an expectation, then bend it: same start, different end; a chord held too long; a missing beat.
- Leave space. Another part can answer in the gaps.

### Arrangement
- Think in roles, not instruments: lead, answer, harmony, bass, beat, texture. Two or three roles hold the
  attention at once. One role can be many layers: a chorus lead may be brass, synth and an octave.
- Double for a reason: an octave adds size and stays clear, unison thickens and blurs, thirds or sixths
  sweeten. Everything doubling everything is grey.
- Contrast needs a "less": thin, dark, narrow or half-time before the big part. Change how a part is
  played, not only whether it plays: ringing chords, then muted eighths, then wide open.
- Transitions: use one or more in the last one or two bars, and mark the first beat of the new section.
  Fill (toms, snare), riser or reversed swell, drums out for a beat, bass run into the new root, a pickup
  into the tune, a held chord that wants to resolve; then a crash, a low hit or a sudden drop to quiet.
- Groove is the relation of kick, bass and the off-beats. Write accents, ghost notes and pushes on purpose;
  random timing is not feel. Machine-tight is right for much electronic and chip music.

### Loops for games
- It is heard for minutes. Let the lead rest for whole sections, keep the busiest part short, vary the
  second pass, and let the end pull back into the start.
- Leave room for effects and speech: not everything at 1 to 4 kHz all the time.
- Under play, a groove or texture can outlast a tune. A title screen can be a showpiece and start big.

### Building sounds
- Two takes, not one wide one: two tracks with the same part, slightly different instruments (detune, tone),
  pan -0.8 and 0.8, `humanize: {"timing": 9}`. Use less drive than for one.
- Size comes from layers with different jobs: attack, body, air. Take away from each what another has.
- Effects may go on a layer, instrument, track, bus or the master. Times in a layer count from each note,
  so a held note can open a filter or swell over bars.
```json
"instruments": {
  "gated-kit": { "type": "kit", "pieces": { "snare": { "length": 0.45, "layers": [
    { "source": { "type": "noise", "color": "white" }, "amp": { "attack": 0.001, "decay": 0.09, "sustain": 0 } },
    { "source": { "type": "osc", "wave": "triangle", "freq": 190, "pitch": { "from": 7, "to": 0, "time": 0.03 } },
      "amp": { "attack": 0.001, "decay": 0.12, "sustain": 0 } },
    { "source": { "type": "noise", "color": "pink" }, "gain": -7,
      "amp": { "points": [[0, 0], [0.012, 1], [0.2, 0.7], [0.225, 0]] } } ] } } },
  "riser": { "type": "synth", "layers": [{ "source": { "type": "noise", "color": "white" },
    "amp": { "points": [[0, 0], [1.8, 1]] },
    "effects": [{ "type": "filter", "mode": "bandpass", "q": 1.5,
      "freq": { "from": 400, "to": 7000, "time": 1.8, "curve": "log" } }] }] } }
```
  The third snare layer is a burst of room that stops dead. The riser is one held note that ends
  where the new section begins (1.8 s is one bar at 132 BPM).

### Mix
- Balance first, with everything playing, section by section. The lead of the section should be easy to
  follow; if it isn't, lower or thin what covers it before raising it.
- Masking: two parts in the same octave at the same time fight. Move one an octave, change its rhythm, or cut
  its band. Clear the lows from everything but kick and bass; watch 250 to 500 Hz when many parts add up.
- Depth: near is dry, bright and louder; far is wetter, darker, quieter. Put instruments in one or two
  shared spaces, and time echoes to the tempo.
- Width: low parts and the lead in the middle, pairs and textures at the sides. It must hold in mono.
- Ducking, bus compression and drive are style choices: obvious in dance, subtle elsewhere.
- A lead that must step forward in one section: a part `velocity` above 1, or a track effect
  `{ "type": "gain", "gain": { "points": [[0, -4], [14.5, -4], [14.6, 0]] } }` (seconds from the start of the
  song: set it last, after tempo and order). ⟨replace when levels per section exist⟩
- Dull or thick next to a reference of the same genre? Fix the arrangement and sounds before the master.

### Genres: what identifies them, and the usual trap
- Arena rock, metal: a riff, paired guitars, big gated or roomy snare, harmony leads, fills into every
  section. Trap: one thin guitar and polite drums.
- Orchestral battle: a rhythmic low ostinato, brass for the theme, strings that move, drums that arrive
  in stages, harmony that shifts under a fixed pattern. Trap: everyone on block chords all the time.
- Adventure, folk: a singable line over drones or open fifths, one or two characterful solo players, hand
  percussion, dance rhythms. Trap: generic strings and flute.
- Exploration, ambient: slow change of colour, few events, long tails, one intention per area. Trap: a
  pad with nothing happening, or a tune that asks for attention.
- Cozy, lo-fi: sevenths and ninths, soft highs, late or loose drums, small instruments close up, parts in
  and out every 4 to 8 bars. Trap: the same four chords without a hook.
- Synthwave: pulsing bass, arpeggio, wide pads, big snare, simple lead with slides and echo. Trap: presets with
  no movement in filter or volume.
- House, techno, drum and bass: one strong loop that changes by filter, layers and removal in 8-bar
  blocks; tension by taking the kick or bass away. Trap: too many chords and melodies.
- Chiptune: three or four voices that do everything: fast arpeggios for chords, changing pulse width, a late
  quiet copy as echo, drums from noise and pitch drops. Trap: modern pads and reverb.
- Jazz, swing: walking bass mostly by step, ride pattern, short off-beat chords, call and response, a
  tune that leaves room. Trap: straight eighths and full chords on every beat.
- Horror: sounds without a clear source, close dissonance used sparingly, near-silence, irregular
  timing. Trap: constant loud clusters; after a minute they are wallpaper.
- Hybrids and genres not listed: name what each parent contributes (whose drums, whose harmony, whose
  sound) and let one lead.
- Stingers: one gesture, readable in half a second, in the key of the music around it.
````

I rendered the snare, riser and paired guitar examples in today's engine; they validate and play. I have
not heard them.

## 9. (d) A ten-minute listening test

**Question:** does the new process beat today's guide, for the owner, across genres?

**Material.** Eight briefs, fixed before anything is written: menu rock, cozy town, orchestral battle,
chiptune level, exploration, synthwave race, horror, jazz shop. For each, one song with today's guide (A) and
one with the new (B): same model, same settings, fresh session, same engine build. The first finished song
counts, no hand-picking; B's own choosing among hooks is part of B, but no person helps. If the engine
gains features, both sides get them, or the test measures the engine instead.

**Clips.** 20 s, starting 8 s before the loudest section, by the same rule for all, so each includes a
transition. Same loudness within 0.5 LU, same file format, short fades. A script names them, shuffles order
and sides, and hides the key.

**The session (about 9 minutes).** Ten pairs of 20 + 20 s with 12 s to answer. Headphones, free replay.

- 8 real pairs, one for each brief.
- 1 repeat of an earlier pair with the sides swapped: shows how steady the answers are.
- 1 control: a song against itself with the lead 9 dB too quiet. If the control is missed, clips are too short or
  the mood is wrong; do it again another day.

Per pair: **"Which would you rather have in your game?"** (must choose), *clearly* or *slightly*, and one
optional tag: tune, sound, arrangement, mix.

**Decision, fixed beforehand.** Only the 8 real pairs count.

| B wins | Chance if there is no difference | Decision |
| --- | --- | --- |
| 8 or 7 | 0.4% / 3.5% | Adopt |
| 6 | 14% | Promising: fix what the tags name, repeat with eight new briefs |
| 5 or fewer | 36% or more | No proof of gain: don't ship it on this evidence |

**The floor, afterwards and not blind** (the owner knows the theme): play B's rock song, then the title theme.
"As good or better? If not, what is missing?" Report it apart.

**Limits.** One listener and one song per side: it finds a large difference, not a small one, and says nothing
about the public. The same page works for effects: 12 pairs of 3 s clips in context take about three minutes.

## 10. What is uncertain

- Nobody has listened to anything in this report. All my comparisons are numbers and notes.
- No study tests this whole process with listeners on finished, mixed game music. The parts come from different
  tasks and models.
- The damage test used one scorer in compressed form, synth stand-ins and three songs.
- I could not test TuneJury's Apache head (its encoder exceeds the download limit) or any hosted listener.
- Genre notes are starting points from tutorials and general knowledge, mostly read as extracts (†).
- How much of the gap is the guide and how much the engine is open. M7a (rebuilding the theme in Foliage) answers
  that and should come before judging the new text.

## 11. Suggested order

1. M7a, with groups, levels per section and a one-time intro as the first suspects.
2. The new text (§8), the fault/observation split and the noise fix in the checker.
3. The section report and read-back facts in `compose_song`.
4. The blind player, first used for the test in §9.
5. The worked-song library, starting with the rebuilt theme.

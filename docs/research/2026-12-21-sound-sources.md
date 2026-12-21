# Sound sources: what Foliage should add to sound professional

Research for build plan item M7b, 2026-12-21. Nothing in the product changed. No model was run, nothing
was installed, and **nobody has listened to any of this**: quality below is other people's judgment or
a measurement, and says which.

How to read it: **[V]** = I read it at the primary source (licence file, model card, official terms), linked.
**[2nd]** = a search result or third party only. **[I]** = my inference. Effort: S, M, L as in `BUILD-PLAN.md`.

## In short

- The three gaps can be closed with free material that may be shipped: **a guitar recorded straight from
  the pickup, played through a neural amp**, a hard-hitting **rock drum kit**, and a **choir made from 20 real singers**.
- Raw free drum kits do **not** have punch by themselves. I measured the kicks of five: four have no more beater
  attack than the soft one Foliage has now, or far less. One (MuldjordKit) has about 13 dB more.
- **Sources alone will not reach the bar.** The Space Game 2 theme used no samples at all, only Web Audio code.
  Its strengths (instruments built for the song, double tracking, a gated snare, fills, a measured mix) are
  arrangement and mixing. Items 1, 3 and 5 give agents the means to do that; the guide must teach it.
- AI music generators are now good, but none gives what Foliage promises, music a person can edit note by note.
  Keep them optional. One is different: Magenta RealTime 2 can *play Foliage's own notes*.

## Shortlist, best first

| # | Adopt | Why, and what it makes possible | Licence | Size | Effort |
| --- | --- | --- | --- | --- | --- |
| 1 | **Guitar chain**: FreePats direct guitar + NAM amp engine + cabinet impulses | The biggest gap, and the heart of rock, metal, synthwave, funk, surf. One set of notes gives clean, crunch or high gain, and two takes panned left and right into one amp | Guitar CC0; engine MIT; cabinets CC BY 4.0; seven amps in an MIT repository (get written confirmation) | About 10–35 MB guitar (est.), 0.3 MB per amp, 4 MB cabinets | M |
| 2 | **Rock drum kit**: MuldjordKit, with Big Rusty Drums and Frankensnare | Punch: two kicks with 25 recorded hits each, two snares, four toms. The CC0 kits add brushes, mallets and dozens of snares | CC BY 4.0 with a required credit; the other two CC0 | About 5–15 MB (est.) from 157 / 589 / 328 MB | S–M |
| 3 | **Airwindows** as one WebAssembly file, plus a convolution reverb | A mix that sounds finished: console, tape, saturation, compressors, limiters, plates. Hundreds of effects under one interface | MIT | A few MB (est.) | M |
| 4 | **epic-choir** | Real "ah / oh / oo / ee / eh" sections, four voices, three loudness levels. Boss fights, fantasy, hymns, horror | CC BY 4.0, credit needed | About 15–20 MB (est.) from 740 MB; download on demand | S |
| 5 | **Faust** as the language for new instruments and effects | An agent writes an instrument in about 20 lines and gets fast, exact audio offline. Physical models of strings, winds, voices, and DX7-style FM are in its library | Compiler LGPL 2.1; what it generates is free of that | About 7 MB (compiler 3.8 MB, library 3 MB) | M |
| 6 | **Electronic pack**: TR-808 set, AKWF waveforms, FreePats synths, Karoryfer basses | Hip-hop, trap, house, synthwave, chiptune: real 808 at many knob settings, thousands of wavetable cycles, picked and slapped basses | All CC0 | Under 15 MB for a good choice (est.) | S |
| 7 | **AI sound effects, optional download**: MOSS-SoundEffect v2, or Stable Audio 3 Small SFX, through audio.cpp | Creatures, weather, machines, crowds: what synthesis does worst. Results are plain files, so swapping works as it does today | Engine Apache 2.0; MOSS weights Apache 2.0; Stability weights Community License | Engine 40–90 MB (CPU, Vulkan), model 1–4 GB | M |
| 8 | **Experiment: Magenta RealTime 2 as a player of Foliage's notes** | Notes stay editable; the model supplies the performance. If it works, every genre gains at once | Code Apache 2.0, weights CC BY 4.0; Google claims no rights in the output | 1.3 GB (small), 3.7 GB (base) | S to try, M to ship |

Do 1, 2 and 3 first, together: they are what an 80s arena rock theme needs. Then let the owner compare by ear.

**Credits have to be automatic.** Items 1, 2, 4 and 8 need a credit in the *finished game*, not only in Foliage.
Foliage should note which sources a song used, write `CREDITS` into every export, and show it on the Sounds page.
A person who wants no credits needs a "CC0 only" switch that hides those instruments.

## Do not use

| What | Reason |
| --- | --- |
| **SuperCollider** (GPL 3), **SuperSonic**, its WebAssembly port (AGPL 3), **Strudel** (AGPL 3) | Would put the whole app, or a game that contains them, under GPL/AGPL. See "What the licences demand" |
| **Surge XT, Vital, Dexed, Helm, Dragonfly Reverb, ChowTape, Matchering, Guitarix** (all GPL), **ZL Equalizer** (AGPL) | Same. Vital also forbids redistributing its presets [V] |
| **YuE2, MusicGen, AudioGen, MMAudio, Woosh** | Weights are non-commercial (CC BY-NC 4.0) |
| **TangoFlux** | Its own licence says "non-commercial, research-only" [V] |
| **HunyuanVideo-Foley** | Licence does not apply in the EU, the UK or South Korea [V] |
| **ACE-Step's "Lego" mode for stems** | [One careful report](https://github.com/ACE-Music/ACE-Step-1.5/issues/1375): 1 good take in 10 on a dense mix, and not in time. Another user gets good results, mostly with extra training |
| **Bundled TONE3000 amps** | The terms forbid preloading or bundling the catalogue without written permission, and a company's product needs an agreement [V] |
| **pelennor2170/NAM_models** | Amp captures under GPL 3 |
| **EchoThief, Voxengo impulses** | EchoThief: commercial use needs a licence. Voxengo: unaltered full copies only, and no profit from distribution |
| **GeneralUser GS in the installer** | Its author "cannot be 100% sure" where all samples came from [V]. MuseScore General (MIT) is the clean General MIDI set if one is ever needed |
| **Samples of digital drum machines** (LinnDrum, TR-707, 909 cymbals, DR-5, RX5), including `MckSamplePacks` and `fluid-music/open-drums` | Those machines play back their maker's recordings, which an uploader cannot give away [I]. `open-drums` has no licence at all [V]. The 808 is a synthesizer, so it does not have this problem |
| **Suno, Udio** as a built-in route | A Munich court ruled against Suno on 31 July 2026. Suno limits commercial use to counted downloads on paid plans [V]; Udio reportedly has downloads off [2nd] |
| **Freesound without a filter** | Each sound has its own licence, some non-commercial. CC0 only, checked per file |

---

## 1. Instruments that can be shipped

Sizes are the repository's, before trimming. Foliage's 33 instruments shrank to 10.9 MB; the same `prepare.mjs`
treatment applies to all of these.

### Guitar

| Library | Licence | Size | What it is |
| --- | --- | --- | --- |
| [FreePats electric guitar, direct](https://github.com/freepats/electric-guitar-FSBS-direct) | CC0 [V] | 122 files, 330 MB | Fender-type guitar straight into the interface, "not expected to be used stand-alone" but through an amp. C2 to C#6, two loudness levels for most notes, up to 4 takes each |
| The same through an amp: [dist1](https://github.com/freepats/electric-guitar-FSBS-dist1), [dist2](https://github.com/freepats/electric-guitar-FSBS-dist2), [clean](https://github.com/freepats/electric-guitar-FSBS-clean), [jazz](https://github.com/freepats/electric-guitar-FSBS-jazz) | CC0 | 65–299 MB | Ready-made tones. A quick first step before the amp engine exists |
| [Black And Green Guitars](https://github.com/sfzinstruments/karoryfer.black-and-green-guitars) | CC0 [V] | 1,776 files, 578 MB | Two hollow bodies: normal, staccato (4 takes), hammer-ons, behind-the-bridge, feedback, release noises |
| [Shinyguitar](https://github.com/sfzinstruments/karoryfer.shinyguitar) | CC0 | 846 files, 459 MB | Archtop, microphone and pickup recorded apart, 4 loudness levels, muted string noises |
| [Emilyguitar](https://github.com/sfzinstruments/karoryfer.emilyguitar), [Spanish classical guitar](https://github.com/freepats/spanish-classical-guitar), [ukulele](https://github.com/freepats/ukulele1), [ganjo](https://github.com/sfzinstruments/ganjo) | CC0 | 98, 5, 2, 22 MB | Other plucked instruments |

Measured on two FreePats notes: 48 kHz, 24-bit, peak at full scale, E2 rings for 31 s with a tail 105 dB below the
peak. That low noise matters, because a high-gain amp lifts noise as much as notes.

Three things to know:

- **Play notes separately, distort them together.** Chords and both strings of a power chord must be summed *before*
  the amp; that is what makes a power chord growl. So the amp belongs to the track, not to the note. The dist1/dist2
  sets cannot do this.
- **Four takes per note make true double tracking**: a different take on each side, not a copied and delayed one.
- **No pitched CC0 palm mute was found.** The "mutes" in Shinyguitar are string noise. Shape one from a picked note
  (fast decay, falling low-pass) before the amp, or record a set. This is the most important missing articulation for metal.

Store the direct guitar at a high bitrate or lossless: gain will also lift what a codec leaves behind [I].

### Bass

Karoryfer's are CC0: [Black And Blue Basses](https://github.com/sfzinstruments/karoryfer.black-and-blue-basses)
(two bass guitars, staccato, ghost notes, 4 takes; 2,208 files, 1.1 GB), and Growlybass, Meatbass, Swagbass,
Fashionbass, Pastabass (137–301 MB each). FreePats' [electric bass YR](https://github.com/freepats/electric-bass-YR)
is 5 MB. Pick one finger and one pick bass.

### Drum kits

| Kit | Licence | Size | Notes |
| --- | --- | --- | --- |
| [MuldjordKit, FreePats version](https://github.com/freepats/muldjordkit) | CC BY 4.0 [V] | 157 MB | Recorded by a band's own drummer; stereo mix; two kicks, two snares, four toms, cymbals. Since 2021 it asks for the text "Drum samples provided by DrumGizmo.org" in the credits [V] |
| [DRSKit](https://github.com/sfzinstruments/DrumGizmo.DRSKit) | CC BY 4.0 | 718 MB | Several microphones, brushes |
| [Big Rusty Drums](https://github.com/sfzinstruments/karoryfer.big-rusty-drums) | CC0 | 589 MB | 24" kick at 14 levels, 4 takes, close and overhead microphones apart. "Rough", by its maker. Sold for $39 until 2023 [2nd] |
| [Frankensnare](https://github.com/sfzinstruments/karoryfer.frankensnare) | CC0 | 328 MB | Many snares, each with top, bottom and overhead: material for the gated snare |
| [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) | CC0 | 1.2 GB | Modern jazz kit, six microphones, rimshots, rolls. Good for jazz and funk |
| Swirly, Unruly, Gogodze Phu Vol II | CC0 | 0.8, 0.6, 0.1 GB | Character kits |

**Is there punch? Measured** on one loud hit each, close microphone, first 0.35 s. "Beater" is energy at 2–8 kHz
against 40–120 Hz; higher means more attack.

| Kick | Lowest strong tone | Beater | Boxiness (200–500 Hz) |
| --- | --- | --- | --- |
| Foliage today (two takes) | 88 Hz | −28, −30 dB | −13, −14 dB |
| **MuldjordKit** | **49 Hz** | **−15 dB** | −17 dB |
| Big Rusty, loudest | 60 Hz | −30 dB | −24 dB |
| DRSKit | 115 Hz | −30 dB | −9 dB |
| Swirly (marching kick, beater microphone) | 96 Hz | −46 dB | −16 dB |
| Virtuosity, kick microphone | 84 Hz | −49 dB | −22 dB |

One hit per kit is a hint, not a verdict. It does say that swapping in a famous free kit would not fix the soft kick.
For a CC0-only kit, use Big Rusty for the body, add a short synthesized click, then EQ and compress. Bake that
into the shipped samples.

### Choir and voices

- **[epic-choir](https://github.com/thepok/epic-choir)**, CC BY 4.0 [V]. Soprano, alto, tenor, bass; five vowels; three
  loudness levels; 600 stereo samples; 3 to 10 different singers in each. Made in October 2026 from the
  [VocalSet](https://zenodo.org/records/1442513) recordings (also CC BY 4.0 [V]). It says itself: no words, no bass below A2,
  close-miked, wants a hall. **Unproven:** one author, one star, built by an agent. Its demo (48 s) is what the owner should hear first.
- [272 Merry Orks](https://github.com/sfzinstruments/karoryfer.272-merry-orks), CC0, 38 MB: shouted syllables. Useful for effects.
- [Legato vocal tutorial](https://github.com/sfzinstruments/legato_vocal_tutorial), CC0, 156 MB: one voice, "ah", real slides.
- No CC0 choir was found.

### Strings, brass, world instruments

- [Cello](https://github.com/sfzinstruments/karoryfer-bigcat.cello) 126 MB, [double bass](https://github.com/sfzinstruments/dsmolken.double-bass)
  252 MB, [String Cyborgs](https://github.com/sfzinstruments/karoryfer.string-cyborgs) 60 MB: all CC0.
- **[VCSL](https://github.com/sgossner/VCSL) has much that Foliage does not use yet**, and its licence is already cleared: Dan Tranh,
  balafon, three mbiras, darbuka, frame drum, congas, bongos, cajon, didgeridoo, harmonicas, strumstick, folk harp, psaltery,
  a TX81Z FM piano, anvil, gongs. **This is the cheapest gain in the whole report.**
- More CC0: [erhu](https://github.com/sfzinstruments/aliexpress-erhu), [lyre](https://github.com/sfzinstruments/cithara-barbarica),
  [zither](https://github.com/sfzinstruments/hungarian_zither), [bagpipe](https://github.com/freepats/bagpipe),
  [accordion](https://github.com/freepats/button-accordion-HN), [hang](https://github.com/freepats/hang-D-minor),
  [world percussion](https://github.com/freepats/world-percussion), saxes (Bear Sax, Weresax), War Tuba.
- Solo brass and solo strings with real legato remain a gap. Nothing free and shippable that I found solves it.

### Electronic

- [TR-808 set by Michael Fischer](https://github.com/tidalcycles/sounds-tr808-fischer), CC0 [V], 7 MB. The bass drum file I measured
  lasts only 0.25 s, so long 808 basses should be synthesized. That is easy: a sine with a pitch drop and saturation.
- [AKWF](https://github.com/KristofferKarlAxelEkstrand/AKWF-FREE), CC0: single-cycle waves. Take one format; the repository repeats them in many.
- [FreePats synths](https://github.com/freepats), CC0, 1–23 MB each: Lately Bass, synth brass, strings, FM pianos, pads, a pad choir.
- 909-style drums: synthesize the kick, snare and clap; do not ship sampled cymbals (see "Do not use").

A general SFZ player is not needed: Foliage converts at build time. If users should load their own SFZ files,
[sfizz](https://github.com/sfztools/sfizz) is BSD-2. For SoundFonts, [spessasynth_core](https://github.com/spessasus/spessasynth_core)
is Apache 2.0 and plain JavaScript.

## 2. Synthesis

### What the licences demand

Foliage's own `package.json` says MIT.

- **GPL 3**: a work based on it must be licensed "as a whole" under the GPL when it is given to anyone [V, section 5c]. If Foliage links a
  GPL synth, everyone gets Foliage under the GPL, and nobody could ship a closed version. If the synth's code went
  into an exported game, the *user's game* would be bound too. A separate program that is only started and given files is normally a mere
  "aggregate" [I, from section 5; gnu.org's FAQ could not be read]. That is how Blender is used. It would work for
  SuperCollider, but nothing here needs it.
- **AGPL 3**: all of that, and a modified version that people use over a network must offer them its source [V, section 13].
  Web exports make this worse.
- **LGPL 2.1**: may be used by an app under any licence, if the user can replace the library, reverse engineering for that purpose is
  allowed, and a notice, the licence and the library's source are supplied [V, section 6]. In Electron: keep it as its own
  file outside the packed archive.

### Options

| Technology | Licence | Verdict |
| --- | --- | --- |
| **[Faust](https://github.com/grame-cncm/faust)**, [faustwasm](https://github.com/grame-cncm/faustwasm) 0.25.1 (13 Dec 2026) | LGPL 2.1 [V]. The licence ["doesn't apply to the code generated by the compiler"](https://faustdoc.grame.fr/manual/faq/) [V] | **Adopt.** Written in TypeScript, runs in Node, supports offline rendering [V] |
| [Csound](https://github.com/csound/csound), [@csound/browser](https://www.npmjs.com/package/@csound/browser) 7.0 | LGPL 2.1 (repository); npm says Apache 2.0 | Good, but older syntax, 11 MB, and overlaps with Faust. Second choice |
| [Elementary Audio](https://github.com/elemaudio/elementary) | MIT [V] | Pure JavaScript with an offline renderer. Last npm release December 2024. A fallback if Faust proves hard for agents |
| [Tone.js](https://github.com/Tonejs/Tone.js) | MIT | For live Web Audio in a browser. No use in a Node worker |
| [node-web-audio-api](https://github.com/ircam-ismm/node-web-audio-api) | BSD-3 [V], 47 MB | **Worth a look for another reason:** it runs Web Audio code offline, so an agent could write the kind of code that made the Space Game 2 theme, and Foliage could render it as a track |
| [Mutable Instruments](https://github.com/pichenettes/eurorack) (Plaits, Rings, Clouds) | MIT for the STM32 modules [V]; the AVR ones are GPL | Excellent macro oscillators and resonators, C++. Later |
| [STK](https://github.com/thestk/stk), [DaisySP](https://github.com/daisyaudio/DaisySP) | MIT-style, MIT [V] | Physical models and building blocks. Faust covers most of it |
| [music-synthesizer-for-android](https://github.com/google/music-synthesizer-for-android) | Apache 2.0 | The DX7 engine that Dexed grew from, without Dexed's GPL. Only if exact DX7 patches are wanted; do not ship Yamaha's factory patches [I] |
| [Sonvalt](https://github.com/flaviozantut/sonvalt), [FunDSP](https://github.com/SamiPerttu/fundsp) | MIT, Apache 2.0/MIT | A tiny wavetable synth; a Rust library. Read for ideas |

**A trap in Faust:** its library is not under one licence. Most is permissive ("STK-4.3", MIT, or LGPL with an exception that lets you
choose), but some *functions* are GPL 3: `vital_rev` in `reverbs.lib` and `peak_expansion_gain_mono_db` in `compressors.lib`. `hysteresis.lib` is LGPL without the
exception, `tonestacks.lib` mentions LGPL, and `tubes.lib` comes from Guitarix, a GPL project, and states no licence [all V]. Foliage must read the licence data Faust carries for
each function and refuse those, or ship a filtered library.

**How it stays editable:** a Faust instrument declares its sliders. Those become Foliage's instrument controls without extra work, so an
agent's custom synth is still something a person can turn knobs on.

## 3. Guitar amps, rooms and mastering

### Neural Amp Modeler (NAM)

- **Engine: clean.** [NeuralAmpModelerCore](https://github.com/sdatkinson/NeuralAmpModelerCore) MIT, [neural-amp-modeler-wasm](https://github.com/tone-3000/nam-wasm)
  4.1.0 MIT (0.5 MB), [nam-a2-engine](https://github.com/tone-3000/nam-a2-engine) MIT: plain C, no dependencies, made to compile to WebAssembly.
  The npm package is built around Web Audio nodes, so for the render worker, compile the C engine itself.
- **Speed: fine.** Published numbers for a 2018 Intel i5: about 0.23 µs per sample for the small model with SSE2 and 1.4 µs for the full one
  [V]. For a 3-minute track that is roughly 2 s or 12 s [I]; WebAssembly will be somewhat slower.
- **Amps: the unclear part.** `nam-wasm` contains seven: Marshall JCM800, boosted EVH 5153, Fender Deluxe, Vox AC10, Dumble, Roland JC-120,
  Ampeg V-2, 0.3 MB each. The README calls them "open-source content to build and test with", the repository is MIT, and the files name TONE3000
  as the maker [V]. I conclude they may be shipped [I]. **Ask TONE3000 to confirm in writing.** Do not use the brand names in the interface: "British crunch", "Modern high gain".
- **The safe way out:** make captures of amps nobody else owns: a simulated circuit, or the owner's own amp with NAM's MIT trainer.
- A user may load a `.nam` file of their own at any time. A TONE3000 search inside Foliage is possible through their API, with their sign-in and branding.

### Cabinets and rooms

| Source | Licence | Notes |
| --- | --- | --- |
| [Darwin's Cat cabinets](https://darwinscat.com/sound-utils/cabinet-ir-utility) | CC BY 4.0 [V] | 69 impulses in 3.7 MB, 23 of them 4x12, by style. *Calculated* by a physical model, not recorded |
| `nam-wasm` impulses | MIT repository | Four cabinets, a plate, a spring. Origin of the recordings not stated |
| [Conner's IR Library](https://github.com/itsmusician/IR-Library) | MIT [V] | 738 impulses, about 1 GB: rooms, gear, objects. Pick 10–15 |
| [Canyon Soundings](https://www.kvraudio.com/product/canyon-soundings-by-cthonophonic) | CC0 [2nd] | Outdoor spaces, 2026 |
| [Reverb.js](https://github.com/andigamesandmusic/Reverb.js) | Code CC0; most impulses have their own licences [2nd] | Not as a set |
| OpenAIR (University of York) | **Not verified**, site unreachable | Licence differs per room |

Foliage can also make its own rooms and gated reverbs with an algorithm, free of any licence. The 80s snare needs
exactly that: a dense room cut off by a gate.

### Saturation, tape, compression, mastering

**[Airwindows](https://github.com/airwindows/airwindows)** is MIT, and [airwin2rack](https://github.com/baconpaul/airwin2rack) packs all of it into one C++ library with one
interface. Its README says the library part is "fine to use in closed source code"; only its plugin and Rack builds bring in GPL [V].
Compile that library part with Emscripten once and ship the `.wasm`. Curate about 15 for the guide, each with a plain name;
leave the rest reachable.

Mastering: Foliage already measures loudness. What is missing is a **true-peak limiter with look-ahead** and light **bus compression**; both
are small enough to write in TypeScript or Faust. "Match this reference track" is a good feature idea; Matchering is GPL,
so it would have to be written anew.

## 4. AI generation, as an optional extra

### The rule I suggest

Foliage never bundles weights. It offers a download, shows the licence in plain words before it starts, and marks each generated
file as AI-made in `sounds.json`. That mark matters: **Steam asks** developers to describe content that "is created with the help of AI tools"
and ships with the game, and names sound [V, [content survey](https://partner.steamgames.com/doc/gettingstarted/contentsurvey)]. Foliage's composed songs come from an AI agent too, so
the same question applies to them.

### Open weights, December 2026

| Model | Code / **weights** | Commercial use of output | Needs, speed | Editable? | Training data |
| --- | --- | --- | --- | --- | --- |
| **[Magenta RealTime 2](https://huggingface.co/google/magenta-realtime-2)** (May 2026) | Apache 2.0 / **CC BY 4.0** [V] | Yes; Google claims no rights | 230M or 2.4B; real-time on Apple Silicon; offline on NVIDIA; audio.cpp has CUDA, Vulkan, CPU | **Follows notes**, text style, drums on/off. No loudness per note [2nd]. Instrumental | "71k hours of stock music"; licence of it not stated |
| [Magenta RealTime 3](https://huggingface.co/google/magenta-realtime-3) (Dec 2026) | Same [V] | Same | 2.3B | Plays bass, drums or "other" **along with a given track** | Same |
| **[ACE Music V1 Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash)** (11 Dec 2026) | Apache 2.0 / **own community licence** [V] | Yes, below $500,000 yearly revenue | From 8 GB VRAM, 13 GB disk. 3-minute song: 24 s on RTX 5090, 103 s on an 8 GB laptop RTX 5060 [maker's numbers] | Melody and chords as an ABC score; redo from a point; splits into stems and MIDI afterwards. Has an HTTP service and an agent skill | **Not stated anywhere I looked** |
| [ACE-Step 1.5](https://github.com/ACE-Music/ACE-Step-1.5) (Jan–Apr 2026) | MIT / **MIT** [V] | Yes | From under 4 GB; XL 12–20 GB. [C++ version](https://github.com/ServeurpersoCom/acestep.cpp) without Python, MIT | Repaint a part, covers. Lego stems unreliable | Card says licensed, royalty-free and synthetic [V as a claim] |
| [Stable Audio 3](https://github.com/Stability-AI/stable-audio-3) Medium, Small Music (May 2026) | MIT / **Community License** [V] | Yes, below $1M yearly revenue | Medium 5–6.5 GB VRAM, CUDA. Small 1.7–2.4 GB, or CPU: 30 s of sound in under 2 s on a Mac [V] | Replace or extend a section; audio to audio. No notes, no stems | Licensed AudioSparx + CC Freesound, by Stability's account [2nd] |
| [MiniMax Music 3](https://huggingface.co/MiniMaxAI/MiniMax-Music3) (Aug 2026) | **Own licence** [V] | Yes; show the name in the product; ask above $20M | 8 GB at the least, 20–24 GB advised [2nd]; 32 kHz sound | No | Not stated |
| [HeartMuLa 3B](https://huggingface.co/HeartMuLa/HeartMuLa-oss-3B) (Jan 2026) | **Apache 2.0** [V] | Yes | 15.8 GB of files | Lyrics and tags | Not stated |
| [DiffRhythm 2](https://huggingface.co/ASLP-lab/DiffRhythm2) (Oct 2025) | **Apache 2.0** (tag) | Yes | 5.1 GB of files | No | Not checked |
| [YuE2](https://huggingface.co/m-a-p/YuE2-3B) (Sept 2026) | **CC BY-NC 4.0** [V] | No | — | Editable scores | — |

**Effects**

| Model | Weights | Notes |
| --- | --- | --- |
| [MOSS-SoundEffect v2](https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect-v2.0) (May 2026) | **Apache 2.0** [V] | 1.3B, 48 kHz, up to 30 s. No sign-in to download. Training data not described on its card. No independent quality test found |
| Stable Audio 3 Small SFX (May 2026) | Community License | 433M, no GPU needed, 44.1 kHz stereo, up to 120 s. The download needs a Hugging Face account that accepted the terms, and commercial users must register with Stability |

MOSS is simpler for a public app. Stability's is lighter and says more about its data. Offer both and let ears decide.

**What independent listeners say.** The [Artificial Analysis blind votes](https://artificialanalysis.ai/music/leaderboard/instrumental) for instrumental
music, read today: Suno v6 1145, Mureka V9.6 1144, Lyria 3.5 1069, Eleven Music v2 1009, MiniMax Music 3 1000, **Stable Audio 3 Medium 989, Small 941**, MusicGen 861.
The best open models on that list are clearly behind the best hosted ones. ACE Music Flash is **not** on it: its maker's "first place" is for the larger hosted model.
Reviewers of Flash report a faint hiss and thinner highs ([Sunofix](https://sunofix.app/blog/ace-music-v1-flash-review/), a site that sells clean-up).

**Terms of Flash that would bind Foliage [V, [licence](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE)].** A product that uses the weights must show a clickable "ACE Music" link on the screen where people make or play music,
on its credits page and on its download page. A product whose main purpose is something else, "such as a game", needs no extra licence. The $500,000 limit
counts all revenue, for Foliage's maker and for each user. *Suggestion:* let Foliage talk to a copy the person installed
themselves, and ask the makers whether the link rule covers that.

### Why Magenta RealTime 2 deserves a day

It is the only one here that takes a piano roll as input, at 25 steps per second, together with a style such as "distorted electric guitar". Foliage could send each
track by itself with drums off, get a stem back, and keep the notes as the thing people edit. [audio.cpp](https://github.com/0xShug0/audio.cpp) (Apache 2.0) already offers that as
`pianoroll_file` [V] and has Windows and macOS builds. Reasons it may fail: 40 ms steps are coarse for fast playing; no loudness per note; the notes it
learned from were transcribed by a program; it may add instruments nobody asked for. I found no independent test. Try four tracks of a real song before planning anything.

### Hosted, paid, always optional

| Service | Facts |
| --- | --- |
| [ElevenLabs Music](https://elevenlabs.io/music-terms) [V, terms of 9 Oct 2026] | Every plan but the top enterprise one excludes "Studio Games". The free plan allows no downloads, and the cheaper paid plans are for individuals only. An "Indie Game" (under $500,000 from the game *and* under $1M a year from all games) is not excluded. A game that outgrows this has 60 days to change plan. Output may not go into a library for others. Prompts may not name artists or songs |
| ElevenLabs Sound Effects [V] | Allowed in games on plans with commercial use, combined with other material, not sold alone. Can make loops [2nd] |
| [Google Lyria](https://ai.google.dev/gemini-api/docs/pricing) [V] | Lyria 4 at $0.10 per song, Lyria 3.5 at $0.08. Terms for games not checked |
| Stable Audio 3 Large | API only [V] |

A person's own key would be stored by Foliage in the system's credential store. That is separate from the rule about Claude's credentials, but it is a decision for the owner.

### Rights

- **GEMA v Suno**, Munich Regional Court I, 31 July 2026 (42 O 763/25): training and outputs infringed, even though the training happened in the US
  ([Bristows](https://inquisitiveminds.bristows.com/post/102ngsl/gema-v-suno-munich-court-finds-ai-music-training-and-outputs-infringe-copyright)). A first-instance ruling that can be appealed [2nd].
  It makes undisclosed training data a real risk for anyone who sells a game in Europe [I].
- **US Copyright Office** (January 2025): purely AI-generated material is not protected; human arrangement and editing can be [2nd]. This favours Foliage's way: notes that a person edits are a
  better claim than a file from a prompt [I].

## How sure am I, and what is still open

- **Not heard.** Every quality judgment needs the owner's ear. Best first test: the Space Game 2 theme rebuilt with items 1 to 3.
- **Not read:** gnu.org (licence texts were read from GitHub's copies), OpenAIR, Pixabay, the Sonniss GDC bundle terms (blocked; secondary sources say no AI training and no redistribution of the
  sounds themselves, so don't bundle), the licences of the "Standard Guitar" and "Metal GTX" libraries, Tencent's SongGeneration (LeVo).
- **Not tested:** the NAM engine or Airwindows inside a Node worker, Faust written by an agent, any AI model on Windows.
- **Estimates:** trimmed sizes, and all speeds in WebAssembly.
- The Stable Audio 3 model cards need a sign-in. Its licence, code and speed table were read; the training-data numbers were not, only a summary of them.
- I am not a lawyer. Before release, have someone qualified check the credits, the LGPL arrangement and the amp captures.

# Real guitar and drums: sources, licences, measurements

Step 3 of `docs/design/2026-12-21-sound-system.md`, built and measured on 2026-12-21. Nobody has judged it by ear yet: the
numbers say where it differs, not that it sounds good. The listening page is in
`%LOCALAPPDATA%/Foliage/benchmarks/2026-12-21-sound/4-real-instruments/`.

## What ships, and the licence text that was read

| Set | Source and commit | Licence read at the source | Size (Opus) |
| --- | --- | --- | --- |
| `electric-guitar` | [freepats/electric-guitar-FSBS-direct](https://github.com/freepats/electric-guitar-FSBS-direct) `4c1d5460` | README and LICENSE: CC0 1.0 | 11.80 MB |
| `rock-kit` | [freepats/muldjordkit](https://github.com/freepats/muldjordkit) `719fe72b` | CC BY 4.0, Lars Muldjord; credit "Drum samples provided by DrumGizmo.org." | 2.41 MB |
| `garage-kit` | [karoryfer.big-rusty-drums](https://github.com/sfzinstruments/karoryfer.big-rusty-drums) `f07ce00d` | LICENSE: CC0 1.0 | 1.76 MB |

All recordings together: 26.9 MB, 16 MB more than before. The guitar is kept at a higher bit rate because an amp lifts what a
codec leaves out: through the three amps, coded against original differs by 0.12, 0.18 and 0.32 dB per band on average.

Looked at and not shipped:

- **Amp captures** (Neural Amp Modeler). The engine is MIT, but no capture had a licence of its own that clearly allows bundling.
  Two captures from the `tone-3000/nam-wasm` repository were used as measuring references on this PC only.
- **Darwin's Cat cabinets**: CC BY 4.0, but synthesized; ours does the same without a credit.
- **Conner's impulse library**: MIT, holds no guitar cabinets.
- **Frankensnare** (CC0, `9151c2d7`): not needed beside the two kits.

## The amp

`engine/dsp/amp.ts`: two to four tube stages with their own load lines (Koren's published 12AX7 model), the passive
tone network (Yeh and Smith), a power stage whose supply sags, four times oversampling, and a cabinet (closed 4x12 or open 2x12) made in code. Every string of a track goes through one amp.

Against the captures, same direct riff, third octaves after the same cabinet:

- **Crunch** against a JCM800 capture: within 1 to 3 dB from 63 Hz to 4 kHz.
- **High-gain** against a 5150 capture: within a few dB. Gain for a very quiet input: 63 against 64 dB.
- **Clean** is cleaner than the Deluxe Reverb capture on purpose.
- **Aliasing** below 6 kHz on the riff: clean -107, crunch -80, high-gain -53 dB.
- **Speed**: about 42 ms for each second of one channel.

## The drums against the kit Foliage had

| | `drum-kit` (before) | `rock-kit` | `garage-kit` |
| --- | --- | --- | --- |
| Kick, share between 2 and 8 kHz | -31 dB | -11 dB | -11 dB |
| Kick, first 10 ms, high against low | -24 dB | -7 dB | -11 dB |
| Kick, crest | 11.6 dB | 16.8 dB | 15.8 dB |
| Snare, time to fall 20 dB | 76 ms | 144 ms | 209 ms |
| Snare, share between 2 and 8 kHz | -14 dB | -11 dB | -10 dB |
| Toms, share between 2 and 8 kHz | -22 dB | -12 dB | -17 to -23 dB |

Cymbals were then raised by 2 to 2.5 dB: against the Space Game 2 theme both new songs were short above 8 kHz.

## Against the reference theme

Third octaves relative to 315 Hz to 2.5 kHz, everything at -18 LUFS. The theme with real guitar and drums stays within 3 dB of the
original in 22 of 24 bands. It is 4 to 5 dB short at 100 and 125 Hz, where the original's
kick sits.

## Speed and memory

A 66 second song with 12 instruments written as code, in the app:

| | Before | Now |
| --- | --- | --- |
| Peak private memory of the editor window | 3.2 to 3.5 GB | 2.3 to 2.5 GB |
| First check | 20 s | 21 to 24 s |
| Check after changing one gain | 9 s | 9 to 11 s |

Memory fell because the sandbox answers in 16 bits, the samples are widened only while a track is mixed, and a code track is
kept once instead of twice. **Speed did not improve.** Code takes about 10 of the 21 seconds and already runs side by side; the
rest is the render and the check, one after the other on one thread. That is the next place to look.

## Not solved

- Slides and bends move the pitch of one recorded note. A real slide also scrapes over the frets; that noise is missing.
- The guitar was recorded from C2 to C#6 at 19 pitches, two loudnesses, about three takes each. Notes between are moved.
- Palm mutes are made from open notes (damped and thumped), because the source has none.
- A real room around the kits is a reverb, not a room microphone.

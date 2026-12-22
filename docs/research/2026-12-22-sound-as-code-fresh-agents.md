# Sound as code: what fresh agents did

2026-12-22, for `docs/design/2026-12-22-sound-as-code.md`. The first test is `2026-12-22-sound-plain-or-foliage.md`.

**Nobody has listened yet.** Everything here is measured or read from the agents' logs. Which one *sounds* better is the
owner's call, on the blind page in `%LOCALAPPDATA%\Foliage\benchmarks\2026-12-22-sound-as-code\Listen here.html`.

**Spoiler rule.** Nothing here says which letter is which, or anything the ear could match to a version. That is in
`private\details.md` next to the key. Open it after listening.

## In short

1. **All six runs finished, and all six chose the new route by themselves.** The brief never mentions code. Every song and
   every effect is a program; none went around Foliage, as the effects agent did in the first test.
2. **Nobody hit a limit** of time, memory, length or number of parts.
3. **It is not faster or cheaper than before.** Music took 33.4 minutes against 24.5 with the old Foliage and 48.3 plain, and cost
   the most of the three. Effects cost the most too. The time goes into rework, which the guide now asks for.
4. **Control afterwards is complete.** Every song and sound has sliders. Every song has parts with their own level, and notes that can be edited
   by hand.
5. **They still read everything.** The first topic is short, but every agent opened at least four topics before its
   first sound, and the music agents all eight. It took them seconds, not minutes.

## The test

- Six fresh agents, `claude-opus-5-6`, effort high, connectors off, one run each, none repeated, through
  `scripts/sound-plain-bench.mjs`. Six of the twelve runs allowed were used.
- The four first briefs, word for word, and two new ones from other genres: a title song for a food courier's bike game, and nine sounds
  for a cooking game on a space station.
- One run per brief: differences of a few minutes or a dollar can be chance.
- `dsp.speaks` and the table of level by time and pitch came out of the first two runs (train, horror). The four after them had `dsp.speaks`, and
  the diner run had the table. What the last four led to is tested, but no agent has used it yet.
- The logs were searched for Space Game 2, the Sound Engine, the first test and the prototype. Nobody opened them.

## Numbers

| Brief | Plain (first test) | Foliage (first test) | Foliage now |
|---|---|---|---|
| Train | 14.1 min, 19 calls (1 failed), $2.70 | 9.6 min, 31 (2), $3.31 | 15.2 min, 23 (1), $3.05 |
| House | 21.2 min, 21 (1), $1.78 | 5.6 min, 21 (0), $1.52 | 5.3 min, 15 (1), $1.57 |
| Shop | 13.0 min, 17 (1), $1.86 | 9.3 min, 26 (1), $2.17 | 12.9 min, 30 (1), $3.00 |
| **Music together** | **48.3 min, 57 (3), $6.34** | **24.5 min, 78 (3), $7.00** | **33.4 min, 68 (3), $7.62** |
| Horror effects | 7.7 min, 18 (0), $1.89 | 10.1 min, 43 (1), $2.92 | 13.7 min, 100 (7), $4.27 |
| Courier song (new) | | | 10.4 min, 25 (3), $2.53 |
| Diner effects (new) | | | 7.4 min, 50 (1), $2.61 |

The effects prototype needed 6.9 minutes, 82 calls (9 failed) and $2.72 for the horror effects. One plain house step stalled for
about ten minutes.

Calls for effects are many because each sound is one call, and each rework of it another.

## What they did

- **Every agent reworked after the first version**, most of them several times: naming the weakest part, then changing the sound
  itself and not only its level.
- **They used the answers.** Levels per part, the check of the loop and the difference between takes led to most changes. None
  built its own check of the loop.
- **They still wrote some measuring tools of their own**: pitch inside one part, how clear a vowel is, how late a recording speaks.
- **Every final message says that nobody has listened.**

## What failed, and what was fixed

| What happened | What changed |
|---|---|
| Two agents had to find out how late a recorded horn or bow is heard | `dsp.speaks(x)` finds it |
| The effects agent wrote its own table of level by time and pitch | The answer for a one-shot has that table |
| Two ways a browser accepts one's own wave were refused (2 calls) | `new PeriodicWave(audio, { real, imag })` and `type: 'custom'` work |
| Long printed lines were cut at 300 characters without a word | Up to 8,000 characters come back, and a cut is said |
| Six sounds were made before their code files existed, because the shell command that should have written them was refused | Nothing: the error named the missing file and the agent recovered at once |
| Shell commands too long for Windows (2), missing programs, slips in their own scripts | Nothing: outside Foliage |

No run failed, so none was repeated.

## The listening page

- The four first briefs: the new version beside the plain one from the first test, letters drawn at random. Two new briefs with one version each and
  "Would you keep this in a game?".
- Music: equal lengths within a brief (72 or 78 s, past the point where it goes round), both at the same loudness: -16, -19.5 and -16.5 LUFS.
  The courier song is at -16.
- Horror effects: both arms in the same 40 s scene, each sound matched to the same loudness table, then the whole at -21.5 LUFS. The diner has a
  scene of its own at the volumes its agent chose, at -20 LUFS.
- Highest true peak -1.4 dB, **gain only, no limiting**. WAV and MP3 lie beside the page. The page was tested muted.

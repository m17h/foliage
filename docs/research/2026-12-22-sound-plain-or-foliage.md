# Does Foliage's sound system help? Plain agent against Foliage

2026-12-22, for BUILD-PLAN 4m M7. Tested on commit `c97524fb`; the effects prototype is `af79efd3`.

**Nobody has listened yet.** Everything here is measured or read from the agents' logs. Which one *sounds* better is
the owner's call, on the blind page in `%LOCALAPPDATA%\Foliage\benchmarks\2026-12-22-sound-plain\Listen here.html`.

**Spoiler rule.** This document never says which letter is which, and leaves out anything the ear could match to a
version (instruments, song names, lengths, tone, number of takes). That detail is in `private\details.md` next to the
key. Open it after listening.

## In short

1. **Foliage was faster for music, but not cheaper.** 24.5 minutes against 48.3 (38 without one stalled step), with more tool calls,
   slightly more money and as many failures. For effects it was slower and dearer.
2. **Its agents kept going around it.** The effects agent in today's Foliage read the guide, decided the recipes
   could not do the job, wrote its own code and only used Foliage to hold the finished files. In the music runs, 14 of 30
   tracks play instruments the agent wrote itself.
3. **What helped was the frame and the measuring**, not the ready-made sound: a table that shows which part drowns which, one
   place where a sound has a name, a loop and sliders.
4. **What got in the way** was mostly small and fixable: a long read before the first note, limits found by hitting them, and
   no clear answer to "is the loop clean?".
5. **Foliage is clearly ahead on control afterwards.** One plain agent deleted its own source, so its music can't be changed at all.
6. **Recommendation, unless the ear says otherwise:** move to a thinner system. Notes and the frame stay data; the
   sound itself is free code. The case for it does not depend on who wins; how much to cut does.

## The test

- Nine fresh agents, `claude-opus-5-6`, effort high, connectors off, one run each, none repeated. All nine finished.
- Briefs in the words a person would use, committed before the first run (`scripts/sound-plain-bench.mjs`): a boss fight on a
  train, an empty childhood home, a shop run by a creature with too many smiles, and the ten sounds of a horror scene.
- Same words for every arm, up to an hour, nobody to ask, nothing played out loud. Only the delivery sentence differs.
  - **Plain:** an empty folder with Node, any code, any npm package with a free licence, ending in WAV files.
  - **Foliage:** a new project in the app, asked through chat.
  - **Prototype** (effects only): the same, on the unmerged effects branch with recordings, physical models and code layers.
- The logs were searched for off-limits files. No agent opened Space Game 2, the Sound Engine, or, in the plain arm,
  anything of Foliage.

**For the ear**

- Music: equal length within a brief (72 or 78 s, past the point where it goes round). Loudness equal within 0.1 LU: -16, -17.5 and -16.5 LUFS.
- Foliage's music is taken from the compressed audio the game would play, looped as the game loops it.
- Effects: every arm's sounds in one identical 40 s scene. Each sound is matched to the same loudness table, then the whole scene to -22.5 LUFS.
  Each arm keeps its own takes and its own random pitch and level; the plain agent's written advice on variation was followed.
- Highest true peak -1.25 dB. **No limiting was needed**, only gain.

## Numbers

| Run | Minutes | Tool calls (failed) | Tokens written | Cost |
|---|---|---|---|---|
| Train, plain | 14.1 | 19 (1) | 64,138 | $2.70 |
| Train, Foliage | 9.6 | 31 (2) | 64,734 | $3.31 |
| House, plain | 21.2 | 21 (1) | 39,609 | $1.78 |
| House, Foliage | 5.6 | 21 (0) | 25,884 | $1.52 |
| Shop, plain | 13.0 | 17 (1) | 52,834 | $1.86 |
| Shop, Foliage | 9.3 | 26 (1) | 47,187 | $2.17 |
| **Music, plain** | **48.3** | **57 (3)** | **156,581** | **$6.34** |
| **Music, Foliage** | **24.5** | **78 (3)** | **137,805** | **$7.00** |
| Effects, plain | 7.7 | 18 (0) | 54,366 | $1.89 |
| Effects, Foliage | 10.1 | 43 (1) | 67,163 | $2.92 |
| Effects, prototype | 6.9 | 82 (9) | 47,911 | $2.72 |

- About 10 of the plain house run's 21 minutes were one slow calculation. Without it, plain music took about 38 minutes.
- Read before starting: 54,000 to 57,000 characters of guide for music, 18,000 for effects. Plain agents read nothing of the kind.
- **No agent used more than 21 of its 60 minutes.** All stopped when the measurements looked clean.

## How they worked

Both arms worked the same way: think up a concept, write a large block of code, render, look at pictures and numbers, fix, tidy up.
Usually two to four rounds, almost all spent on balance, tone and the loop. No agent could hear its work, and most said so.

**Plain**
- Each wrote a small studio from nothing: synthesis or a sampler, echo, a mixer, a limiter, and tools to check the result.
- "Nothing but code" is not quite right: in two of three music runs the agent found free recorded instruments on npm by itself, about
  400 MB unpacked, and built a sampler for them.
- They solved the loop at the root: everything is written on a circle, so echoes of the end ring into the beginning.
- One measured how late each recorded instrument speaks and moved its notes earlier to match. Nothing in Foliage does that for an agent.

**Foliage, music**
- One agent used the song file as intended and changed it in small steps. The other two wrote a script that generates the
  song file and used `compose_song` mainly to measure.
- Most changes followed the table of loudness per part and section. First drafts were badly balanced, and the table showed it at once.
- All three built at least one instrument in code. In one song every instrument is the agent's own.

**Foliage, effects.** The agent wrote: "The engine's recipes can't handle a creature voice, a stone-room shotgun or a
seamless 48-second swamp, so I'm synthesising the audio files myself and wrapping them as Foliage sounds." It then did what
the plain agent did, in Python. **So this arm is in effect a first trial of the thinner system.**

**Prototype, effects.** The agent stayed inside the system: 91 layers in ten sounds, of which 36 are its own code and 27 are
recordings. It gave every sound one to three sliders with plain names.

## What helped

- **The mix table** (parts against sections, and how far each stands out). It drove most of the good revisions.
- **Code instruments with sliders.** The agent has full freedom, and the person still gets a knob. This is the best idea in the system.
- **Recordings in the prototype.** They come with a clear licence. Today's effects agent wanted some and gave up because it could
  not check licences.
- **`describe_sound` with a picture**, in the prototype: cheap enough to use 64 times.
- **The frame:** name, loop, takes, random pitch, distance, ducking. Agents filled it in without trouble.

## What got in the way

| What happened | Fix |
|---|---|
| Effects recipes were judged too weak after one page of reading and one built-in | Lead with "write the sound as code"; recipes are a shortcut |
| Two of three music agents asked for all four music topics at once; the answer was too large and had to be read back from a file | One short topic with the format, the rest on request |
| Loop doubts: all three music agents decoded the finished file themselves, one in a headless browser, to check the loop. The second pass differs on purpose, which looked like a fault | State it in the answer: where it goes round, the step and level change there, why the passes differ |
| The answer doesn't say where the rendered audio is; one agent lost two minutes to a search of the disk | Give the file's path |
| The compressor turned a part up about 4.5 dB by itself | No automatic gain, or say so in the answer |
| Prototype limits found by hitting them: 30 s per sound, 16 layers, a noise helper that isn't a function | State limits and helper signatures at the top |
| The prototype's guide names recordings but not their lengths or takes, so the agent built some 26 test sounds to find out | A table: name, takes, seconds, one word on the character |
| The way a sound was made is not kept: generator scripts were deleted, or lie beside the sound with no link to it | Keep the source with the sound, and let the app render it again |

None of these stopped a run. The only things refused were in the prototype: loops over 30 s and more than 16 layers.

## Measured in the audio

- No loop clicks: in all six songs and all three swamps the jump where it goes round is at most half of what the sound itself does in
  its sharpest moments (99th percentile). Whether the *music* restarts unnoticed is for the ear.
- No arm is ahead on loudness range, stereo width or balance from low to high across all briefs. The differences go both ways.
- Nothing clips in the delivered clips. One effect in the Foliage arm had a true peak 0.9 dB over full scale before matching.
- These numbers find faults. They do not say what is good, and the earlier research showed that no score does.

## What a person can change by hand afterwards

| | Plain | Foliage today | Prototype |
|---|---|---|---|
| Music: tempo, key, notes, parts, section levels, instruments | No | Yes | (same as today) |
| Music: sound of an instrument | Edit code, if it was kept | Named sliders | (same) |
| Effects: volume, random pitch, distance, swap | Only in a game's own code | Yes | Yes |
| Effects: the sound itself | Edit code, if it was kept | **No**: finished files, as the agent delivered them here | Sliders, volume and mute per layer |
| Source kept | 3 of 4 runs | Songs yes; effects as loose scripts | Yes |

Today's effects route therefore gives neither the prototype's control nor any help with the sound. It is the weakest point found.

## The thinner system

The agent writes free code for the sound. Foliage provides the frame around it.

| Foliage keeps | The agent is free in |
|---|---|
| Name, length, loop, takes, levels, distance, swap, compare | How every sound is made, mixed and mastered |
| Sliders: the numbers the code says a person may turn | Which numbers those are |
| For music, the **score**: notes, tempo, key, sections, parts | Whether the score is used at all |
| Rendering, keeping the result, checking loop and levels | Recordings it brings, with their licence noted |

In practice: a sound or song may name one code file. It receives the score and the slider values and returns audio, one track per
part. Because the notes stay data, a person can still change a note, the tempo or a part's level. For a piece with no score, only the
sliders and levels remain, and the Sounds page should say so.

What it gives up: ready instruments that improve for every song at once, and swapping an instrument in a song that is all code.
The current presets and recordings can stay as a library the code may call.

## What to do for each result

| Owner's ear says | Keep | Cut or change |
|---|---|---|
| **Foliage better** | Song format, presets, recordings, mix table | Fix the table above. Add no new fields. Effects still need the change below |
| **About equal** | Notes as data, the mix table, sliders, code instruments | Go thinner: equal sound with more control is the goal reached, so spend less on it. Freeze the built-in synthesizer, halve the guide, let one code file make a whole song |
| **Plain better** | The frame, the score, the measurements | Thinner system first, as the default route. Presets and craft advice become optional reading. Stop building instruments. Then repeat this test with the thinner system as the third arm |
| **Different per brief** | Both routes | Look at which kind lost and make free code the default there. Don't average it out |

For **effects**:

| Best | Do |
|---|---|
| Prototype | Merge its recordings, sliders and code layers; keep physical models only as helpers; fix its limits first |
| Foliage today | Make its route official: code in, frame around it, sliders required. Take only the recordings from the prototype |
| Plain | The same. The method was nearly identical, so the gap would be chance or the agent's choices, not the frame |
| About equal | The thinner route plus the prototype's sliders and recordings |

**If none is good enough:** the system is not the main problem. Every agent worked blind and stopped early. Then the next things to
try are several versions for the person to choose from, a required second pass, and better recordings, in that order.

**Do now, whatever the result:** the loop answer, the file path, the shorter first read, and keeping the source with the sound.

## How far to trust this

- **One run per cell.** If music goes three to nil, that alone happens one time in four by chance. Read a win as a hint, and a
  strong note from the owner as worth more than the count.
- Matching loudness sound by sound removes each agent's own balance between its effects, so that balance is not being judged.
- The owner's global instructions load in every arm. "Clean up" there may be why some agents deleted their source.
- Another agent ran game builds on the same PC, so minutes are rough.
- The prototype branch is older than today's Foliage in other ways, and lacks later guide changes.
- Agents in both arms used Python tools already on this PC. A stranger's PC may not have them.

## Repeat it

`node scripts/sound-plain-bench.mjs` (`plan`, `check`, `run --yes --prototype <checkout>`). It writes to the folder above. Runs,
logs and the tools that built the clips and the page are in its `private` folder.

# Sound that stands out: one system for music and effects

> Since 2026-12-22 the way forward is [sound written freely, with control around it](2026-12-22-sound-as-code.md). Steps 4 and 6 below are replaced by it.

Build plan 4m, M7 c. It combines four pieces of work: [the gap to the Space Game 2 theme](../research/2026-12-21-music-gap.md),
[sound sources](../research/2026-12-21-sound-sources.md), [music craft](../research/2026-12-21-music-craft.md), and the sound
effects prototype (branch `t3/sound-effects-research-prototype`, not merged: the owner listens first).

## The goal

An agent in Foliage makes music and effects a player would notice for being good, in any genre, and the person can
still change all of it by hand. The floor is the menu theme of Space Game 2. **The owner's ear decides**, not a score:
no scorer we tried could tell good music from damaged music.

## The idea

**The song or sound file is the frame. Code and recordings are the sound.**

- The *frame* is data a person can see and change: notes, tracks, sections, levels, layers, named sliders, swaps.
- The *sound* is whatever it takes: a preset, a recorded instrument, an instrument written as code, or code that plays
  recordings. We stop adding fields to the JSON synthesizer. Every new field covers one case; code covers all of them.
- The *result* is rendered once and kept, so heavy sounds cost the player nothing. Games ship audio, never this code.

## Decisions

1. **One sandbox.** Code for instruments and for effects runs in the music prototype's sandbox: its own process
   and session, no network, files or Node. The effects prototype's in-page worker goes away for code.
2. **Recordings inside code.** `audio.sample("...")` gives code the recorded instruments and the project's own sounds. This
   joins the two halves: real strings, bent and played as the song needs.
3. **A real guitar and a hard-hitting kit first.** Direct-recorded guitar (CC0), an amp and cabinets shared by all of a track's
   notes, and MuldjordKit drums. They are the biggest gap in what we ship. Then a choir and an electronic pack.
4. **The amp can wait for its paperwork.** Neural Amp Modeler's engine is MIT, but the amp captures need written confirmation.
   Until then we ship only captures whose licence is clear, or an amp of our own in code.
5. **Credits are automatic.** A song knows its sources; exports carry a credits file; a switch hides whatever needs a credit.
6. **Working like a producer.** The guide goes brief, hooks, own sounds, arrangement, read back, mix in passes, revise. The
   person can be offered several hooks and pick one.
7. **Faults and observations are separate.** Clipping, silence, a click or a buried part is a fault. A clash, a leap or a repeat is
   an observation the agent may have meant. "Nothing to fix" never means good.
8. **Listening is part of the product.** The blind A/B page used for these tests becomes a feature: compare two versions of a song
   or sound on the Sounds page and keep the better one.
9. **Rendered effects are kept on disk** as songs are, so a slow explosion is made once, not at every start.

## Order

| Step | What | Done when |
| --- | --- | --- |
| 1 | Merge the music prototype | Done 2026-12-21 |
| 2 | **Can a fresh agent do it?** Live turns with only the guide, in different genres; fix the guide from what they do | Songs from agents that never saw this work are ready for the owner to hear |
| 3 | Recordings in code, guitar, kit, credits | The theme's guitars and drums can be played by real ones; every export lists its sources |
| 4 | Effects into the same sandbox and cache, after the owner has listened | The effects the owner preferred are in, and a scene starts as fast as before |
| 5 | Compare versions on the Sounds page | Built 2026-12-21: the person can A/B a change blind and keep either; the agent offers versions with `compose_song` `versions` and is told the choice. Not yet for effects written as recipes (`*.sound.json`) |
| 6 | Choir, electronic pack, mixing tools (Airwindows), optional AI effects | One at a time, each kept only if the owner hears the difference |

## Not doing

Automatic quality scores as a judge, GPL or AGPL synthesizers, generators whose weights are non-commercial, and full AI songs as the
built-in route: they can't be edited note by note.

## Known limits today

Checking a 66 s song with 12 code tracks takes about 10 s the first time and 3 to 4 s after a small change; the editor's memory
reaches about 2 GB. No tempo changes inside a song. macOS is not tried.

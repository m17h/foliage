# Can a fresh agent write good music from what Foliage tells it?

Step 2 of [the sound system design](../design/2026-12-21-sound-system.md). **Listen before reading the details**: the page is
`benchmarks/2026-12-21-sound/3-fresh-agents/Listen here.html` (in `%LOCALAPPDATA%/Foliage`). This file does not say which song is which.

## In short

- Before: fresh agents composed quickly and stopped early. Now they work more like a composer: they read about the craft,
  mostly weigh several hooks, build their own instruments, and rewrite notes after the first draft.
- That carried over to two requests the text was not tuned for.
- **Nobody has listened.** Everything below is what agents did and what was measured. Whether the songs reach the Space Game 2
  menu theme is for the owner's ears.

## How it was tested

Nine real turns in the app, one sentence each, like a person types: a new project, a new thread, the installed Claude Code,
model `claude-opus-5-6`, the effort set on this PC (medium). `scripts/music-bench.mjs` runs them again (it spends real tokens, so it is a dry
run unless told otherwise).

| Turns | Requests |
| --- | --- |
| 3 before | space shooter menu, fishing village, abandoned hospital |
| 3 after | the same three |
| 2 after, never tuned on | a raccoon stealing snacks at night, a hover bike race through the desert |
| 1 repeated | the space shooter menu, after a trap was found (below) |

## What fresh agents did

| | Before (3 turns) | After (5 songs on the page) |
| --- | --- | --- |
| Read about code instruments | 1 of 3 | 5 of 5 |
| Weighed several hook ideas before writing | 0 of 3 | 3 of 5 clearly, the others in part |
| Songs with instruments written as code | 1 of 3 | 5 of 5 (2 to 5 each) |
| Pitched parts left to automatic chord styles | 31 of 80 | 9 of 161 |
| Changed notes, not only volumes, after the first draft | 1 of 3 | 4 of 5 |
| Songs refused for a slip in the file | 2 of 3 | 0 of 5 |
| Time per turn | 2 to 4 minutes | 3 to 5 minutes |
| Cost per turn (Claude Code's own estimate) | $0.67 to $1.74 | $0.92 to $1.35 |

Problems in the first three turns:

- **"Nothing measurable to fix" read as "done".** Each song got one or two rounds of volume changes and was handed over.
- **The checker called intended things mistakes**: 14 findings on the horror song, mostly its dissonance and noises. It gave the
  Space Game 2 theme four warnings for things its author meant.
- **A layer that was off was measured as if it played**, so an agent muted and unmuted tracks to see the calm version.
- **A slip in one field meant sending the whole song again** (28 to 50 seconds each time).
- `music-code` was mentioned late, so two of three never opened it.

## What changed

- **`music`** starts with a way of working (brief, three hooks, own sounds, map, write, read back, mix, revise), then a complete
  example that a test keeps valid. Number recipes are gone.
- **`music-craft`** is new: hooks, arrangement, loops, building sounds, mixing, and genres with their usual trap. It has no entry for
  comedy, which one of the untuned requests asks for.
- **`compose_song` answers** separate faults (clipping, silence, clicks, a part nobody can hear) from observations, which are
  asked as questions. They read the song back from its notes: who is in front in each section, what happens at each change, where the tune
  returns. "No faults" now says that this is no praise. A song is measured the way it starts, and a round that only touched the mix is called that.
- **A refused song is kept as a draft**; only the correction is sent.
- The instructions every agent always sees changed by one line: the names of the topics.

**The trap.** In a drum row, `"X"` alone repeats on every step. In the first space shooter song written with the new text, crashes and booms meant as
one hit struck 16 times a bar; the desert agent made the same slip and caught it. The guide and the answer now say so. That request was run once more, and the
page has the second song. It was replaced for this fault, seen in the file, not for how it might sound. The first is kept in the private folder.

## What is uncertain

- One song per request and side. Agents vary, so this can show a large difference, not a small one.
- The text changed slightly during the "after" turns: two small additions (a round that touched only the mix; the drum row).
- The table counts behaviour. More instruments and more hand-written parts do not make a better song.
- Hook ideas were counted from the agents' summarized thinking, which leaves things out.
- Agents still stop after two or three rounds. The theme's author spent hours. If the songs fall short, that is the first suspect.
- First drafts are badly balanced, mostly because self-made basses and drums come out too loud. The table fixes it a round later.

## What to listen for

1. Can you hum the tune after one hearing?
2. Do the self-made instruments sound like instruments, or like test tones?
3. Do sections arrive, or just start?
4. The village and hospital songs: does anything get tiring after two minutes?

The songs on the page are cut to one pass, most with a few seconds of going round, at -18 LUFS. The peaks of both hospital songs were lowered
slightly to fit that loudness. The hospital songs are the calm version, as the game starts them.

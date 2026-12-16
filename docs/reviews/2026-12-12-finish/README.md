# Windows game review, December 12

## Nine of eighteen sessions finished

We repeated the [section 8 exercise](../../../BUILD-PLAN.md#8-the-proof-test)
with real Claude Code sessions using `claude-opus-5-5`. Each game received
five scripted hand changes, then one more mechanic in the same conversation.
We checked the changes after the mechanic and again after Undo. For plain
Claude Code the harness restores the pre-mechanic files. Foliage uses the
editor's own Undo command.

| Completed sessions | After the new mechanic | After Undo | Play checks passed | Clean file restores |
| --- | ---: | ---: | ---: | ---: |
| Foliage, 6 | 30/30 | 30/30 | 18/18 | 5/6 |
| Plain Claude Code, 3 | 15/15 | 15/15 | 9/9 | 3/3 |

All games passed the scripted play check after generation, after the follow-up
and after Undo. This checks runtime behavior and movement. A human still needs
to judge the controls, goals, completeness and feel of each game.

The first Foliage village left a conflict in `.foliage/blender.json`. The
generated model disappeared but its ownership record remained. After fixing
Undo in 256593a, we ran a separate live Claude and Blender check on a copy.
Undo was protected while saving. After reopening, Undo reverted one file,
removed two and left no conflicts or differences in the original file hashes.
The table retains the original failure.

The first plain platformer's player inherited Electron's Node mode. After
correcting the launcher, we replayed the three checks from reconstructed
states and verified the five changes against the saved values. The local
archive keeps the original results separately.

## Blind review of the follow-up pictures

An independent AI reviewer saw one anonymously named game frame per session.
The labels were matched to the builds after scoring. The pictures include
the deliberate edits, including recoloring. The reviewer assessed readability
and polish from a still image. Scores are out of ten. Times show wall seconds
for generation and the follow-up, rounded separately.

| Picture | Tool | Seconds | Score | What stood out |
| --- | --- | ---: | ---: | --- |
| [Platformer A](platformer-A.jpg) | Foliage | 95 / 73 | 7 | Layered woods and clear controls. The underwater hero blends with rocks. |
| [Platformer B](platformer-B.png) | Plain | 113 / 89 | 7 | Clear coin path. The red player fades into the pink hill. |
| [Platformer C](platformer-C.png) | Plain | 97 / 83 | 6 | Clean spacing. A dark gap looks like solid ground. |
| [Platformer D](platformer-D.jpg) | Foliage | 51 / 74 | 7 | Clear coin outlines. The next landing is out of view. |
| [Village A](village-A.jpg) | Foliage | 189 / 50 | 8 | Warm light and distinct landmarks. The interaction prompt leaves the target unclear. |
| [Village B](village-B.jpg) | Foliage | 180 / 49 | 6 | Detailed scene. The fence hides the player's legs and the signs look blank. |
| [Arena A](arena-A.jpg) | Foliage | 86 / 73 | 8 | Visible opponent. Two timers compete and the bright pad's purpose is unclear. |
| [Arena B](arena-B.jpg) | Foliage | 89 / 127 | 7 | Clear goal. Crates hide an opponent. |
| [Arena C](arena-C.png) | Plain | 147 / 122 | 6 | Readable cover. Simple capsule figures and hard-to-read instructions. |

**No overall winner yet.** The weekly subscription limit interrupted the
run before any plain villages finished. Up to four sessions ran at once
and shared machine resources. Three Vite servers remained open after
the plain CLI exited. We stopped those trial servers. Future edits-mode
runs allow the starter's build and typecheck commands without granting
broad permission for preview and development servers. The starting editor build was
`app-d47b639bc9206c94`, before the fixes described here. Treat resumed
trials on a later build as a separate batch.

## What changed after review

We replayed copies of [four earlier games](../2026-12-12-live-art/README.md)
and collected eight game frames with subject positions. The capture tool
now checks built-in characters and tagged players, enemies and hazards.
It can report likely overlap with the HUD or weak contrast in the final image.
It gives one location to inspect and leaves the scene unchanged. Camera
movement, intentionally hidden enemies and changing poses can fool it.

In [the castle picture](castle-cover.jpg) it pointed to the knight under the
red tree, 48% across and 50% down. That is a useful place to check whether
fading the canopy further would help.

We also built a [post office](m0-views.png) and [grocer](m1-views.png)
in Blender with a different sign and counter stock for each. These are
targeted model checks. Fresh generated games still need to demonstrate
consistent use of the new choices.

### Why the castle paving sparkled

The four torches are children of braziers. A looping effect can start with
some particles already in the air. The engine simulated those particles
before attaching the torch to the brazier. World-space sparks stayed near
the origin until they burned out. The runtime now links the whole hierarchy
and applies spawn positions before starting effects.

We replayed three copies with ordinary sparks, no sparks and cyan sparks
on each build, taking eight pictures per copy. Compare the bright dots
above the well [before](sparks-before.jpg) with the sparks beside the
braziers [after](sparks-after.jpg). For the cyan variant, a patch above
the well contained 30, 25 and 6 cyan pixels in the first three frames,
then zero. After the fix it contained zero in all eight frames. Both
controls were clear there. At 805 × 884, we counted pixels with x from
258 to 546 and y from 0 to 254, green above 165, blue above 137 and blue
more than 20 above red. The [regression test](../../../src/runtime/effects/placement.test.ts)
checks simulated positions before the first draw, independent of picture
timing. This explains the stray startup sparks in the replay. The original
image alone cannot identify every bright pixel.

## Resume on the original Windows machine

Under `%LOCALAPPDATA%\Foliage\benchmarks\2026-12-12-finish`, keep
`originals` private and use the reviewed `trial-results\report.json`.
From the checkout, preview the remaining three Foliage and six plain sessions
without spending subscription usage.

```powershell
$report = Join-Path $env:LOCALAPPDATA 'Foliage\benchmarks\2026-12-12-finish\trial-results\report.json'
node scripts/live-bench.mjs --resume $report --plain-permission edits --jobs 2
```

After usage becomes available, set `FOLIAGE_LIVE_AGENT=1` for that process and
append `--yes` to run the paid turns. Keep the report outside `.shots` before
cleaning. Completed two-turn sessions stay in the results even if a check failed.
Recheck the actual model in each result before comparing batches.

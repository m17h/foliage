# Live game review · 12 December 2026

We reran the four outstanding prompts in [the previous review](../2026-12-10-beyond-newtest-3/README.md)
on Windows with Claude Opus 5.5. Each started with a fresh project, one prompt and
up to 35 minutes. A separate Astra reviewer inspected the pictures and play reports.
This is AI review. No human playtester took part.

`FOLIAGE_LIVE_AGENT=1` and `--yes` spend real subscription turns. See
[`quality-bench.mjs`](../../../scripts/quality-bench.mjs). The label must be new.

```powershell
$env:FOLIAGE_LIVE_AGENT='1'
node scripts/quality-bench.mjs --yes --keep --label review-new --only topdown-desert,iso-mine,iso-castle,side-hedgehog
```

The standard route presses Enter, moves, tries a primary action, idles and
explores farther. It can miss a whole mechanic. A frame named “attack” records
the input attempted. It does not establish that the move landed. When the editor
is covered, a canvas capture omits HTML such as the HUD and menus. Game time can
advance between calls. The follow-ups below used separate project copies. Runs
started at different revisions as fixes landed, so treat the pictures as
evidence of specific problems and experiments. These are not controlled scores.

## Dwarf miner

> I want a 2.5D pixel art dungeon crawler: real 3D level but rendered so it looks like pixel art, camera at an angle above. A dwarf miner with a pickaxe goes through a torch-lit mine and fights cave spiders.

22.9 minutes, 100 tool calls, 12 failed calls. The generated mine used 270 art pixels,
texture 0.3 and crispness 0.35. It has stronger cave depth, cart tracks and a readable
timber structure. The high-contrast floor competes with a small, thin miner. The rock
still looks faceted. The picture did not justify changing texture or crispness for all games.
Play reported no errors and warned that a decorative rock model had no collider. There
are 105 separately named wall or rock collision objects. We did not test the entire perimeter.

The opening and movement files were black in the original covered-window run. The
reviewer reproduced the identical image during Continue. Waiting for a drawn frame
during reload in 61ba584 produced [this visible pose](mine-reload.jpg). No brightness
threshold or project edits were needed. Moving north showed a spider and loss of
one heart. Damage to the spider wasn't verified.

| Route | Generated camera, 11.5 m | Copy with 7.5 m view |
| --- | --- | --- |
| Opening | [Lamps and cart](mine-fixed-1.jpg) | [Lamps cropped](mine-zoom-1.jpg) |
| Approach | [Spider enters](mine-fixed-9.jpg) | [Closer silhouette](mine-zoom-9.jpg) |
| Combat | [Full context](mine-fixed-14.jpg) | [Closer action](mine-zoom-14.jpg) |

Only camera height changed between those two copies. The spider can wander.
New angled pixel scenes estimate projected height from the model and pitch.
At this pitch and size the suggestion is 8 m, a compromise between legibility
and context. Existing cameras retain their settings.

## Oasis courier

> Top-down pixel art game: a young courier delivering letters around a desert oasis town with palm trees, market tents, a well and scorpions. Make it look polished, like a real indie game.

16.9 minutes, 130 calls, four failures. The teal courier, scarf and satchel stand
out against warm sand. The [opening](desert-1-start.jpg) shows a postmaster and
a large blank counter. The [market edge](desert-2-moved.jpg) and [outskirts](desert-5-further.jpg)
show repeated crates and sparse sand. The build did use custom models and bakes.
A shop sign, visible stock and a distinct roofline would give the buildings a clearer purpose.
The standard route showed no recipient, well or scorpion. It never tried a delivery.

In a copy, moving west from the start, then briefly up and interacting with Elder
Hamid [completed a delivery](desert-delivery.jpg). The star count rose to one,
coins to five and letters fell to two. The apparent progress fraction changed from
3/6 to 2/5 because it counted letters in hand plus the ones still on the ground.

In a second experiment we moved the start and camera from x = −6.5 to −10.5,
increased the orthographic half-height from 4.5 to 5.625 and set
`Hud.showNames = true`, `Hud.totals = false` and `GameRules.livesIcon = "gem"`.
[The opening now shows a marked recipient](desert-wider.jpg). After the same
interaction, [Letters 2, Delivered 1 and Coins 5](desert-labeled.jpg) make the
result explicit. This illustrates optional controls. The original project is
unchanged. A full six-letter route remains untested.

## Castle courtyard

> 2.5D pixel art game with a real 3D world and an angled camera: a knight defends a small castle courtyard in autumn from goblins. Trees with orange leaves, a well, banners. Make it look gorgeous.

13.2 minutes, 80 calls, six failures. The [opening](castle-1-start.jpg) uses a red
cape, autumn trees, pumpkins and a roofed well against cool paving. The crowns look
soft and the [three dark goblins](castle-4-idle-1.jpg) blend into the cobbles.
[At the wall](castle-5-further.jpg) a pennant and cart are visible, but too much
of the frame is outside the courtyard. A stronger gate silhouette and quieter floor
would improve orientation. A gap before the movement sample left time for the knight
to take damage. The report confirms defeat and revival. The generic attack input
fell during the death sequence, so that strip cannot prove an effective attack.

For a consistent wall comparison we put the knight at (11.5, 0.04, 0) in two
copies and changed only `AngleCamera.useBounds` between them. Both used edges
−13 through 13 m on X and Z. Compare [ordinary tracking](castle-unbounded.jpg)
with [Favor the level interior](castle-bounded.jpg). The second view retains
the well and approach while keeping the knight visible. The covered-window
capture omits the HTML hearts. Optional bounds are off in existing games.
They give way near corners to avoid clipping the character. Screen shake,
slopes and a perspective lens can still reveal the outside.

## Autumn hedgehog

> A side-scrolling pixel art platformer through an autumn forest at sunset: a little hedgehog rolls, jumps and collects acorns while avoiding wasps. Make the level look rich and alive.

10.6 minutes, 84 calls, five failures. The forest has a warm sense of depth.
[The opening](hedgehog-1-start.jpg) puts a brown hero against a trunk. The
[raised platform](hedgehog-2-moved.jpg) and [path ahead](hedgehog-4-idle-5.jpg)
are easier to read after the help panel fades. Check the [wasp encounter](hedgehog-5-further.jpg)
for overlap with the HUD. Keep hazards away from the readout and give the hero
a brighter edge. The run recorded a jump, two acorns and two wasp hits.
The generic primary action missed the roll bound to Q.

The build succeeded. The original report retained a single error from stopping
a restart after a code change. A controller regression test reproduced the stale
entry, then passed after b2238ef. The test still reports a broken boot.
A new playthrough in a copy [pressed Q while running](hedgehog-q.jpg). The
report switched from run at 7 to roll at 13 units per second. [Jumping
toward the next platform](hedgehog-jump.jpg) collected an acorn. This run
reported zero errors and warnings. It did not verify defeating a wasp or
finishing the level.

## Painted terrain fixture

The following pictures come from the same engine-rendered Storybook map.
They are independent of the subscription games. Check the banks, grass edges
and patches in the two resolutions.

| Tile set | Previous | Revised |
| --- | --- | --- |
| Classic | [Before](shore-classic-before.png) | [After](shore-classic-after.png) |
| Rich | [Before](shore-rich-before.png) | [After](shore-rich-after.png) |

Painted land now draws foam at water boundaries with one additional quad in
the same atlas per affected cell. Edge tufts approximate the density of the
surrounding field. The atlas dimensions stayed at 2048 × 1024 and 4096 × 2048.
Among 181,900 opaque Storybook cobblestone pixels, the largest minimum RGB
channel was 187. This rules out near-white specks baked into those specific
tiles. It does not explain every glint in the older game captures.

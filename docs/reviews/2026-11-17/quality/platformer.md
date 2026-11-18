# Blind review: platformer games A–E

**Prompt judged against** (from `scripts/live-bench.mjs`, `platformer`): *"Make a small 2D platformer: a hero who can run and jump, a few platforms at different heights, some coins to collect with a coin counter, and one enemy that walks back and forth."*
(The brief I was given paraphrased this as "a couple of enemies … make it look nice". Every game has exactly one enemy, which matches the real prompt, so nobody loses points for that. Looks still count under the visual categories.)

**Method:** I ran the default script on every game, then my own scripts: `feel` (tap vs hold jump, acceleration, stopping; positions logged every 150 ms), `traverse` (20 s of running right while jumping), `snag` (two repeats each on A and B), `pit-full` (34 full-height running jumps into the gaps), `enemy`/`stomp` (jump in place where the enemy patrols, then stand still to get hurt), `door`/`chest`/`death` (A), coin routes (D ×4, E ×3) and a stomp-blocker repro for E (×5). That is 47 runs in total. Scripts are in `scripts/`, outputs in `runs/<script>-<game>/`, and the log helpers are in `tools/`. None of the five games logged a console error. The only failed requests were A/B/C's optional `sliders.json`, plus two missing object files in B (a moving platform and a checkpoint) that the game warns about. Screenshot paths below are relative to `runs/`.

## Scores

| | A | B | C | D | E |
|---|---|---|---|---|---|
| Visual quality & polish | 9 | 8 | 8 | 3 | 5 |
| Visual bugs (10 = none) | 7 | 6 | 7 | 6 | 7 |
| Game feel | 6 | 4 | 7 | 7 | 5 |
| Completeness vs prompt | 10 | 7 | 7 | 9 | 9 |
| Gameplay bugs (10 = none) | 5 | 3 | 4 | 9 | 6 |
| Fun / keep playing | 7 | 4 | 5 | 4 | 5 |
| **Overall /10** | **7** | **4.5** | **5.5** | **5** | **5** |

**Ranking:** 1. A, 2. C, 3. D, 4. E, 5. B

---

## A: lush pixel-art forest level with a door goal (7/10)

**Great:** This is the best-looking game: parallax mountains, a layered forest, an animated knight with a cape, sparkle effects, spinning coins, a heart HUD and a coin HUD (`default-A/shots/004`). The level scrolls, has slopes, wooden platforms at three or four heights, a ladder, a chest and an exit door. The chest pays out 10 coins with a "You found 10 coins!" banner (`chest-A/shots/037`). The door shows "Level complete!" (`door-A3/shots/038`). Stomping the slime works and leaves a poof (`enemy-A/shots/032`). Touching the slime costs a heart with brief invulnerability, and at 0 hearts you respawn at the start with full health (`death-A/shots/028`). Movement is crisp: full speed in about 0.2 s, a dead stop on release, and variable jump height (tap ≈ 2.0 units, hold ≈ 2.9 units, `feel-A`).

**Wrong:**
- **Intermittent snags that freeze the hero in place.** In `default-A` the hero walked into the first bush and stayed at x = −26.16 for 2.5 s while I held right (`shots/008`). In `trav-A` the hero froze at x = −14.92, at the top of a downslope next to a tree, **for 17 s** while I held right and jumped. Even in mid-air there was no horizontal movement (`trav-A/shots/017`, `019`). It did not happen in two `snag` repeats or in `feel-A`, so it is random, which makes it worse.
- **You can walk off the right edge of the world.** The camera stops at the door, but the hero keeps going off-screen, sinks below the visible ground (y = −4.8, then −10) and respawns at the start (`snag-A1/shots/047`, `048`, where the hero has vanished; `pit-A` did it twice).
- The door only works from a narrow spot. Standing on the door's right half shows no prompt and E does nothing (`door-A1/shots/037`, `054`). After "Level complete!" the level silently restarts, and the coin counter isn't reset.
- The "E Go in" / "E Open" prompt is drawn in the dirt at the bottom centre, far from the object (`snag-A1/shots/046`). It stays up under the "Level complete!" banner. A cut-off grey rock sprite sits at the bottom-left of the dirt.
- The counter shows no total, so you never know how many coins are left.

## B: same art style, but the level is cut off and the hero snags the most (4.5/10)

**Great:** It has A's art quality and a more varied layout: dips, a step, slopes and a real pit (`default-B/shots/009`, `trav-B/shots/023`). Hearts, respawn, chest and coins all work, and the counter goes up (0→5 in `trav-B`).

**Wrong:**
- **The pit at x ≈ 10–17 can't be crossed.** In `pit-B` I ran at it with 34 full-height running jumps. The hero reached x = 14.57 at best and fell 3 out of 3 times (`pit-B/shots/035`). The platforms and coins beyond it (`snag-B1/shots/062`) are unreachable, so the level has no reachable end.
- **The snags are the worst of any game.** In `snag-B1` the hero froze at the top of a slope (x = −15.73) for 6 s while I held right and jumped (`shots/034`). In `trav-B` it froze at −19.14 for 7 s (`shots/039`). In `stomp-B` it got stuck on the very first bush at the spawn for 2.4 s (`shots/016`). In `snag-B2` holding left did nothing. That is three bad snags in 7 runs.
- I never managed a stomp in about 6 encounters. Once the hero stood on the slime and lost all three hearts, then silently respawned at the start with no death feedback (`enemy-B/shots/020`, `024`).
- Coins are hidden behind tree canopies, a z-order problem (`default-B/shots/009`, `019`; `snag-B1/shots/034`). The "E Open" prompt floats in the dirt (`snag-B1/shots/062`).

## C: zoomed-in version of the same art with water pools; the second half is unreachable (5.5/10)

**Great:** It looks very good: a bigger, closer camera, water pools and the same polished hero (`default-C/shots/004`, `010`). I saw no snags in 6 runs, and the controls feel the cleanest of the three pixel-art games (tap 2.0 / hold 3.0 units, `feel-C`). The stomp works (the slime died in `trav-C` at 24.8 s). Coins count (0→5) and the camera pans back smoothly after a death (`trav-C/shots/049`, `050`).

**Wrong:**
- **The same uncrossable chasm.** It is about 8 units wide while a running full jump carries about 4.5 units. The hero fell in 3 out of 3 times in `pit-C` and 2 out of 2 in `trav-C` (`trav-C/shots/036`, `048`). The coins and platforms on the far side are unreachable, and there is no reachable end.
- Water pools are pits the hero can't walk out of. Holding right pins the hero against the wall (x = −12.27 for 1.4 s in `feel-C`, longer in `default-C/shots/025`) until you jump. That is legitimate, but nothing tells you so.
- The tight zoom shows little of what's ahead. Some coins render as dull olive or red frames that read as different pickups (`default-C/shots/010`). The counter shows no total.

## D: plain but complete and bug-free single screen (5/10)

**Great:** It works start to finish. There is an on-screen controls line, a "0 / 10" counter, six platforms at clearly different heights, one red blob patrolling the ground, and stomping kills it (`default-D/shots/008` → `010`). R restarts. I collected all 10 coins over four route attempts and got an "All coins collected! Press R" win screen (`route-D4/shots/102`). Every coin was reachable. The controls are tight and predictable (tap 71 px, hold 123 px, about 30 px of slide), and I found no snags, stuck spots or errors.

**Wrong:**
- **It doesn't look nice.** It is flat rectangles, a tiny box hero and simple hill silhouettes. The **hot-pink letterbox bars** above and below the game clash badly with the dusk-blue sky and look like a broken background (`default-D/shots/004`).
- There are no hearts. Touching the enemy instantly teleports you to the start with no feedback (`feel-D` at 10.35 s), and the stomped enemy just vanishes. Once the only enemy is dead, the level has no threat at all.
- It is one static screen with no camera and no scrolling, and finishes in under a minute.

## E: flat pastel single screen with lives and a game over (5/10)

**Great:** It has the fullest flat-game loop: an "x / 8" counter, three hearts, an on-screen hint, a stomp with a squash effect, a "Game over – Press R or Enter" screen (`default-E/shots/022`), and respawn after each hit. I confirmed 6 of 8 coins collectible (`route-E2`, `route-E3`, `feel-E`). No console errors.

**Wrong:**
- **Invisible blocker after a stomp.** In `trav-E`, right after squashing the enemy at x ≈ 452, the hero stayed at x = 439.36 **for 15 s** while I held right and jumped, with nothing visible in the way (`trav-E/shots/020`, `021`). It didn't reproduce in 2 of 3 traverse repeats, and the 2 dedicated `stomp-E` runs never produced a stomp, so the trigger is unconfirmed.
- The air control is very slippery: about 190 px of drift after you let go mid-jump. I overshot the top-right platform in every route attempt (`route-E2`: Q6 landing went from 832 to 968 and off the edge), so the last two coins were impractical to land on. You get hit a lot. Three runs ended in game over within 20–30 s.
- The bright pink hills clash with the pastel palette. The hint text is white on light sky and hard to read (`default-E/shots/004`). There are black letterbox bars, and the squashed enemy leaves a thin pink sliver (`trav-E/shots/020`).

---

### Cross-cutting notes
- A, B and C share an art kit, and their art quality is far above D and E. Their problems are bugs, not looks.
- B and C both have a gap that is too wide to jump. In B the console warns that the moving-platform object was not found, which suggests the gap expects a platform that isn't there. As a player you just see a gap you can't cross.
- The snags show up only in A and B, sometimes on a bush and sometimes at the top of a slope. They are random: the same input succeeded in other runs.

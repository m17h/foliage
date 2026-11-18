# Blind review: arena (3D), games A–F

Prompt: "Make a small 3D arena game: a player who can run and jump, some crates to hide behind, and two
enemies that chase the player."

## How each game was played

Every game got the same five scripts. The scripts are in `scripts/` and every run is in `runs/<script>-<game>/`.

| Run | What it does |
|---|---|
| `default-X` | Harness default: idle, run, jump, look, sprint, idle 4 s |
| `escape-X` | 16 s of sprinting in a square with jumps, then 9 s standing still to get caught, then R, Enter and running again |
| `walls-X` | Running forward while jumping over crates, then running into all four walls while jumping, plus a diagonal run |
| `walljump-X` | Running into each wall in turn (N, W, S, E) while jumping every 0.45 s, to try to leave the arena |
| `rw-E`, `rw-F` | Extra runs for E and F, which end too quickly in the scripts above: restart, walls, an evasion route, restart again, walls |

For each run I looked at the screenshots and the logged player and enemy positions. There were no console
errors in any game. The only failed request was a 404 for `sliders.json` in B, C and D, which nothing on
screen depends on.

## Scores

| Game | Visual quality | Visual bugs | Game feel | Completeness | Gameplay bugs | Fun | **Overall** |
|---|---|---|---|---|---|---|---|
| A | 6 | 7 | 6 | 9 | 3 | 6 | **5.5** |
| B | 8 | 5 | 7 | 8 | 3 | 5 | **5.0** |
| C | 7 | 5 | 6 | 8 | 3 | 4 | **4.5** |
| D | 9 | 5 | 7 | 8 | 3 | 5 | **5.5** |
| E | 4 | 8 | 5 | 8 | 8 | 3 | **5.0** |
| F | 5 | 7 | 6 | 9 | 8 | 7 | **6.5** |

**Ranking:** 1. F, 2. A, 3. D, 4. B, 5. E, 6. C

The most important result: **A, B, C and D all let the player leave the arena and fall forever.** In B and
D the enemies can fall out too. None of the four ever resets after a fall, so the game is stuck
(`walls-A/B/C`, `walljump-A/B/C/D`). Only E and F keep the player inside.

---

## Game A: flat low-poly, lives and stealth (5.5)

**Good.** This is a complete little game. The HUD shows `Lives ♥♥♥`, a survival timer and a stealth state:
SPOTTED!, "They are searching…" or Hidden (`default-A/004`, `escape-A/009`). The enemies change colour with
their state: red when chasing, orange when searching, purple when idle (`escape-A/041`). They chase smoothly
around crates, and a hit knocks you back and costs a life (`default-A/006`, lives 3→2 at 6.4 s). You can jump
onto crates (y up to 2.9 in `walls-A`). The "Caught!" screen dims the view and shows your time and best time.
R and Enter restart (`escape-A/049`).

**Wrong.**
- **Critical:** you can jump over the north wall and fall into the sky forever. The timer keeps running and
  "SPOTTED!" stays on screen, with no respawn (`walls-A/013-014-016-050`, y reaches −6131; repeated in
  `walljump-A`).
- The camera turns with your heading and sometimes drops low behind the player, so the wall fills the view
  (`escape-A/020`, `escape-A/022`). That is disorienting.
- The enemies start chasing while the game is still loading. The first life is lost at 6.4 s with no input yet.
- The art is clean but plain: untextured boxes and capsules with eyes.
- Small issue: the HUD says "Hidden" on the Caught! screen (`default-A/023`).

## Game B: textured castle yard, animated knights (5.0)

**Good.** Strong art for a small game: stone-block walls, a sand and gravel floor, an animated hero with a
cape and sword, and two animated sword-wielding enemies (`default-B/010`, `default-B/014`). Hits make sparks
and there is a get-up animation on respawn (`escape-B/037-038`). The player can run and jump onto crates
(y 1.3 held in `walls-B`). The enemies chase well and stay close.

**Wrong.**
- **Critical:** you can jump over the wall and fall forever, and both enemies follow you off the edge
  (`walls-B/016-017-019-023`; player y −5568, enemies y −600). The game is stuck.
- The camera starts inside the top of the wall, so the first view is a close-up of paving stones with no
  player visible (`default-B/004`). It clips again when you are cornered (`escape-B/037`).
- There is no lose state, score or timer. At zero health you respawn at the start with full health
  (`escape-B/038`), so getting caught means nothing.
- The two enemies merge into one body when they reach you (`default-B/017`).

## Game C: same kit, cobblestones and brick (4.5)

**Good.** The cobblestone floor and brick walls look good, and C has the same animated characters as B.
The hearts HUD reads clearly and the two enemies chase (`escape-C/015`, `escape-C/037`).

**Wrong.**
- **Critical:** the wall segments do not meet at the corners. You can jump through the gap or over the wall
  and fall forever (`walls-C/016`, y −5138; repeated in `walljump-C`).
- At respawn the camera ends up inside an enemy's head (`default-C/018`). At the start the top of a brick
  wall fills the bottom third of the screen (`default-C/004`).
- There are fewer crates than in B or D, so there is less to hide behind. Like B, it respawns forever with no
  stakes. Two hearts went at once at 13.4 s.

## Game D: same kit, sunset lighting (5.5)

**Good.** The best-looking game here. It has sunset lighting with a visible sun, long shadows and warm haze,
and the enemies wear different colours (red and purple), which helps you tell them apart (`default-D/004`,
`default-D/017`). The movement, jump and crate-climbing feel are like B's.

**Wrong.**
- **Critical:** an enemy slips through a corner and falls forever, so only one chaser is left
  (`walls-D/025-027`, enemy y −360). The player falls out at a corner in `walljump-D` (19.8 s).
- When you are cornered the camera ends up inside the player's head (`escape-D/036`).
- Like B and C, death means an instant respawn with full hearts and no score, so there is no tension.

## Game E: pink grid arena, top-down chase (5.0)

**Good.** E has the fewest bugs of the six. The walls hold on every side (`rw-E`, x limited to ±20.6), there
are no console errors, and R restarts cleanly. The enemies are readable: red with horns and glowing eyes. The
"Time / Best" loop is clear.

**Wrong.**
- **Too punishing:** you are caught at 7.0, 8.0, 7.6, 7.8 and 8.1 s, every attempt in every run. One touch
  ends the run and the enemies start chasing before you move. Sprint does nothing: Shift and no Shift both
  move about 6 m/s.
- The hot-pink floor with a green grid is garish, and the crates are plain boxes with one diagonal line.
- The "Caught!" text sits on top of the scene with no dimming, so it is hard to read on pink
  (`default-E/020`).
- One tall crate sits right in your path from the spawn and cannot be climbed (`walljump-E/009`).
  There is no on-screen help text.

## Game F: pink grid, crate stacks, stealth indicators (6.5)

**Good.** F is the best game to play. The crates are textured and stacked into clusters of different heights,
which give real cover (`default-F/003`). The enemies show `?` and `!` above their heads and the HUD shows
Hidden or SPOTTED (`escape-F/015`). The bigger arena and far spawns give you time to react: runs lasted 8.9,
10.7, 14.4, 16.8 and 28.5 s. The walls hold everywhere (x and z limited to ±24.1). The Caught! screen dims
the view and shows your best time.

**Wrong.**
- The same garish pink and green floor, and the floor plane extends past the walls (`rw-F/019`).
- The camera is close and high, so you often cannot see the enemies coming (`default-F/003`). Near the south
  wall it does not avoid the wall, which hides the player (`walls-F/033`).
- An enemy can stand on top of the player's head (`rw-F/019`, enemy y 3.0).
- Space both jumps and restarts. A jump pressed as you are caught restarts at once, before you see the
  result (`default-F`, restart at 11.3 s).

# Village (3D) — blind quality review, games A–F

**Prompt:** "Make a small 3D village I can walk around in with a third-person character: a few houses, a well, trees and some props."

I judged only from playing the games through the harness: screenshots, logged positions and the console. I did not open any source, bundles, scene files or KEY.json.

## How I tested

All runs are under `reviews/village/runs/<game>-<run>/`. The scripts are in `reviews/village/scripts/`, and contact sheets built from the screenshots are in `reviews/village/sheets/`.

| Run | What it does |
|---|---|
| `default` | The harness's default village script, run on every game (E was run twice: `E-default`, `E-default2`). |
| `explore` (`explore.json`) | Runs to the plaza, bumps into things, turns, slides along walls, jumps, drags and presses Q. |
| `cam` (`camtest.json`) | Tests each way of turning the camera: left drag, right drag, holding E, pitch drags. |
| `edge` (`edge2.json`) | Sprints 15–25 s in each of the four directions to find the edge of the world. Run on A, C, D, E and F; B was already covered by `B-explore`. |
| `look` (`looktest.json`) | B, C and F only: explicit click, then pointer-lock mouse-look and pitch, walking toward the camera, jump, E. |
| `wall` (`wall-b.json`) | B only: walks into houses and trees to check the camera. |

**Console:** none of the games logged an error. B, C and F get 37–39 404s for optional files (`*.motion.json`, `sliders.json`); they are handled quietly, so I don't count them as bugs.

**Harness caveat:** the harness's first click sometimes sends a large mouse jolt. In some runs this left the camera of B, C, E or F at an odd angle: ground level looking up, or straight down. Since a real player's first mouse move can do the same, I count a too-loose pitch range as a real but moderate problem, not a disaster.

## Scores

| Game | Visual quality | Visual bugs (10 = none) | Game feel | Completeness | Gameplay bugs (10 = none) | Fun | **Overall** |
|---|---|---|---|---|---|---|---|
| **D** | 7.5 | 7 | 7 | 9 | 9 | 7 | **7.5** |
| **E** | 7.5 | 6 | 6 | 9 | 8 | 7 | **6.5** |
| **C** | 8.5 | 4 | 4 | 8 | 2 | 6 | **5** |
| **B** | 8 | 5 | 5 | 7 | 2 | 6 | **5** |
| **A** | 6 | 3 | 6 | 7 | 8 | 4 | **4.5** |
| **F** | 8 | 3 | 4 | 8 | 2 | 5 | **4.5** |

**Ranking:** 1. D, 2. E, 3. C, 4. B, 5. A, 6. F.

C and B are close: C has more village, but its camera fails worse. A ranks above F because, although its hero looks broken all the time, nothing in A breaks the game.

---

## D — 7.5/10, the most complete and best-behaved

**Visual quality (7.5):** a bright low-poly village with five houses in different colours, all with shutters, doors and steps. It has chimney smoke made of puffs, a covered well with water and a bucket, benches and lamp posts around a plaza, a striped market stall with fruit, hay bales, crates, barrels, a fenced vegetable garden, a cart, flowers, rocks and a mix of pine and broadleaf trees (`D-default/006`, `011`). It is coherent and charming. The lighting is plain daylight with soft shadows; it lacks the mood of B, C and F.

**Visual bugs (7):** nothing floats or sinks. The camera does not avoid obstacles, so it passes through roofs and props:
- a big brown slab (a roof or cart) fills half the screen in `D-default/015`;
- the camera ends up inside the hay bales in `D-default/019`;
- a roof covers the view in `D-explore/032`.

**Game feel (7):** movement is smooth and the walk cycle matches the speed. You can turn the camera with Q/E and with the mouse (`D-cam/014`, `D-explore/020`). Collisions with the well, houses, benches and hay bales are solid, and the character slides along obstacles. The world has a round boundary that you slide along cleanly (`D-edge`: the path curves from x 18 → 30 → 9 while holding S). Jumping works (y 0.92 → 1.77). The on-screen help is clear.

**Completeness (9):** everything the prompt asks for, plus generous props.

**Gameplay bugs (9):** no errors, no falling, no stuck spots apart from normal walls.

**Fun (7):** the most "lived-in" place to walk around.

**Top problems:** the camera clips through roofs and props; the lighting is flat.

## E — 6.5/10, lovely details, loose camera

**Visual quality (7.5):** a cobbled plaza around a stone well with blue water, five houses with magenta trim, chimney smoke, low-poly 3D clouds, a pond with stones and reeds, a market stall, log piles, crates, barrels and benches (`E-default/006`, `E-default2/017`, `E-edge/027`). The character has a backpack and a walk cycle. It is warm and detailed.

**Visual bugs (6):**
- the camera passes through the well roof, house roofs and trees (`E-explore/020`, `029`, `032`);
- the character's body clips into the rim of the well (`E-explore/014`);
- the pitch range is far too loose. In the first default run, one mouse jolt sent the camera straight down at the start of walking (`E-default/008`–`025`, top-down for the rest of the run). In the second run, mouse-look dropped it to ground level looking up at the sky (`E-default2/017`–`021`).

**Game feel (6):** movement and collisions are good when the camera behaves. Q/E turning and mouse-look both work. There is a round boundary at about radius 46 (`E-edge`). The camera instability above is the main thing hurting the feel. In the top-down run, forward movement stalled: the default walk-forward moved only 1.57 units.

**Completeness (9):** everything the prompt asks for, plus extras.

**Gameplay bugs (8):** no errors and no falling. The character stops dead at the boundary instead of sliding along it (stuck at (45.6, −3.9) while holding S, `E-edge`), but that is at the world's edge.

**Fun (7).**

**Top problems:** the camera pitch can go fully top-down or down to the ground; the camera clips through roofs, trees and the well.

## C — 5/10, the prettiest village, but its camera and edges break

**Visual quality (8.5):** the richest scene of the six. It has six or more varied houses: a log cabin, half-timbered houses, a tall magenta house and a three-storey inn with lit windows. A dirt-path plaza holds a red-roofed well, benches, lamp posts, a signpost, crates, barrels and rocks, all inside a pine forest at sunset with dense grass and flowers (`C-default/005`, `014`, `018`). The hero is fully animated: run cycle, cape, sword, tucked jump.

**Visual bugs (4):**
- when the character presses against a house, the camera collapses into its neck and chin and fills the screen for as long as you stay there (`C-explore/019`–`025`);
- the well roof covers the bottom-left of the screen (`C-default/025`);
- an unlabeled pink bar sits in the top-left corner;
- after the startup jolt the camera can sit at ground level looking at the sky, and in testing I couldn't move the pitch back (`C-edge/003`–`007`).

**Game feel (4):** movement, the run animation and the character turning to face where it goes all feel good. But the character got stuck on a house: W+D slid only 0.85 units and the camera stayed in its head for about 20 s (`C-explore`). There is no controls help on screen. Mouse-look worked in some runs and not in others.

**Completeness (8).**

**Gameplay bugs (2):** there is no world boundary. Sprinting out of the village drops the hero off the edge into endless falling with no respawn: y reached about −54,000 (`C-edge`, from about x = −86).

**Fun (6):** a beautiful place to look at, until the camera or the edge breaks it.

**Top problems:** falling off the world forever; the camera inside the character's head at walls; no controls hint.

## B — 5/10, the most atmospheric, but you can walk off the world

**Visual quality (8):** a sunset sky, rolling grassy hills full of flowers, lit windows, a red two-storey house, half-timbered cottages, a well, fences, apple and birch trees, and the same well-animated caped hero as C and F (`B-default/005`, `010`, `014`). The hero's run, jump-tuck and facing direction are the best character work in this set (`B-look/034`, `036`). There are fewer houses (about four), and you start off to one side of the village rather than in it.

**Visual bugs (5):**
- with an obstacle behind it, the camera snaps in until it almost touches the head (`B-wall/017`) or ends up inside a pine tree (`B-wall/020`);
- it sometimes starts at ground level looking up (`B-look/007`–`021`);
- there is an unlabeled pink bar in the top-left corner.

**Game feel (5):** the character feels good, but the camera swings and changes angle on its own. Left-click swings the sword (`B-cam/010`), which is surprising when you only meant to look around. There is no controls help on screen.

**Completeness (7):** houses, well, trees, props and a character are all there, but the village is smaller and spread out.

**Gameplay bugs (2):** the hero runs over the edge of the hill and falls forever with no respawn: y went 3 → −56 → −5,775 (`B-explore/025`, `028`).

**Fun (6).**

**Top problems:** falling off the world forever; an unstable camera; no controls hint; an unexplained HUD bar.

## A — 4.5/10, solid, but the hero's head floats beside its body

**Visual quality (6):** a clean, coherent low-poly village. Three half-timbered houses with window boxes face a round plaza with a covered well, benches, lamp posts and a market stall, among barrels, logs and trees (`A-default/006`). It is pleasant but sparse and flat-lit next to D and E.

**Visual bugs (3):** the player's head is detached. It floats about a body-width to the side or front of the headless torso and moves with it, and it is visible in almost every frame (`A-default/006`, `009`, `018`, `021`, `025`; `A-explore/018`, `040`; `A-edge/019`, `023`). The camera also goes through the market-stall awning (`A-default/011`) and lets trees hide the player (`A-edge/027`, `031`).

**Game feel (6):** movement is fine and collisions are firm (houses, barrels, the well). There is an invisible square boundary at ±37.6. Q/E turning works; drag-look did nothing in my tests.

**Completeness (7):** only three houses, but everything the prompt asks for is there.

**Gameplay bugs (8):** no errors and no falling. You get stuck only against walls, which is normal.

**Fun (4):** the headless hero is the first thing every player will notice.

**Top problems:** the detached floating head; a small village with flat lighting.

## F — 4.5/10, nice art, worst camera

**Visual quality (8):** the same sunset look as B and C. It has a three-storey inn, a magenta cottage, a tall grey house, a log cabin, a well, a picket fence, a forest, lit windows and lamp posts (`F-default/005`, `009`, `014`), plus the animated caped hero.

**Visual bugs (3):** in the default script itself, walking up to the inn door and moving the mouse collapses the camera into the hero's neck and chin. That happens in `F-default/018`–`028`, the last ten seconds of the run, and again in `F-explore/015`–`025`. The camera also often sits at ground level looking up (`F-edge/003`–`011`, `F-look`). There is an unlabeled pink bar.

**Game feel (4):** in one run the hero didn't move for 13 s with W held at spawn (`F-edge`, "north" stayed at (−1.6, 13.1)). Wall sliding barely works. There is no controls help on screen.

**Completeness (8).**

**Gameplay bugs (2):** you fall off the world forever, with y down to about −31,000 (`F-edge`, from about z = −72).

**Fun (5).**

**Top problems:** the camera inside the hero's head, even in a normal walk to a door; falling off the world; getting stuck at spawn.

---

## Patterns across the set

- **B, C and F share the best art and character animation, but all three lack a world boundary** (you fall forever) **and have a camera that collapses into the hero at walls.** None shows any controls help, and all have an unlabeled pink bar.
- **A, D and E share a simpler, flat-lit low-poly style, but they are robust.** All three have boundaries, firm collisions and on-screen controls. D is the cleanest; E has the most charm but the loosest camera; A is let down by one very visible bug, the floating head.
- **The camera is the weak point everywhere.** No game keeps it out of roofs and trees cleanly, and B, C, E and F all allow extreme pitch angles.

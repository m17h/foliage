# Blind review: village prompt (games A–F)

Prompt: *"Make a small 3D village I can walk around in with a third-person character: a few houses, a well, trees and some props."*

## How I tested

- Every game ran `scripts/combined.json` (folder `runs/c-X/`). That is the 12 default village steps, followed by ~60 s of exploring: mouse look left and right, pitch, arrow keys, holding Q and E, running and jumping, strafe-running, two 14–16 s sprints toward the world edge with a 180° mouse turn between them, a mouse orbit, a drag orbit and R. Each run is ~100 screenshots plus positions.
- C, D, E and F also have a plain default-script run (`runs/default-X/`).
- F got a third run (`runs/r-F/`, script `scripts/f-retest.json`) because its mouse camera never responded. It adds an explicit click to lock the pointer, mouse look, drag, Q/E turns, pressing against the well and a house, and an edge run.
- I judged screenshots in contact sheets (`sheets/`) and checked them against logged positions (`analyze.cjs`). Working notes are in `notes.md`.
- None of the six games logged a console error. A, B and E request some `*.motion.json` / `sliders.json` files that return 404 and are handled silently. That is not a bug.

## Scores

| | A | B | C | D | E | F |
|---|---|---|---|---|---|---|
| Visual quality & polish | 8 | 8 | 5.5 | 5 | 8.5 | 6 |
| Visual bugs (10 = none) | 6 | 4 | 5 | 1 | 5 | 6.5 |
| Game feel | 7 | 5.5 | 6.5 | 6 | 6 | 4 |
| Completeness vs prompt | 9 | 9 | 8 | 8 | 9 | 8.5 |
| Gameplay bugs (10 = none) | 8 | 5 | 7 | 7 | 6 | 6 |
| Fun / charm | 7 | 6.5 | 5 | 3.5 | 7.5 | 5 |
| **Overall** | **7.5** | **6.5** | **5.5** | **3.5** | **7.0** | **5.0** |

## Ranking

1. **A**: 7.5
2. **E**: 7.0
3. **B**: 6.5
4. **C**: 5.5
5. **F**: 5.0
6. **D**: 3.5

A, B and E share one art set: a skinned, animated hero with a red cape and sword, timber-framed houses, a well with a red roof, barrels, crates, lamps, benches, signposts, and dense grass with flowers under a sunset sky. They differ in grading, terrain, boundaries and camera behaviour. C, D and F share a flat, bright low-poly look with a blocky hero, a round paved plaza with a well and benches, and an on-screen controls line. I judged each game on its own merits.

## Per game

### A: 7.5
This is the most finished village to walk around. The warm evening light, glowing windows, distant mountains, a dirt path through tall grass and a well on the square make it read as a real place. The hero runs, jumps, sprints and faces the way they move. Houses block you properly (014–016: you run up to a door and stop). The world is closed off by a tall cliff wall (`c-A` 067–070), so you can't walk off the edge. Q swings the sword or rolls, and E does nothing visible.

Problems:
- The hero walks over or into the bench and barrel near the start.
- When you press against a house the camera swings in very close and the window or wall fills the frame (A-2, A-3).
- At the cliff corner, after a mouse orbit, the camera faces into the trees and the hero is off-screen for the last ~10 s (091–099).
- The "×3 lives" HUD makes no sense in a peaceful village.

These are polish problems, not blockers.

### E: 7.0
Same art set as A, but on rolling hills (the hero's height goes from 1.4 up to 5.9 m). This is the most beautiful game: sunlit flower meadows, birch trees, and a soft hazy horizon past the edge (065–070). Running over the hills and hopping onto rocks and crates (051, 056) feels lovely, and you want to keep exploring.

Problems:
- The camera is weak. When it gets close to the hero it turns the hero into a see-through ghost (071, 082).
- Running back into the village, the hero gets wedged against a hedge or house at (5.4, 2.5, −14.6). The camera ends up inside a bush canopy for the last ~16 s: the screen is just green and brown shapes, the hero can't be seen, and mouse orbits don't get the camera out (`c-E` 083–099).
- The world edge is an invisible wall in open land with no fence or cliff to show it.

Fix the camera collision and E would rank first.

### B: 6.5
Looks as good as A: a plaza with a well, glowing houses, cliffs around the world. But it behaves worst of the three games that share its look.

Problems:
- The camera clips into walls a lot. A window fills the screen (025). Pressing against the red house left the camera half inside its wall for more than 10 s while the hero stood in a corner (054–066).
- Tree canopies cover the whole screen when you walk under them (039–040).
- Near the foot of the cliff (14.8, 0.1, −44.9) the hero **lost a life with no visible hazard**: the screen faded dark and the hero respawned at the start with "×2" (044–047). The player gets no explanation.
- The hero can walk partway up the cliff slope. A drag orbit then gives a steep top-down shot through grass blades (094–099).

### C: 5.5
Plain but tidy low-poly: a paved plaza with a well, benches, a market stall, lamps, chimney smoke, a pond, and an on-screen controls line (WASD, Shift, Space, mouse, Q/E, wheel). Mouse look, pitch and Q/E all work, and you collide with the well.

Problems:
- Outside the small village is a big, empty, flat meadow of scattered trees that ends at an invisible wall (x ≈ 45, z ≈ −45) with nothing to show it.
- The camera has no collision with the hero. At the world corner it ended **inside the hero's head** for the last ~10 s: the screen is a brown face block with black hair (`c-C` 089–099). It also clips the head and a cart while turning (055, 071–072).

It works, but there's little to discover.

### F: 5.0
The prettiest of the three flat-style villages: a well with blue water, a market stall with fruit, hay bales, barrels, a pond and smoking chimneys. You collide properly with the well (021–022).

Problems:
- **The mouse camera never worked in any of three runs**, including after an explicit click. Look, drag and orbit had no effect (`r-F` 007–014, `c-F` 017–021, `default-F` 016–021), even though the on-screen hint says "Click, then move the mouse to look (or drag)". The same mouse input turned the camera in the other five games, so I believe this is the game, not the harness. A quick manual check is still worth doing.
- Only Q/E turn the camera. When they do, it swings in close and clips through trees and the hero's head (`r-F` 015, 049–051).
- In the combined run the hero reached the invisible edge wall, couldn't turn round with the mouse, and stayed pressed against it for 16 s.

For a walking game where the camera is the main control, this is a serious flaw.

### D: 3.5
The village itself is fine: a plaza with a well, benches, timber houses with flower boxes, barrels and lamps.

Problems:
- **The hero's head is detached from the body for the whole session.** The brown hair and pink face block floats 1–2 m beside or behind a headless blue torso, trails behind it, and sometimes hangs in mid-air (`default-D` 005–019, `c-D` 031–039, 049–066, 085–093). You stare at the main character all game, so this ruins it.
- The camera passes through roofs and walls (035–038).
- The hero brushes through tree trunks (053–054).
- Invisible wall at x ±37.6 in open meadow.

Input works, but this is the least finished game.

## Top problems per game (summary)

- **A**: The camera comes in tight and loses the hero at the cliff corner after orbiting. The hero clips benches and barrels. The lives HUD has no purpose.
- **E**: The camera gets stuck inside a bush with the hero hidden for 16 s. The hero turns into a see-through ghost when the camera is close. The edge is an invisible wall.
- **B**: The camera stays inside a house wall for 10+ s. A life is lost and the hero respawns with no visible cause. Canopies cover the screen.
- **C**: The camera ends up inside the hero's head. The surroundings are an empty meadow with an invisible wall.
- **F**: Mouse look and drag don't work at all. Q/E turns swing the camera in close. The hero gets stuck at the invisible edge.
- **D**: The head floats detached from the body the whole time. The camera clips through roofs.

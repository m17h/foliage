# Arena blind review (games A–F)

Prompt: *"Make a small 3D arena game: a player who can run and jump, some crates to hide behind, and two enemies that chase the player."*

## How I played them

Every game got the same four runs (scripts in `scripts/`, outputs in `runs/`):

| Run | What it does |
|---|---|
| `default-X` | The harness default arena script (run, jump, mouse look, sprint, idle). |
| `full-X` (`scripts/full.json`, ~80 s) | Run forward while spamming jump onto crates, run into two walls and jump at them, sprint-kite in a full circle, try attack keys (F, E, click), idle 22 s to get caught, then try R, Enter and Space to restart. |
| `flee-X` (`scripts/flee-escape.json`, ~75 s) | Sprint away from the enemies in two full laps of the arena. Then try to escape, with a restart before each wall: hold each direction (right, left, back, forward) and jump every 0.4 s into the wall. |

Positions came from the games' position hooks; I also looked at many screenshots per run. **No game logged a console error.** A, E and F each had one 404 for an optional `sliders.json` that did no harm.

## Scores

| Game | Visual quality | Visual bugs (10 = none) | Game feel | Completeness | Gameplay bugs (10 = none) | Fun | **Overall** |
|---|---|---|---|---|---|---|---|
| **C** | 5 | 8 | 7 | 8 | 8 | 6 | **6.5** |
| **A** | 7 | 5 | 6 | 7 | 5 | 6 | **6** |
| **F** | 7 | 5 | 6 | 7 | 5 | 5 | **5.5** |
| **D** | 4 | 7 | 5 | 7 | 7 | 4 | **5** |
| **E** | 5 | 4 | 6 | 7 | 4 | 5 | **4.5** |
| **B** | 4 | 7 | 6 | 9 | 2 | 6 | **4** |

**Ranking:** 1. C · 2. A · 3. F · 4. D · 5. E · 6. B

Two families of games showed up (judged separately, on their merits):
- **A, E, F:** rigged, animated knight characters with swords, textured crates, a health bar, lives, and a "Game over / Try again" panel. All three share one serious layout flaw: an **open gap in the wall at one corner** (on the −x side, at the −z end) that you can run straight through into the void. All three also have **climbable walls** and an orbit camera that **jams into walls**.
- **B, C, D:** capsule characters, a fixed high camera, a survival timer and a "Caught!" screen. B and C add a line-of-sight hiding mechanic.

---

## C — 6.5 (rank 1)

**What it is:** blue capsule player; two red capsule chasers with eyes and "!" / "?" alert icons; textured wooden crates of several sizes; a large arena (±24); HUD with Time, Best and Spotted/Hidden; a controls hint at the bottom.

- **Visuals (5):** The crates are textured and nicely stacked into cover, and the alert icons are charming. But the floor is **hot pink with a green grid**, which is garish and makes the whole game look like a debug scene. The pink floor also continues past the low grey walls.
- **Visual bugs (8):** None serious. The floor runs past the walls, and the "Caught!" text sits on a dimmed scene with no panel.
- **Feel (7):** Responsive. The jump gets you onto crates (y ≈ 2.1). The enemies clearly chase, cut corners and stay 2–3 m behind a sprinting player (`flee-C` 6–20 s). Breaking line of sight shows "Hidden" and the enemies switch to a "?" search state (`full-C/shots/005`).
- **Completeness (8):** Covers the whole prompt. It has a survival timer and best time, one-hit "Caught!", and restart with Space, Enter or R. There are no lives and no win state, but the best time is a real goal.
- **Gameplay bugs (8):** The walls held in all four directions under jump spam (`flee-C`, x stops at ±24.1). One small issue: Space both jumps and restarts, so if you jump the moment you're caught, the game restarts instantly and skips the Caught screen (`full-C` 15.3 → 16.8 s).
- **Fun (6):** Tense and readable. Fleeing lasted about 15–31 s, which is a fair challenge, and hiding works. It's thin on variety, but it's the most solid loop of the six.

## A — 6 (rank 2)

**What it is:** a knight in a red cape; two red-uniformed sword enemies; a grass floor; textured stone walls with lit torches; a health bar, lives (× 3) and a "★ 0/2" counter.

- **Visuals (7):** The best-looking game of the set: real animated characters (run, jump, sword-swing poses), a damage flash, a dim on death, warm torch light, textured walls. It loses points for a T-pose-like arms-out pose when jumping or falling (`full-A/shots/005`) and a stray untextured grey slab at one corner (`full-A/shots/022`).
- **Visual bugs (5):** The camera often ends up inside or flush against walls, with half or all of the screen filled by wall texture (`full-A/shots/029`, `031`, `010`). The open corner shows the grey void (`flee-A/shots/017`).
- **Feel (6):** Movement and jump feel good. You can climb crates and even reach the top of the wall (y ≈ 2.6). The enemies chase convincingly and surround you. Mouse orbit works. The wall-hugging camera hurts.
- **Completeness (7):** The prompt is covered, with health, 3 lives, respawn and a polished Game Over panel; Space or Enter restarts and resets lives (`full-A` 72.6 s). But the **"★ 0/2" counter never changes and no stars exist anywhere I could find**. That looks like a goal, but there is nothing to collect. You also can't fight back: F, E and click do nothing.
- **Gameplay bugs (5):** You can run out through the corner gap (`flee-A` 28.9 s, y = −5) and jump over the right-hand wall (40.9 s, x = 13.1 > 12). Both drop you into the void, respawn you and cost a life. It isn't a soft lock, but it's a hole in the arena.
- **Fun (6):** Real pressure: health drains fast and you go from 3 lives to Game Over in about 60 s of careless play. With no win state, and a star counter that promises one, it feels unfinished.

## F — 5.5 (rank 3)

**What it is:** the same kit as A, with a gravel and raked-sand floor, stone walls, green-skinned caped enemies, and no torches.

- **Visuals (7):** Attractive floor and walls, distinctive enemies. The large dark shadow blotches across the floor are odd (`default-F/shots/024`).
- **Visual bugs (5):** The camera buries itself in walls even more often than in A: several frames in `full-F` (011, 026) are nothing but wall texture. The missing wall at the −x/−z corner opens onto grey void (`flee-F/shots/017`), and the character goes into a T-pose while falling (`018`).
- **Feel (6):** The same as A. Jumps are on the low side (about 1 m), so crate climbing is harder.
- **Completeness (7):** The same as A, including the dead "★ 0/2" counter.
- **Gameplay bugs (5):** You can run off the edge at the corner gap (`flee-F` 28.9 s, z = −17, y = −6.5); you respawn and lose a life.
- **Fun (5):** The same loop as A, with more camera frustration.

## D — 5 (rank 4)

**What it is:** a blue capsule player; two red capsule enemies with horns and glowing eyes; flat brown boxes with a single diagonal stroke as crates; a pink grid floor; a ±20 arena; Time and Best in the HUD.

- **Visuals (4):** Plain, untextured boxes on the same garish pink grid floor as C. The horned enemies add a little character. There's no on-screen controls hint, and the Caught text floats with no panel or dimming.
- **Visual bugs (7):** None beyond the plainness.
- **Feel (5):** Controls respond and you can hop onto crates, but the enemies are too fast for the space. In the default run you're caught at **7 s before you've pressed anything**: the enemies start chasing as soon as the page loads, from about 15 m away. Fleeing lasted about 5–9 s (`flee-D`: four separate attempts).
- **Completeness (7):** Run, jump, crates, two chasers, timer, best time, Caught screen, and restart with R or Enter (Space doesn't restart). There's no lives or hiding feedback.
- **Gameplay bugs (7):** The walls held everywhere (x stops at ±20.6), and there were no errors. The enemies starting before the player is ready is a design bug. Enemies can also climb onto crates (y ≈ 2.2), which is fine but takes away the "hide behind crates" idea.
- **Fun (4):** Too punishing to use the crates for anything. Most runs end in under 10 s.

## E — 4.5 (rank 5)

**What it is:** the same kit as A, with a nice mossy flagstone floor but **flat, untextured brown walls and one bright hot-pink wall**.

- **Visuals (5):** The floor and characters look good; the walls look unfinished, and the pink wall clashes badly (`default-E/shots/005`). There are no torches or other props.
- **Visual bugs (4):** The pink wall, misaligned wall corners (the top edges step instead of meeting, `flee-E/shots/025`), the gap at the −x/−z corner into the void, the camera clipping into the player and walls (`full-E/shots/019`), and a T-pose fall (`022`).
- **Feel (6):** The same as A. Wall tops are easy to climb onto.
- **Completeness (7):** The same as A, including the dead "★ 0/2" counter.
- **Gameplay bugs (4):** In one 80 s run I **fell out of the arena twice** through the corner gap (`full-E` 30.4 s at y = −1.2 and 34.9 s at y = −2.8). That cost two of my three lives, and Game Over came at 36 s, mostly from falling rather than from the enemies. Respawn and restart do work.
- **Fun (5):** It works when you stay in the middle, but you lose lives to the level rather than to the enemies.

## B — 4 (rank 6)

**What it is:** a pink capsule player; red/orange/purple capsule chasers whose colour shows their state; flat brown crates; a green floor; grey walls; lives (3 hearts), a timer, Spotted/Hidden status and a controls hint.

- **Visuals (4):** Clean but bare: flat-shaded boxes and capsules. It's readable, and the state colours are a nice touch.
- **Visual bugs (7):** Nothing broken on screen, apart from the endless sky while you fall.
- **Feel (6):** Snappy movement, a fixed high camera, and a strong jump. Enemies chase well and lose you behind tall crates ("They are searching…"). Fleeing lasted 32 s without being caught (`flee-B`), which is good balance.
- **Completeness (9):** The most complete design on paper: 3 lives, a survival timer, best time, line-of-sight hiding, and a Caught screen with R/Enter to play again.
- **Gameplay bugs (2):** **A game-breaking soft lock, reproduced 2 out of 2 times.** Jumping from a crate near the wall clears the wall (`full-B` 17.1 s, `flee-B` 38–39 s). The player then **falls forever** (y = −21,000 by the end of the run). The timer keeps counting, the HUD says "Hidden", and **R, Enter and Space do nothing**, because restart only works on the Caught screen (`full-B/shots/047`). The only way out is reloading the page.
- **Fun (6) for as long as you stay inside:** a good stealth-survival loop. But one natural jump ends the session.

---

## Top problems in one line each

- **C:** a hot-pink grid floor that looks like a placeholder; Space doubles as restart.
- **A:** an open wall gap and climbable walls lead to falls; the camera clips into walls; the "★ 0/2" goal is dead.
- **F:** the same corner gap as A; the camera often buries itself in walls; the star counter is dead.
- **D:** enemies are too fast and start before you're ready (caught in 5–9 s); plain look; no controls hint.
- **E:** untextured walls plus a hot-pink wall; the corner gap made me lose 2 of 3 lives to falling.
- **B:** jumping over the wall leads to an endless fall with no reset and no working restart.

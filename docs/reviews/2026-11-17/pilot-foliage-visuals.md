# Pilot A/B: Foliage platformer — visuals and the path Claude took

Date: 2026-11-17. Scope: the Foliage arm of the live bench, `foliage-platformer-1`: visual bugs, their root causes, and how efficient Claude's build was. Movement and feel are covered by a separate review.

**Sources used**
- The full Claude Code session log: `~/.claude/projects/C--Users-owner-AppData-Local-Temp-foliage-live-bench-foliage-foliage-platformer-1/68c837e9-….jsonl`. It has every tool input, every result and the images Claude saw. (The JSONL logs each tool_use twice, which is a logging artifact. The real build was 45 calls.)
- The bench transcript, `.shots/live-bench/transcripts/foliage-platformer-1.json`.
- Reproductions on a copy at `%TEMP%\foliage-diag\proj`, plus `proj2`, a second copy with the camera start reset. They were run with `scripts/shot.mjs --name diagvis` and `FOLIAGE_ENGINE_CALLS` making `tool:` calls only (no `dev:agent` or `dev:chat`). Pictures are saved in `%TEMP%\foliage-diag\shots\run1|run2`, zoomed crops in `%TEMP%\foliage-diag\crops`, and the call lists in `shots\calls1.json` and `calls2.json`.

**The prompt was not quite the one quoted in the task.** `scripts/live-bench.mjs:61` reads: *"Make a small 2D platformer: a hero who can run and jump, a few platforms at different heights, some coins to collect with a coin counter, and one enemy that walks back and forth."* It has no "make it look nice". The good looks came from the defaults, not from being asked.

---

## 1. What went right (credit where due)

| Source | What it gave the owner |
|---|---|
| `tilemap_create {start: "hills", look: "rich", size: [72, 32]}` (one call) | The whole level: autotiled earth over cave, slopes, ledges at many heights, 3 one-way plank platforms, 2 ladders, 4 water pits, and trees, bushes, flowers, tufts and rocks. It also marked 9 places and dressed 5 of them with 2D kit things (4 coins and a chest). It returned a preview picture with coordinates. This single call is most of the "better design up front". |
| `dressBackdrop` (`src/renderer/src/tilemap/actions.ts:440`), run inside `tilemap_create` | A gradient sky, a sun with rays, drifting clouds, and mountain, hill and tree strips on parallax layers (0, 0.06, 0.12, 0.3, 0.55). This is the depth and colour that made it look "nicer" than plain Claude Code. |
| 2D kit, rich look (`builtin:kit/rich/side/*`) | A consistent pixel-art cast drawn by the engine: the adventurer (idle, walk, run, hurt and attack clips), slime, coin, chest and exit door, all in one 32 px/m look with hue-shifted tones. |
| `set_up_character {as: "platformer"}` | Kinematic body, capsule fitted to the art (0.62 × 0.92), PlatformerCharacter, Health 3, Hud hearts and FollowCamera2D in one call. |
| Gameplay kit | Claude picked **Patroller** over Enemy for "walks back and forth" (correct), set `Hud.counters: "coins"`, and coins as Pickup worked first time (the counter reached 1 in the test). |
| The guide | `engine_reference(["kit2d", "tilemaps"])` and the two gameplay questions led straight to the right tools. Claude never wrote a behavior or a sprite by hand. |

Claude's own design choices were sensible too: an arc of 3 coins over a pool, coins on the high platforms, and camera bounds on the map.

---

## 2. Every visual bug, reproduced

Each bug below was reproduced on the copy. Captures are in `%TEMP%\foliage-diag\shots\run1`: 1 = start area at distance 3, 2 = chest and tree at distance 2.5, 3 = the narrow ledge between slopes, 5 = cave, 6 and 7 = `tilemap_view` close-ups, 8 and 9 = play captures.

| # | Bug | Where it shows | Seen by the owner? |
|---|---|---|---|
| B1 | **Every tilemap tree floats** about 0.35 m above the grass. Its top-down oval ground shadow hangs in mid-air under the trunk. | run1/1, run1/6 (tilemap_view: trunk ends at row 26.87, grass at 27.22), run1/8, bench `game.jpg` | "trees floating" |
| B2 | **Characters and objects hover 0.25 m above the drawn grass**: the hero, slime, chest and exit door, the ladder feet, and the decor (rocks, flowers, tufts). Walls also stop the hero about 0.25 m before the visible cliff face. | Play positions are exact cell tops (`-7.99`, `-4.99`, `-6.99`) while the grass is drawn 0.25 lower. Seen in run1/2 (chest), run1/3 (rocks), bench `game.jpg` (hero feet about 15–19 px above the grass at 75 px/m). | Feeds "janky and weird" |
| B3 | **Slope ends stick out**: each slope's tip rises 0.25 m above the next ledge's grass and forms a spike. Its foot meets the lower ledge 0.25 m above its grass, leaving a notch with a dark triangle. | run1/3, run1/6, run1/2 | "weird corners" |
| B4 | **A see-through strip above every grass edge** (0.25 m), and one beside every cliff face. The backdrop shows through it (pale or teal bands under the grass lips, especially on 1-cell ledges between slopes). | run1/8 crop `crops/rays.png`, bench `crops/trees.png` | "weird corners" |
| B5 | **Earth meets cave in hard square stair-steps**, with no transition. | run1/5, run1/8 (bottom right) | "weird corners" |
| B6 | **Vertical seams and rectangular light and dark blocks in the earth**: columns under a higher surface are drawn darker, so every step in the surface becomes a straight vertical seam with square corners. | run1/5, run1/8 (seam under the ledge step), bench `game.jpg` | "weird corners" |
| B7 | **Water pools look like top-down puddles**: wavy rounded blobs with gaps to the pit walls and floor. The backdrop shows through the gaps. | Claude's own last capture `…-ibk169.png`, run1/4, run1/9 | yes (pools) |
| B8 | **Trees overlap other things**: one tree straddles a slope (40,20); one is drawn over a 2-cell cliff, its shadow and canopy painted in front of the earth (5,26); one sits half outside the map (0,28); and the chest stands in the same cell as a tree's trunk (40,20). | run1/1 (shadow drawn over cliff), run1/2 (chest in front of trunk, tree over slope), map dump | "floating" and z-order |
| B9 | **The near backdrop's pines float over pits and low ground**. The strip's bottom is fixed 2.5 m below the start, and parallax 0.55 moves it vertically, so its trunks and bases slide against the terrain and show in every dip. | run1/8 crop, bench `editor.png` (pines standing over water), run1/9 | "trees floating" (some of them) |
| B10 | **The world disappears** (only sky) when the scene camera's saved start is far from the player. This is what Claude saw for about 20 calls. | run2/1 and run2/2: the editor at [0, -4] and [-20, -5] shows only sky with the camera start at (0, 0). run2/3: in play, every backdrop layer is gone. Claude's `…-hdm6lr.jpg` and `…-rb3n7a.png`. | Fixed by Claude before handoff, but any later camera move brings it back |
| B11 | Minor: the player start is on a slope cell (3,27), and the slope tip of B3 is right there on the first screen. | run1/6 | — |

---

## 3. Root causes

### B2, B3, B4 (and half of B1): side-view ground is drawn 1/4 cell inside its cell, but its collider fills the whole cell
- `sideTile` (`src/shared/tilemap/art/shapes.ts:459`) shapes each piece with `blobMask(t, mask, t/12, seed)` (`src/shared/pixel/tiles.ts:457`). There `r = 0.5`: an open side's edge crosses at **half of the half-cell**. With N open, rows 0–7 of a 32 px tile are transparent, so the grass top sits 0.25 m below the cell top. Open left and right sides are inset the same way. This is the top-down blob convention, where a transition meets its neighbour mid-cell. In side view it is wrong: nothing lies above the surface for the ground to meet.
- The colliders are full-cell cuboids (`src/runtime/tilemap/runtime.ts:216`). So physics, `place_objects` points, `tilemap_create` dressing and `startPoint` (`actions.ts:120`, feet = cell boundary) all put things on the cell top. Everything therefore stands 0.25 m above the grass you see.
- Slopes (`slopeTile`, `shapes.ts:509`) are full-cell diagonals from corner to corner. Their ends sit at cell boundaries, so they miss the inset flat surface by 0.25 m at both ends (B3). Slope cells also count as "same terrain" for the earth around them (`autotile.ts:241`). That is right for the earth below, but the 1-cell ledge between two slopes still gets inset corners on both sides (the nub and the vertical outline in run1/3).
- **Engine gap.** Claude's numbers were right: it put the slime at the cell top, and the engine itself put the chest there.

### B1: the tree art
- `side-tree` reuses the **top-down oak** drawing (`src/shared/tilemap/art/sprites.ts:314-330`). Its trunk stops at `H - 2u` (4 px above the picture's bottom), and it draws a top-down `groundShadow` ellipse centred `3u` above the bottom. Add the 0.25 m surface inset from above and the tree floats about 0.35 m with a shadow in mid-air. In top-down view that ellipse lies on the ground; in side view it hangs in the air.
- **Engine gap** (the art).

### B5: earth meets cave with no transition
- In side view, solids never blend. `autotile.ts:242` treats any solid neighbour as the same terrain, and line 253 skips the "lower terrain" stack when `side`. So earth and cave just butt up against each other. The generator puts cave a fixed 5 cells (plus a small noise term) under the surface (`generate.ts:752`), so the boundary copies every surface step as a hard staircase.
- **Engine gap** (autotile rules plus generator).

### B6: vertical seams in the earth
- Side-view shading darkens a cell by `d`, the number of solid cells above it **in its own column** (`autotile.ts:268-279`). Two columns whose surfaces differ by 3 cells are about 20% different in brightness at the same height, so each surface step becomes a seam and the cave staircase gets square light and dark corners.
- **Engine gap.**

### B7: water
- `side-water` is kind `ground` with edge style `rim` (`atlas.ts:197-216`, via `edgeTile`). It gets the organic top-down blob shape (rounded corners, wavy edges), and pit walls don't count as water neighbours. So in side view the pool is a puddle floating inside the pit.
- **Engine gap.**

### B8: trees in odd places
- The `hills` plants pass (`generate.ts:792-801`) checks only that the tree's own cell is empty. It doesn't check its 3 × 4 footprint: there could be a slope, a raised cliff, or the map edge. `g.place('chest', W*0.55, …)` ignores what is already there. Objects are drawn on the details layer after ground (`render.ts:57`, `autotile.ts:337-350`), so a footprint over a cliff paints over the earth.
- **Engine gap** (generator).

### B9: near pines float
- `dressBackdrop` places each strip at a fixed height relative to the player start (`actions.ts:463-468`, near trees: bottom 2.5 m below the start's feet) and gives it parallax 0.55 in **both** x and y. On a hills map the ground ranges about ±6 m around the start, and the camera follows vertically. So the strip's base is exposed over every pit and low ledge, and slides as you climb. The strip has nothing under its bottom edge.
- **Engine gap** (backdrop design).

### B10: the world vanishes (Claude's long detour)
- `tilemap_create` reports *"the player … and the FollowCamera2D camera were moved there"* (`src/renderer/src/engine-rpc/tilemap-handlers.ts:53`). But `fitSceneToMap` (`actions.ts:91`) only moves entities that **already** have PlatformerCharacter or FollowCamera2D. The 2D template had neither, so the camera stayed at (0, 0) while the backdrops were laid out for a camera at the start (-32.5, -12).
- `set_up_character` then added FollowCamera2D to the camera without moving it to the player and without bounds. Claude added the bounds by hand.
- Parallax is measured from the scene camera's saved start (`layers2d/math.ts:33-37`). With the start 32 m away, every layer is drawn far off. I reproduced the world disappearing entirely from the editor viewport (run2/1 and run2/2) and all backdrops vanishing in play (run2/3). I didn't isolate the exact draw path that hides the parallax-1 world. `visibleChunks` (`tilemap/view.ts:235`) looks correct, so the cause is somewhere in the compositor's per-layer cameras. This needs its own focused test.
- **The tool text is false here, and two engine steps don't agree.** Claude was misled twice: first it blamed "capture before the map loaded", then the sky backdrop. Then it found the cause and fixed it by moving the camera start.

---

## 4. Claude's path

Timeline of the 45 calls, from the session log:

| Calls | What | Verdict |
|---|---|---|
| 1–5 | describe_scene, `engine_reference(kit2d, tilemaps)`, `tilemap_create hills` | Efficient. One call produced the level. |
| 6–8 | 2 gameplay reference questions, describe_scene, tilemap_view with probes | Fine. |
| 9–14 | `place_objects` (7 coins, slime, exit door), create the hero, Patroller, `set_up_character`, Hud counters | Efficient. |
| 15–38 | **The blank-view detour** (about 20 calls): play, capture, two running probes, describe the backdrops, capture_editor, **Bash `python`**, Grep and Read of the scene file, stop, captures, bounds, an attempt to disable the sky (refused: locked), the layers reference, 4 captures, move the camera start | Caused by B10. Most of the 13 play_game calls and 9 captures are here. |
| 39–45 | Re-test, two captures of the right end, one close capture, summary | The verification pass. It missed B1–B9 (see below). |

**Why 13 play_game calls?** Only 4 were real test runs. Four were separate `mode: "stop"` calls (play_game has `stop: true`, and the tool could stop the game itself before `capture_viewport`). Two were errors. Two were `mode: "running"` probes just to read the camera position. One was a second capture right after a run that had already captured.

**The 4 errors**
1. `play_game {mode: "running", input, entities: false}` was refused with *"sinceConsoleId and entities are for the report without input; with input, use watch."* Claude never passed `sinceConsoleId`, so the message is confusing. `entities: false` is harmless and should be ignored, not refused.
2. `Bash: python -c "…json.load…"` failed with `python: command not found`. Claude wanted the scene's top-level fields (the `layers`), because **`describe_scene` doesn't report layers** (parallax, lock, fill): its summary is path, environment and entities only. Python is Claude's habit for one-off JSON reading, and nothing told it this Windows machine has no Python. Node is always there with Electron. It recovered with Grep and Read.
3. `play_game {waitMs, capture, entities: false}` with mode start was refused (*"entities: only for … mode running"*). This is the same over-strict validation as error 1. Claude made the same choice twice, which shows the field reads as a general "keep the report small" switch.
4. `update_entity` on "Backdrop: sky" was refused: *"locked by the user"*. The user never locked it. `dressBackdrop` creates every backdrop layer with `locked: true` (`actions.ts:459`), so the message is false. Claude's idea (hide the sky) was a wrong diagnosis anyway. The false "user" wording could make Claude stop and ask the user about something they never did.

**Why the 9 captures and 13 plays didn't catch the art bugs**
- Claude was looking for "why is the world missing", not checking the art. After the fix it said "Works now" and checked the right end for content (slime, door), not for alignment.
- Most captures were at `distance` 7–8 with `maxSize` 600, about 37 px per metre. The 0.25–0.35 m floats are 9–13 px there, small enough to miss when you aren't looking for them.
- The floating trees are plainly visible in two images Claude did see: the start-of-game capture `…-0i3zpx.jpg`, with shadows in mid-air, and the `tilemap_create` preview. No guide line or tool output asks "is everything standing on something?", and no tool reports it. The final close capture (`…-ibk169.png`, distance 4) shows the puddle-style water gap (B7), and Claude said nothing about it.
- Nothing in the guide mentions the 2D side-view checks (feet on grass, slope joints, pools, backdrop over pits). The 3D guide has *"Everything stands on the surface below it"* (ENGINE_GUIDE l.1307); 2D has no counterpart.

**Cost:** 3.5 min, 46 turns, 3.56 M input tokens (mostly re-sent images and context), $1.50 for the build. Without B10 the build would have been about 25 calls.

---

## 5. Fixes, ranked by impact

| Rank | Fix | Kind | Size |
|---|---|---|---|
| 1 | **Side-view solids fill their cell up to the open edges.** In `sideTile`, use a mask that is full up to the cell's top and open sides (keep the wobble going *inward* only, round only outer corners slightly), so the grass top is the collider top. That alone fixes B2, B3 and B4, most of B1, and the gaps where water meets earth. Bump the atlas fingerprint. Add a test: for every side solid mask with N open, row 0 (± the blade pixels) is opaque. | Engine (art) | M |
| 2 | **Side-specific tree and bush art.** Trunk to the bottom pixel row with a root flare, and no top-down oval shadow (at most a 1–2 px contact shadow on the bottom row). Reserve the oak shadow for top-down. | Engine (art) | S |
| 3 | **Generator placement rules** (`hills`, `floating`, and any side start): put a tree only where its whole footprint has flat solid ground under it, no slope or solid inside it, and lies inside the map. Keep places (chest, enemy, start) off object cells and slope cells. | Engine (generator) | S |
| 4 | **Camera and backdrop consistency (B10).** `fitSceneToMap` should move the scene's *camera* (any orthographic camera) to the start even with no FollowCamera2D. `set_up_character` should move the camera to the player and set map bounds when it adds FollowCamera2D. The `tilemap_create` text should say what actually moved. Better still, measure parallax from where the follow camera is on the first frame of play, not from its saved position. Add a focused test for "world invisible with camera start far away". | Engine + tool text | M |
| 5 | **Lint and capture modes that would have caught this.** (a) `tilemap_view`/`describe_scene` facts: "3 trees are not on flat ground: (40,20) over a slope…", and "entities whose feet are more than 0.1 m above or below a drawn surface". (b) `capture_viewport({view, overlay: "colliders"})` draws collider outlines over the art, so the hover and inset are obvious at any zoom. (c) A `check: "grounding"` (or a default line in the play report) listing things not resting on anything. | Verification | M |
| 6 | **Slope joints.** After fix 1 the full-cell diagonal meets the flat grass at the right height. Then add crest and foot pictures (the lip continuing from the flat onto the ramp), and treat a slope as surface for the earth beside it, so a 1-cell ledge between two slopes doesn't get side outlines. | Engine (autotile) | M |
| 7 | **Side-view water.** A flat top on the highest water row, waves on the surface only, filling up to solid walls and floor (count solid neighbours as water for the mask), no rounded bottom corners. | Engine (art + autotile) | M |
| 8 | **Depth shading without seams.** Measure depth as the distance to the nearest open-above cell *within a small radius*, or blur `d` across neighbouring columns, so surface steps don't become vertical seams. | Engine (autotile) | S |
| 9 | **Earth-to-cave transition.** Allow the "lower terrain" stack for side solids (a dithered or ragged edge), and make the generator's cave depth vary smoothly instead of copying the surface step for step. | Engine | M |
| 10 | **Near backdrop strips.** Fill under each strip's bottom with its base colour (or make the strip tall), and/or use weaker vertical parallax for hills and trees (e.g. `[0.55, 0.85]`), so their bases never show over pits. | Engine (backdrop) | S |
| 11 | **Tool feedback.** (a) `describe_scene` lists `layers` (id, parallax, locked, fill). (b) The lock refusal says who locked it: "locked (backdrop layers come locked; unlock the layer first)". (c) `play_game` ignores `entities`/`sinceConsoleId` where they don't apply, or names only the field actually passed. (d) Encourage `stop: true`, or let `capture_viewport` stop or ignore a running game. | Tool text | S |
| 12 | **Guide: a short 2D side-view check** after building. "Take 3–4 close captures (distance 2–3) along the path: start, a slope, a ledge edge, a pool. Feet, trees, doors and pickups rest on the drawn grass; no gaps under or beside the ground; nothing hangs in the air unless it should." Also a 2D version of "everything stands on the surface below it", with `place_objects` support for it (see 13). | Guide | S |
| 13 | **`place_objects` in side view: an `onGround` option**, on by default for kit things with colliders (enemies, doors, chests; not coins), that drops each point to the first surface below. | Engine | S–M |
| 14 | **Say that Python isn't there.** One line in the engine's system text or AGENTS.md: "Scripts: use `node -e` (Python may not be installed)". | Guide | S |

**Order to do them:** 1, 2 and 3 remove nearly everything the owner called out ("floating trees", "weird corners", much of the "janky"), for about M + S + S of work. 4 removes the 20-call detour. 5 and 12 make the next miss unlikely.

---

## Notes and caveats
- The plain Claude Code arm failed in the harness (`ENOENT …src/src/input.ts`), so the bench has no plain-arm picture to compare against.
- B10's exact rendering path (why the parallax-1 world layer goes missing in the editor) is reproduced but not pinned to a line.
- B2 overlaps the feel review: the 0.25 m hover and the early stop at walls are visual bugs that also make movement feel off.
- Nothing in the repo was changed apart from this file. The owner's project was never touched; everything ran on copies under `%TEMP%\foliage-diag`.

# Pilot: why Foliage's platformer felt "janky and weird" (movement and feel)

Date: 2026-11-17. Scope: how the Foliage pilot platformer plays and feels; the visuals have their own report (`pilot-foliage-visuals.md`).

**Project measured:** a copy of `foliage-platformer-1` in `%TEMP%\foliage-diag-feel\`. This is the state on disk after the pilot, with the follow-up undone, so the hero has no double jump.

**How it was measured:** the copy ran in a dev-hooks build of the app (`FOLIAGE_ENGINE_CALLS`, `game.play`, `game.input`, `dev:gameEval`). A recorder in the game page logged the hero at every fixed step (wrapping `character.move`) and every rendered frame: position, velocity, grounded state, motor state, animation, and camera position. Runs included scripted inputs, an autopilot that ran the level end to end twice, and targeted tests (tap vs. hold jump, coyote time, jump buffer, ledges, chunk seams, one-way platforms, stomp, side hit, first-use costs). Scripts and raw JSON are in `%TEMP%\foliage-diag-feel\` (`lib.mjs`, `tests*.mjs`, `s*.mjs`, `out/`).

**The machine runs at 240 Hz**, the same as the owner's: the pilot transcript reports `fps 239.8`.

## Verdict

The **core controller is good**. Its tuning is close to plain Claude's, and it has every feature plain Claude's has, plus some. The jank comes from what sits around the controller:

1. **A capsule collider on tile corners.**
2. **The wrong collider size** for the kit hero.
3. **No jump or fall art**, so the hero floats in its standing pose.
4. **Enemy contact that doesn't read:** knockback is braked to nothing, enemies are solid, and a dead enemy stays solid.
5. **A generated "hills" level** made of 1–2 m walls every few meters.
6. **A 70–80 ms freeze on the first coin.**

Almost none of this was Claude's tuning. The hero is `PlatformerCharacter: {}`, so every movement value is an engine default, and the collider came from `set_up_character`. **Every Foliage 2D game inherits items 1–4 and 6.**

Plain Claude's game felt cleaner mostly because it avoids all of this. It is one screen with no scrolling, a flat floor and one-way platforms only. There are no walls, slopes or corners, and the hero is a box. Its collision has nothing to snag on.

## 1. Measured movement: the controller itself (fine)

| | Foliage (engine defaults) | Plain Claude (`src/main.ts`) |
|---|---|---|
| Top speed | 6.5 m/s ≈ 7 collider-heights/s | 280 px/s ≈ 8 hero-heights/s |
| Time to top speed / to stop | 0.093 s / 0.072 s (accel 70, decel 90) | 0.117 s / 0.127 s |
| Air control | 0.75 | 0.65 |
| Full jump | rises **3.13 m**, airtime **717 ms**; v0 15.49 m/s | ≈3.8 hero heights, ≈720 ms |
| Tap jump (17 ms) | rises **0.81 m**, 350 ms | similar (jump cut 0.45) |
| Hold 50 / 100 / 150 / 250 ms | 1.20 / 1.71 / 2.15 / 2.78 m | — |
| Fall gravity | ×1.6 (snappy fall) | none (symmetric, floatier) |
| Max fall speed | 20 m/s | 900 px/s |
| Coyote time | works up to 83 ms, fails at 100 ms (setting 0.10 s) ✅ | 0.09 s |
| Jump buffer | works up to 117 ms before landing, fails at 133 ms (setting 0.12 s) ✅ | 0.12 s |
| Timestep | fixed 60 Hz, render interpolation, max 5 steps per frame | variable dt, clamped to 1/30 |
| Presses between frames | latched until the next fixed step (none lost at 240 Hz) ✅ | per frame |

Sources: `src/runtime/character2d/motor.ts` (`PLATFORMER_DEFAULTS`), `src/runtime/clock.ts`, `src/runtime/input.ts` (`fixedDown` latch), and test `s3a` (jump heights) and `s3`/`s5` (buffer, coyote).

Running on flat ground is smooth in the simulation: y holds within 0.6 mm. **Tile seams are not a problem.** The engine merges solid tiles into per-chunk boxes (`chunkShapes` → `mergeRects`). Crossing the chunk boundaries at x = −4 and x = 28 at full speed, in both directions, moved y by less than 4 mm (≈¼ screen pixel), with no grounded flicker and no speed loss (`s7`).

## 2. What "janky and weird" most likely is, ranked by evidence

### 2.1 The capsule catches tile corners (engine: collider shape and grounded rule). **Biggest.**
The hero's collider is a Rapier capsule driven by the kinematic character controller (`PlatformerCharacter` → `physics.addCharacter`: stepHeight 0.2, snap 0.2, maxSlope 50°). Its rounded bottom treats corners as ground:

- **Grounded while rising.** On the end-to-end runs, jumping up next to a riser made `computedGrounded()` go true for single steps in mid-jump: **8 of 23 `land` events fired < 250 ms after a jump, with the hero still rising at 10–13 m/s** (`s5` event log). One jump was cut into air segments of 34 ms, 67 ms and 417 ms (`s2`). Each false contact:
  - fires `land` (and anything Claude's code hangs on it);
  - restarts `sinceGrounded`;
  - zeroes horizontal speed through the "walls stop horizontal speed in the air" rule.

  So the hero rubs straight up the wall for about 150 ms before moving forward. **With a double jump on, every false contact refunds the air jump** (`airJumpsLeft = s.airJumps` on grounded), so hugging a wall becomes a climb. That last point is inferred from the code and the measured flicker; it wasn't run, because the double jump was undone.
- **Perching on corners.** Jumping straight up while pressed against a 2 m riser, the hero landed **on the corner**, 0.13 m below the ledge top, its center 0.33 m from the wall. It was counted as grounded and stood there in mid-air for the rest of the run (2.6 s, `s1`: y −9.1348 against a top at −9.0).
- **Ledge slump.** Walking off a ledge, the hero stays grounded while its rounded bottom rolls over the corner. It sinks **0.135 m (≈4 art pixels) in 3 steps**, then falls (`s7`).
- **Wall-push hop.** Holding toward a 1–2 m wall, about every 0.22 s the hero:
  - **lifts 4 cm and drops back** (grounded → air → ground);
  - has its run speed reset to 0, then builds it back up.

  This repeats for as long as you push (`s1`, t 5.5–6.0). A 4 cm hop is 2.6 screen pixels at this zoom: a visible twitch.

### 2.2 The hero's collider is the wrong size (engine: `set_up_character` default)
`src/renderer/src/characters2d/setup.ts:78` gives **every `builtin:` sprite** `PLACEHOLDER_COLLIDER`: a 0.62 × 0.92 m capsule sized for the placeholder sprout. The kit adventurer declares its own side collider, `collide.side` = capsule **0.5 × 1.5 m** (`src/shared/kit2d/items/characters.ts:46`), and is drawn about 1.45 m tall. The hero's collision is therefore **61% of its drawn height**. As a result:
- its head goes through overhangs and ceilings;
- it fits through 1 m gaps its sprite visibly can't;
- enemy contact and stomp checks only cover its legs and waist.

### 2.3 No jump, fall or land art: the hero floats standing (kit defaults)
The kit humanoid animation set (`ANIMS`, `characters.ts:22`) is idle, walk, run, attack, hurt and die, with **no jump, fall, land or climb**. `SpriteAnimator2D.show` falls back to `idle` for missing situations. Per-frame recording shows `idle` for the **whole** of every jump (`s1`, `s2`), and screenshots show the hero hanging in mid-air in its standing pose with the sword dangling (`out/s8/final-onslime.png`). This is probably the biggest single "weird" in what the owner saw, and every kit character in every 2D game has it.

### 2.4 Enemy contact (engine: motor + Patroller)
- **Knockback is braked to nothing.** `motor.launch(±4.5, 6.33)` sets the speed, but while input is off for `hurtFor` (0.35 s) the motor treats the knockback as a run it must stop. It decelerates 4.5 → 3.0 → 1.5 → 0 m/s in 3 steps: **0.15 m of push**, plus a 0.5 m hop in place (`s5` knock test). The hit reads as a twitch.
- **Enemies are solid to the player.** Both are kinematic character controllers. After a hit, the hero landed on the slime's round head and stood on it without stomping, because the 1 s safe window blocks the stomp (`s4`). Walking into the slime later, the hero climbed over it.
- **Pinning.** The slime's patrol range runs into the solid chest. When the hero was between the two, the knockback pushed into the chest and did nothing: the hero stayed at x 5.235 for 90 steps and was hit again every second (`s3`). Part of this is level placement; the engine part is that knockback has a fixed direction and there is no separation.
- **A dead enemy stays solid for 0.6 s.** `Patroller.defeat()` keeps the collider until `destroy` runs 0.6 s later. After a stomp, the bounce came back down **onto the corpse** (standing at −4.51 for 4 steps), then dropped 0.48 m when it vanished (`s3`).
- Stomping itself works: bounce 11.3 m/s, slime defeated on contact.

### 2.5 First-use freeze on the first coin (engine: no pre-warm)
The first coin froze the game for **73 ms and 78 ms** in two separate runs. Isolated (`s6`): the first `effects.spawn('magic-sparkle')` takes **27.7 ms in the call plus a 41.9 ms frame** (likely its first render). The second spawn takes 0.8 ms; sounds and the inventory cost ≈0. At 240 Hz that is about 18 frames in one jump. Another 50 ms hitch appeared once mid-level; its cause wasn't isolated.

### 2.6 The level fights the controller (level construction: generator plus Claude)
`tilemap_create` "hills 72x32" built a staircase: risers of 1–2 m every 2–6 m along the main path. The hero's step height is 0.2 m and 1 m = 1 tile, so **every riser is a stop, then a jump**.
- The autopilot needed 7 jumps per pass, most of them from a standstill against a wall. That is exactly where 2.1 is at its worst.
- The camera look-ahead swings by about 0.6 m at each stop (see 2.7).

Also:
- **Two of the four one-way platforms look unreachable by geometry** (assessed from collider positions; not tried in play): the one at x 3–7 is 4–5 m above every floor near it, and the one at x 20–24 is ≥4 m above the nearest floor. Max rise is 3.13 m, and coins sit on both.
- **No walls at the map edges.** Running past the exit (a `Teleport` with nothing to go to) runs the hero off the map at x = 36. It falls below −15 and silently respawns at the start (`s2`, t 16.7).
- **Water does nothing.** The pools are only triggers, so the hero walks along the bottom at full speed.

### 2.7 Camera: smooth, but lags and swings (engine defaults, small)
**What works:**
- The camera position is always on a whole pixel (5999/5999 frames) and never reversed.
- The on-screen hero x wobbles under a pixel (1-2-2-1 px camera steps at 240 Hz): fine.

**What doesn't:**
- With smoothing 6 the camera trails a running hero by 6.5/6 ≈ 1.1 m, so the nominal 2.5 m look-ahead nets **≈1.4 m**.
- At each wall stop the offset jumps to ≈2.0 m and falls back. The target also drops to `facing × 1.25` when |vx| < 0.5, so the view "breathes" at every riser.

**In the editor's play panel** the view was **605 × 904 px, portrait**. At pixel-perfect zoom 2 that is 9.45 m wide, so you see about 4.7 m ahead, about 0.7 s of running once lag is counted. A side-scroller in a portrait box feels cramped. The visuals report covers the art side of this.

### 2.8 Not problems (checked)
- Fixed step and interpolation: on.
- Camera smoothing: frame-rate independent (exponential with dt).
- Jump presses aren't lost between frames.
- One-way platforms: landing works, and down+jump drops through (`s5`).
- Slopes: walkable at 45°, with speed dropping to ≈4.4 m/s going up.
- No animation flicker between idle and run on flat ground. The state changes ground → air → ground during the wall-push hop, but both show `idle`, so only the 4 cm hop is visible.
- The large negative `got.y` values that appear in the raw logs while grounded (−2.4 m/s) are not real movement: the position doesn't change.

**Not measured:** feel at 60 Hz (the machine is 240 Hz); the 50 ms mid-level hitch's cause.

## 3. Root causes by owner

| Problem | Engine controller/physics | Kit defaults | Claude's tuning | Level construction |
|---|---|---|---|---|
| Corner grounding, perching, ledge slump, wall hop (2.1) | **yes** (capsule + `computedGrounded` taken as is) | | | made worse by risers |
| Wrong collider size (2.2) | **yes** (`setup.ts` placeholder rule) | kit has the right size, ignored | | |
| Idle pose in the air (2.3) | animator falls back to idle | **yes** (no jump/fall/land frames) | | |
| Knockback braked, solid enemies, solid corpse (2.4) | **yes** (motor, Patroller) | | | slime patrol runs into the chest |
| First-coin freeze (2.5) | **yes** (no pre-warm) | | | |
| Wall-every-few-meters rhythm, unreachable platforms, open edges, unwired exit, inert water (2.6) | water has no effect in PlatformerCharacter | | didn't check reachability or wire the exit | **yes** (hills generator) |
| Camera lag and breathing (2.7) | **yes** (defaults) | | kept defaults | |

## 4. Fixes, ranked by impact (S/M/L effort; ★ = should be an engine default)

1. ★ **Platformer collision that ignores corners.** **S** for the gate, **M** for the collider swap.
   - Only accept "grounded" when falling or still, and from a contact under the feet: `grounded = contact.grounded && v.y <= 0.01`. Ideally also require a downward ground ray from the feet, which `findGround` already casts.
   - Give 2D platformer characters a **rounded box** (Rapier `roundCuboid`, small corner radius) instead of a capsule.

   Together these remove mid-jump lands, air-jump refunds, corner perching, the 0.13 m ledge slump and the wall-push hop. Recheck tile slopes after the swap.
2. ★ **Corner correction and ledge assist.** **M.**
   - While rising, if only the outer ≤0.2 m of the head clips a corner, slide it sideways around the corner.
   - When jumping next to a ledge with the feet within ≈0.3 m of its top and pushing toward it, pop up onto it and keep horizontal speed instead of zeroing it.

   This is the standard platformer "forgiveness" this level needs at every riser.
3. ★ **Fit the collider to kit art.** **S.** In `characters2d/setup.ts`, use the kit item's `collide.side` / `collide.top` (0.5 × 1.5 m for humanoids) instead of `PLACEHOLDER_COLLIDER` for `builtin:kit/...` sprites. Keep the placeholder only for the sprout.
4. ★ **Jump, fall and land poses.** **S** for the fallback, **M** for the art.
   - Now: when the art has no `jump`/`fall`, show a held run frame and lean it or squash/stretch it by vertical speed instead of `idle`.
   - Then: add jump, fall, land and climb poses to the kit humanoid and creature `ANIMS`.
5. ★ **Hits that read.** **S** each.
   - Let `launch()` set a short knockback window (≈0.25 s) in which the motor applies no braking, only light air drag. That gives ≈1 m of push instead of 0.15 m.
   - Push away from the enemy's center and fall back to "up" when blocked.
   - Make enemies non-blocking for the player (pass through in `character.move`, keeping the overlap checks for stomp and hurt).
   - Turn a defeated enemy's collision off immediately in `Patroller.defeat()` and `Enemy`.
6. ★ **Pre-warm first-use costs.** **S.** At scene start, spawn each effect named in the scene's behavior params (Pickup `effect`, landing dust…) out of view, compile its materials (`renderer.compileAsync`), and decode the named sounds. This removes the 70–80 ms first-coin freeze.
7. **Level generator and checks.** **M.**
   - The side-view generator should keep the main path to a jumpable rhythm: favor 1-tile steps and slopes, and space risers out.
   - Validate reachability (no one-way platform or coin more than about 0.85 × the jump height above a floor within reach).
   - Add edge walls and have `tilemap_create` say what it built.
   - In Claude's guide: after placing coins or platforms, run a reachability check, and wire the exit.
8. ★ **Camera defaults for side view.** **S.**
   - Raise look-ahead sharpness, or cancel the lag, so the net lead equals the setting.
   - Keep the look-ahead when stopped for less than about 0.5 s.
   - Only re-aim vertically on landing (platform snap).
   - For side-view scenes, fit the play view to a landscape aspect (or size `orthoSize` from the width) so a portrait editor panel doesn't shrink the view ahead.
9. **Feel controls the user can see.** **S/M.** The PlatformerCharacter inspector already exposes every motor value under "More". Add:
   - presets (Tight / Floaty / Heavy / Arcade) at the top;
   - a "game feel" check tool for the in-app AI: this report's recorder and autopilot as an engine tool (jump heights, coyote, buffer, stuck-against-wall count, mid-jump lands, first-use hitches), so Claude can verify feel the way it verifies visuals today.
10. **Small ones.**
    - Pools: slow the hero, or let it swim, in `water` triggers.
    - Patrol ranges should end before solid props.
    - A `Teleport` with no destination should warn in Play.

**For the vision**, the defaults matter most: 1, 2, 3, 4 (the fallback), 5, 6 and 8. Every 2D game Claude or the user makes gets these for free, and none of them needs Claude to know about them. Fix 1 alone removes most of what reads as "janky".

## 5. What went right with feel (which plain Claude's lacked)
- **Fixed 60 Hz physics with interpolation** and presses latched per fixed step: identical feel at 60 or 240 Hz by design. Plain runs a variable timestep.
- **Fall gravity ×1.6 plus a jump cut**: a crisp arc with a wide range from tap (0.81 m) to hold (3.13 m). Plain has symmetric gravity, so it is floatier.
- **Coyote time and a jump buffer** that measurably work.
- **A real scrolling camera:** look-ahead, vertical dead zone, level bounds, whole-pixel motion with no shimmer, and shake on events. Plain is a single fixed screen.
- **Systems plain doesn't have at all:**
  - slopes, ladders, and one-way platforms with drop-through;
  - stomp-to-defeat with a bounce;
  - hearts with i-frame blinking and a hurt pose;
  - respawn on falling;
  - run animation paced to ground speed;
  - footsteps that change by surface (grass, wood, dirt) and landing thuds scaled by fall speed.

  Plain's hit is a teleport back to spawn.
- The owner's "better design up front" is accurate. The parts are there. The polish is missing at the contact points: corners, enemies, the air pose and the first-use costs.

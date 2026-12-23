# Smooth, with sound, from the first second

Plan item M11 (BUILD-PLAN 4m). Games froze for one to many seconds while they played, and a demo's first Play was
silent. This says what the causes were, what was changed, the numbers before and after, and what is left.

## How it was measured

`npm run bench:smooth` (README, Measuring performance) plays a game by script in the editor and as a web export, then
shows every effect, object and scene of the project once and lets lamps, a spot light and a lamp with shadows come
and go. The game itself notes every frame over 50 ms with what it waited for (`src/runtime/perf/stalls.ts`).
Eleven games: the four demos, the three test projects, and copies of the shooter, the castle and the lighthouse from the
benchmarks (the lighthouse also without the reserve of lights its agent had built against exactly this).
One PC: Windows 11, NVIDIA RTX 4070 Ti SUPER, driver 610.88, 240 Hz, Electron 45.3.1. Every run starts with empty settings.

**Correction, 2026-12-23:** empty settings are not a first run, because the graphics driver keeps shaders in a store of its own. Cause
3 and "What is left" are explained in `2026-12-23-first-run.md`: the store, filled by thousands of test runs on this PC, is what
makes new shaders slow. `npm run bench:smooth -- --first-run` measures a computer without one.

Three traps, for whoever measures next:

- The driver keeps shaders between runs, so two runs of one build differ by seconds. Compare several.
- Automated Chrome runs without its protection (the sandbox) unless told otherwise, and is then more than ten times faster at
  making shaders than a player's Chrome. The bench now runs it protected.
- The app compiles the game engine from the working tree. An older app build still plays the new engine;
  `-- --engine <folder>` plays an old one.

## Causes found

1. **The number of lights is part of every lit material's shader** (the suspect; confirmed). One lamp more, or one with
   shadows, and every material on screen needed a new shader in that frame: "point lights 8 to 11", 18 to 36 shaders, 2 to 20 s.
2. **Anything new made the page wait for its shader**: a changed material, fog, the first shadow of a kind.
3. **On this PC a shader often takes the graphics driver 1 to 7 s inside the browser's protected graphics process, and usually 0.07 s
   outside it.** The same test page shows it in Electron and in Chrome. The process burns two processor cores meanwhile, not disk.
   And the driver says "ready" too early: for up to about 1.5 s afterwards the first draw with a new shader stops
   everything. That is why freezes stayed after causes 1 and 2 were gone.
4. **Big sprite pictures** were unpacked and repaired on the page's own thread (40 to 100 ms each).
5. **The first physics step** compiles the physics engine (50 to 100 ms).
6. **The first move of a character** read all clips of its motion library (85 to 140 ms).
7. **A Play check held its keys by the clock**, so a freeze swallowed a key press and the check failed.

## What changed

- **Room for lights** (`render/light-room.ts`). Lit shaders have places for more lights than shine, filled with dark
  stand-ins; a bigger room is made in the background when one is full. There is no new maximum of lights. A dark light costs
  next to nothing, because the light loop skips it (`render/light-chunks.ts`; per draw of the test scene
  4 dark lights went from 0.073 to 0.031 ms, 12 lamps with a range from 0.166 to 0.117 ms, 12 lamps without a range from 0.166 to 0.188 ms).
- **Nothing on screen waits** (`render/warmup.ts`, `render/program-key.ts`). What needs a new shader is drawn with the
  most alike one that is ready until its own is.
- **A slow driver is given its time.** When a shader took over 0.25 s, new ones are first used once the driver is quiet.
  Quick drivers are never waited for. First uses that take long are spread over frames.
- Sprite pictures unpack off the page's thread; physics and motion libraries get ready while the game loads.
- **Play checks count the time the game ran**, not the clock.
- **The person and the agent are told.** A stop over 0.1 s is named in plain words with the object under Frame time and in the performance
  advice of `play_game`. No new tool.

## Before and after

Frames over 100 ms after the game was on screen (longest, in ms). Before is the engine of 47a835c8.

| Game | Editor before | Editor after | Protected Chrome before | after, run 1 | after, run 2 |
| --- | --- | --- | --- | --- | --- |
| A Slight Chance of Me | 9 (4,172) | 4 (638) | 11 (8,455) | 2 (2,604) | 0 |
| What the Water Kept | 1 (307) | 1 (4,579) | 1 (779) | 0 | 0 |
| Kitepost | 0 | 0 | 0 | 0 | 0 |
| Tidechime | 6 (2,499) | 0 | 7 (4,634) | 0 | 0 |
| Capsule rings | 8 (765) | 0 | 7 (1,154) | 0 | 0 |
| Lantern platformer | 0 | 0 | 0 | 0 | 0 |
| Top-down map | 0 | 0 | 0 | 0 | 0 |
| Shooter | 13 (18,209) | 10 (13,084) | 8 (18,780) | 11 (3,100) | 6 (12,223) |
| Castle | 12 (10,448) | 0 | 16 (20,324) | 0 | 2 (333) |
| Skerrylight | 0 | 0 | 0 | 0 | 0 |
| Skerrylight without its reserve | 8 (281) | 0 | 11 (537) | 0 | 1 (238) |
| **All together** | **57** | **15** | **61** | **13** | **9** |

Added up, games stood still for 132 s before and 45 s after in the editor, and 208 s before, 14 and 23 s after in Chrome.
Every stop left in a run comes from cause 3 as far as could be told: no shader was being waited for by the game's own draws.

**Steady play costs the same.** CPU and GPU milliseconds per frame in the editor, two runs each, with the graphics process
unprotected so the driver's own work does not blur them (the scenes move, so a few tenths are noise):

| Game | At the start, before | after | In play, before | after |
| --- | --- | --- | --- | --- |
| A Slight Chance of Me | 2.98 + 3.22, 2.95 + 3.14 | 3.65 + 3.16, 2.99 + 2.93 | 2.70 + 2.55, 2.81 + 2.29 | 3.45 + 2.87, 2.40 + 2.71 |
| Shooter | 6.45 + 4.47, 4.66 + 3.56 | 4.64 + 3.60, 5.91 + 4.68 | 4.44 + 3.98, 5.22 + 4.19 | 5.49 + 3.93, 5.28 + 3.48 |
| Castle | 3.72 + 2.90, 4.01 + 2.41 | 3.50 + 2.97, 3.83 + 2.40 | 3.79 + 3.00, 2.76 + 2.83 | 2.22 + 3.39, 3.52 + 3.07 |

Frames over 100 ms in those runs: before 4, 1, 3 and 2, 1, 3; after 1, 1, 1 and then 0, 0, 0. But the first of the two
runs after still had stops of 10 and 14.8 s, and the old engine had some of 8.3 and 24.7 s: the driver now and then stops for
seconds without the protection too.

**Start.** Time to the first frame in those runs: storm 1.5 and 1.9 s before, 1.5 and 1.5 s after; shooter 7.4 and 6.1, now
6.4 and 5.5; castle 2.4 and 2.0, now 3.1 and 2.2. Protected, a game with shaders the driver never saw can open later than before,
because the wait is now behind the loading screen and not in the first seconds of play (castle 2.0 s before and 8.0 s after in
the table's run, What the Water Kept 2.4 and 6.3). The smallest games open 0.1 to 0.4 s later.

## The look

Ten games were exported with the old and the new engine and drawn at three moments with the same clock. Kitepost, the map and
the platformer are the same to within 2 of 255 everywhere. In the others light, materials, shadows and water match; what differs is
chance (which line somebody says, where enemies come from), because the engine asks for random numbers in another order. In a separate
test of 25 combinations of materials and lights the new light loop gave the same pictures, once with one color channel off by 1.

## The demos' music

Rendered songs now travel with a project: the two demos with songs carry theirs (**8.3 MB more in the
installer**: 1.6 and 6.7 MB). Any project copied or duplicated with its files keeps its songs, and the editor also remembers renders by their
content, so a copy without them finds them again. Every render carries the key of what it was made from; the game is never given
one whose key does not match. A test fails when a demo's song changed and `npm run demo-music` was not run. When Play
starts while a song is still being made, the music comes in by itself.

## What is left

- **The shooter still freezes on this PC**, 770 draws with many large shaders. All of it is cause 3.
- **The opening seconds** of A Slight Chance of Me and What the Water Kept can still have one stop, also cause 3.
- **Cause 3 itself is in the driver.** Turning off the protection of the graphics process makes such stops much rarer, not
  impossible (above). That protection stands between shared projects and the computer, so it was left on; turning it off is the
  owner's decision. To feel the difference, start Foliage once with `--disable-gpu-sandbox`.
- The driver's own shader store on this PC is 49 GB in 4,268 files (`%LOCALAPPDATA%\NVIDIA\DXCache`). What fills it is what
  makes the protected process slow (tested the day after without deleting anything: `2026-12-23-first-run.md`). Other PCs were not measured.
- On a slow driver, new things show up to a few seconds later in their final look instead of freezing the game.

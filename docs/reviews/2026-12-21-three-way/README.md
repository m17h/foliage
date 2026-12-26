# Three-way quality test (BUILD-PLAN 4m, M1)

> **The owner's blind picks (2026-12-26): B in all three.** Farm: Foliage. Castle: plain Claude Code.
> Shooter: plain Claude Code. So plain won two of three against Foliage as it was on 2026-12-21, before
> M2 to M12. One build per arm, so this is a direction, not a score. The farm pick goes against my own
> opinion below, which had plain first.
>
> **Why, in the owner's words:** the shooter won on its textures, "dirt and puddles and stuff like that on
> the ground and on the walls". In the castle, C (Foliage) was almost tied with B.
>
> **What the shooter's files show.** Plain painted its own concrete, deck and metal in code, and the wear follows
> how the thing is built: board seams, drips below each tie hole, streaks from the top edge, water lying in
> the low spots of the whole deck. It mixes in the same texture at two larger scales against repeats, and
> its light was baked in Blender. The Foliage agent did use layered materials (rust, wet, grime) and 20 decals, 6 of them
> puddles, but the result reads as even noise: the layers hardly show, and `builtin:puddle` mirrors the bright sky
> as a flat white cutout. So the tools were found and used; their look is what fell short. Material files
> have fields for own textures (color, bumps, shine), but none for baked light.

**Question:** does Foliage make games worse than plain Claude Code, and why?

**Short answer, before the owner's picks:** in my opinion plain Claude Code made the best-looking game
in all three prompts. The gap is clear for the farm and the castle and small for the shooter. Stock art
explains part of the farm only: five of the six Foliage games placed no ready-made parts. Taking stock
art and recipes out of the instructions did not close the gap by itself. The other likely causes are how
the agent spends its effort, and a game view that shows it a tall, narrow picture of a wide game.

## What was compared

Three prompts, three arms, one run each: nine builds, all finished, none rerun.

- **plain**: the `claude` command line in an empty Vite and TypeScript project with three.js, Rapier,
  Blender and a screenshot tool (`scripts/three-way/plain-starter`).
- **foliage**: the app as it is at commit 551c3458, prompt sent through the chat.
- **foliage-open**: the same app and tools, with 21 passages cut from the instructions: ready-made maps,
  the "Which way" defaults, the recipes and the "stock parts as filler" advice. The exact list is
  `OPEN_CUTS` in `src/main/agent/bench-open-guide.ts`. The guide goes from 37,748 to 33,461 characters.
  The switch works only in automation builds, with `FOLIAGE_BENCH_GUIDE=open`.

Every arm had the same prompt words, model (`claude-opus-5-6`), effort (high) and limit (90 minutes).
Connectors and plugins were off. The user's own global CLAUDE.md loads in every arm.

The open arm could still find stock art: two tool descriptions mention the 2D kit (`tilemap_create`,
`place_objects`), and the kit's reference topics can still be opened. It also kept the "Build fast"
heading.

## Key

| Prompt | A | B | C |
|---|---|---|---|
| farm | plain (g3) | foliage (g2) | foliage-open (g7) |
| castle | foliage-open (g6) | plain (g9) | foliage (g1) |
| shooter | foliage-open (g4) | plain (g5) | foliage (g8) |

## Pictures

Left to right in each row: plain, foliage, foliage-open. The opinions are **mine**. The owner's blind
picks decide.

![Farm](farm.jpg)

**Farm.** Plain is clearly the richest: its own pixel art, grown crops, a windmill, a stall, animals.
Foliage is tidy but plainer, with 2D kit trees, lamps, benches and flowers. Foliage-open has more
character than Foliage, but it is sparse and its fields start empty.

![Castle](castle.jpg)

**Castle.** Plain has the best light, haze and depth, and its own title lettering. Foliage-open is a good
second with a clear layout. Foliage is good too, but its HUD panel covers the banner the player defends,
and the front wall fills about a third of a wide screen.

![Shooter](shooter.jpg)

**Shooter.** All three are strong. Plain looks the most real, because it baked its light in Blender, and
it took 81 minutes. The two Foliage games are close to each other; Foliage has more robots in the fight.

## Numbers

| Run | Minutes | Tool calls (failed) | Output tokens | Cost at list price | Pictures the agent saw | Reference read | Text written in calls |
|---|---|---|---|---|---|---|---|
| farm, plain | 26.0 | 58 (1) | 196,103 | $6.74 | 25 | 0 | 277k characters |
| farm, foliage | 31.5 | 262 (15) | 190,859 | $13.44 | 163 | 241k characters | 238k |
| farm, foliage-open | 33.0 | 233 (5) | 193,638 | $12.39 | 197 | 284k | 226k |
| castle, plain | 26.0 | 46 (1) | 180,185 | $6.25 | 19 | 0 | 249k |
| castle, foliage | 22.5 | 166 (4) | 129,493 | $8.48 | 148 | 182k | 142k |
| castle, foliage-open | 19.0 | 134 (4) | 111,150 | $7.24 | 72 | 133k | 120k |
| shooter, plain | 81.4 | 116 (1) | 368,257 | $14.40 | 33 | 0 | 527k |
| shooter, foliage | 50.4 | 253 (10) | 269,318 | $18.29 | 188 | 267k | 345k |
| shooter, foliage-open | 39.9 | 201 (7) | 232,833 | $13.58 | 94 | 214k | 308k |

All nine web copies load and play with no browser errors. In headless Chrome they ran at 61 to 241
frames a second. Other work was sometimes running, so those speeds are only a rough guide.

## What each Foliage game is made of, and what a person can't reach by hand

| Game | Scene objects | Ready-made parts | Lines of code | Out of reach of the hand tools |
|---|---|---|---|---|
| farm, foliage | 132 | about 90, from the 2D kit | 1,394 | crops, soil and water bubbles (made by `Farm.ts`); the tool bar (drawn by `FarmHud.ts`) |
| farm, foliage-open | 636 | 0 | 762 | crops, which appear during play. The HUD is 3 UI documents; `Farm.ts` has 18 settings |
| castle, foliage | 204 | 0 | 311 | very little: waves are an editable list, goblins are object files, the HUD is UI documents |
| castle, foliage-open | 182 | 0 | 263 | very little: raids are an editable list, the HUD is UI documents |
| shooter, foliage | 615 | 0 | 1,747 | the in-fight HUD (`src/hud.ts`), the gun in hand, tracers and effects |
| shooter, foliage-open | 164 | 0 | 1,520 | the HUD (`systems/hud.ts`), guns in hand, effects, and the robots (made in `Match.ts`) |

The plain games have no scene at all, so nothing in them can be clicked: about 3,800 lines of code for
the farm and 1,850 for the castle.

**For M3:** the shooters show the gap best. Both drew the fight HUD and the guns in code, and one also
made its enemies in code. `node scripts/three-way/editable.mjs g4,g8` shows the counts.

## Where Foliage lost quality or time

"Measured" means I saw it in the records or reproduced it. "Likely" is my reading of the evidence.

### Instructions

1. **The first advice is to start from stock** (measured for the farm). The Foliage farm called
   `tilemap_create` with `start: "farm"`, `palette: "golden"` half a minute in, undid it as "too spread
   out", then built its own map and filled it with kit parts. The lines that send it there:
   - `src/shared/agent-core.ts:121-129`, the "Which way" table (2D kit hero, built-in hero, kit props)
   - `src/shared/agent-core.ts:168-179`, the top-down recipe ("a start", "2D kit items as filler")
   - `src/shared/agent-core.ts:181-198`, the platformer and 3D place recipes
   - `src/shared/art-direction.ts:11-12`, "a quick start and good filler"
   - `src/shared/art-direction.ts:107-117`, "a start's layout stays; its look becomes this game's"
   - `src/main/blender/guide.ts:12`, "Ready-made first"
2. **The instructions praise speed and few steps** (likely). `agent-core.ts:70` is headed "Build fast:
   fewer, bigger steps", and line 140 "Playbooks: the fastest path to a finished place". The Finish list
   says "Look once" (line 157) and "Fix what fails in ONE round" (line 163). Both Foliage castles stopped
   sooner than plain and wrote about half as much. The project's own rule is quality over speed.
3. **A lot of reading before and during making** (measured; its effect on quality is likely). Foliage
   agents read 133k to 284k characters of reference. Plain read none and put its effort into large art
   and game files.
4. **Many pictures, less judging** (likely). Foliage agents saw 72 to 197 pictures, plain 19 to 33, and
   plain's games still look better to me. More looking is not what is missing.
5. **The title cards look alike** (measured). Both Foliage castles use the same built-in card, while plain
   drew its own. The instructions never ask for a title and HUD in the game's own style.

### Engine

1. **Agents judge a wide game through a tall window** (measured). In these builds the game panel was
   677×904. A fresh project gives 805×884 in a 1600×980 window, which is the default size
   (`src/main/index.ts:71-72`), and 1125×944 at 1920×1040. `captureGameView` (`src/main/game/index.ts:103`)
   photographs only that panel. Five of the six Foliage agents said they had only seen a narrow or small
   view. The covered banner and the oversized front wall fit this cause. Plain could take pictures at
   1600×1000.
2. **Detailed materials are prepared twice, which freezes the first load** (measured in the exported
   game). The Foliage shooter froze for 59 to 63 seconds after its title appeared, whenever the graphics
   driver had nothing stored. The other Foliage shooter was blocked for about 30 seconds. The scene
   start prepares a simple version of each material (`src/runtime/game.ts:964`,
   `src/runtime/render/renderer.ts:346`). When the textures arrive, `applyRich`
   (`src/runtime/render/materials/library.ts:550-576`) switches to the full version, and each one is then
   built on the main thread at about 2 to 5 seconds. This probably also explains slow Play starts (23 of
   the Foliage shooter's 32.6 minutes of tool time were `play_game`), some failed pictures, and why both
   shooter agents wrote their own warm-up code.
3. **Flames disappear in 2.5D** (seen by both castle agents; cause not confirmed). With the angled flat
   camera and pixel look, flame effects vanished. One agent got them back with `render.soft = 0`, which
   points at the ground fade in `src/runtime/effects/material.ts:397`.
4. **Export gives up while the editor is busy** (measured). `flushEditor` (`src/main/export/index.ts:35-41`)
   waits 10 seconds. One shooter failed to export twice until I let the editor settle first.
5. **Small things that cost calls or polish:**
   - "Out of lives" appears when the thing you defend falls (`src/runtime/builtin/GameRules.ts:602`).
   - `run_blender` refuses a `purpose` over 120 characters (`src/main/blender/tool.ts:19`). It should
     shorten it; one agent had to send a whole script again.
   - `play_game` refuses `view` without `capture`, and `play.clearSave` was refused at times.
   - A whole tile counts as water even where only its corner is wet.
   - Pressing Enter very early on a title card is lost (seen once).

## Recommended instruction changes, in priority order

1. **Stop starting from stock.** Remove the "Which way" table, the ready-made starts and "good filler".
   Say it once: this game's hero, ground, buildings, props and backdrops are made for it. Stock parts are
   for testing, or when the user asks for them.
2. **Replace speed with quality.** Drop "Build fast", "fastest path", "Look once" and "ONE round". Keep
   the useful batching tips as plain tool notes. Ask the agent to name the weakest thing in the picture
   and fix it until the picture holds up beside a finished game.
3. **Judge the game as the player sees it.** Ask for a wide 16:9 picture of the start, the action and the
   HUD before finishing. This needs the first engine fix below.
4. **Turn genre recipes into general rules.** Keep what helps any game: a dense and readable first
   screen, things that show the game already in progress (crops partly grown), one light, nothing covering
   what matters. Move tool steps into the reference.
5. **Read less, make sooner.** Point to one or two topics for the job at hand, and shorten the long ones.
6. **Give the title, HUD and end screens the game's own style**, still as UI documents.
7. **Ask for guns, enemies and fight HUDs as objects and UI documents** where it fits. M3 can check it.

**Do not expect item 1 alone to be enough.** The open arm already had most of it. I found it better on
the farm and castle and slightly behind on the shooter, and still behind plain each time.

**Engine fixes to do alongside M2:** wide pictures whatever the window size, then the double material
preparation, the missing flames, the export wait and the small items above.

**Keep:** waves as editable lists, settings on behaviors, object files and UI documents. Both castles
show that an agent can build a good game with almost everything in reach of the hand tools.

## What this can and can't show

- One run per prompt is a small sample. The same arm could do better or worse next time. Large, repeated
  differences mean something; the order of two close games does not.
- The open arm changed only instructions. It says nothing about the engine or the tools.
- The shooters were filmed with an aiming helper on their easiest setting, and I chose the action
  pictures from many tries. Two of plain's shooter stills come from a take on its hardest setting. No
  game files were changed for the pictures.
- The Foliage window size affected both Foliage arms. A large screen would hurt them less.
- The two Foliage castles share a title card style, so the owner may recognise them.

## Where things are

`%LOCALAPPDATA%\Foliage\benchmarks\2026-12-21-three-way\`: the page, `Start here.cmd` to play the games,
`games/` and `pictures/` with anonymous names, and `private/` with the key, records and source projects.
Tools: `scripts/three-way.mjs` and `scripts/three-way/`.

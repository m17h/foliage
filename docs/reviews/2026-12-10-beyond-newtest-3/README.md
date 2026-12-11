# Beyond newtest, round three (4k), 2026-12-10/11

**Question:** top-down environment art had not moved in two rounds. Can one-prompt top-down games get a
world that looks as carefully made as their characters? Can 2.5D reach Space Game 2's crispness, and can side
view lose its tile grid? Both bars are a minimum: newtest (`../2026-12-10-beyond-newtest/newtest-floor.jpg`) and
Space Game 2 (`../2026-12-10-beyond-newtest-2/space-game-2-reference.jpg`).

**Cut short:** the owner's weekly Claude usage ran low, so the round stopped early. 6 before-builds and 5
after-builds finished. Two after-builds were stopped mid-turn (top-down desert, 2.5D mine), and two were
never started (2.5D castle, side-view hedgehog). The pictures below are all that exists. Nothing was
re-run.

## Short answer

- **Top-down: better and cohesive, but still the kit's village.** Why did Claude keep the kit look?
  Making its own ground took six or more calls, and the tool output never said the map had the generic
  colors of every other game. Fixed in the engine: a **game palette** (one call, or a preset) repaints
  every built-in tile and every 2D kit prop in the game's colors. On new projects the ground is drawn as
  **painted ground art** (grass tufts, warm pebbles, laid cobbles, leafy crowns, drooping pines,
  flowers in clumps). In all three top-down after-builds Claude set a palette in its first steps
  without being asked: a Storybook-based one for the knight, Golden afternoon for the farm, and its own
  sunset palette with an orange light for the harbor. Each scene now reads as one place, drawn in one
  hand. They still use the kit's layout and buildings; Claude again spent its effort on baked
  characters. Against Space Game 2's village, colour and mood come close; the scenes are still behind
  on carefully made, unique buildings and dense placement of props.
- **2.5D: clearly better (jungle, verified).**
  - Painted texture no longer forms camouflage blotches.
  - Leaves are lit as round shapes rather than facets.
  - With **Crisp**, art pixels stand apart and terrain layers meet with a hard, ragged edge.
  - The jungle after-build is brighter and readable, with outlined clustered crowns, and looks crisp.
  - The ground is a little grainy up close.
  - The mine (camouflage case) after-build was stopped, so the fix is verified on the jungle only.
- **Side view: the grid source was the engine.** For a game's own tileset, the declared interior
  variants were never drawn: every inside cell showed the same tile. Now one variant is picked per cell,
  and generated tilesets cut their inside from one seamless field. The fox after-build used the new field:
  the rock wall flows with no grid. Its "further" picture, though, is mostly wall around a narrow shaft,
  which is a level-layout problem, not art.
- **Bench view:** landscape now (every panel hidden; the game fills 1600 x 1000).

## Pictures

| view | picture | what it shows |
|---|---|---|
| top-down | [topdown-knight.jpg](topdown-knight.jpg) | before; the before project drawn by the new engine (identical: old projects keep their look); after; after drawn by the final engine |
| top-down | [topdown-farm.jpg](topdown-farm.jpg) | before, after (Golden afternoon), after with the final engine |
| top-down | [topdown-harbor.jpg](topdown-harbor.jpg) | before, after (Claude's own sunset palette), after with the final engine |
| top-down | [palette-in-app.jpg](palette-in-app.jpg) | one `tilemap_create` with `palette`, then `set_environment` `palette` Dusk + blue roofs: tiles and kit props follow |
| top-down | [palette-presets-tiles.jpg](palette-presets-tiles.jpg) | painted ground and trees in four palettes (offline renders at game size) |
| top-down | [palette-dialog.jpg](palette-dialog.jpg) | View › Game palette: presets, preview, a color per group, More |
| 2.5D | [iso-jungle.jpg](iso-jungle.jpg) | before; the before project with this engine; after (bench) |
| 2.5D | [iso-jungle-further.jpg](iso-jungle-further.jpg) | further along, before and after |
| 2.5D | [iso-crisp-closeup.jpg](iso-crisp-closeup.jpg) | Crisp, 2x close-up: the path meets the grass with a hard edge |
| 2.5D | [iso-mine-before.jpg](iso-mine-before.jpg) | the mine, before only (its after-build was stopped) |
| side | [side-fox.jpg](side-fox.jpg) | before; the before project with this engine (old tileset, variants now drawn); after (seamless pattern) |

## What changed (engine-wide)

**Game palette:**
- File and contents: `art/palette.json` (kit2d/palette.ts). It holds a preset, or a color per group
  (grass, leaves, earth, sand, stone, water, wood, roofs, walls, snow), plus saturation, brightness, a
  light tint, and single kit materials. Each group's other materials follow its anchor color.
  Characters, creatures and treasure keep their own colors.
- Where it applies: tile atlases and kit sheets are cached per palette (page, IndexedDB, workers) and
  redrawn when it changes, in the editor and in a running game.
- Who gets it: new projects start with one; projects without it look exactly as before.
- Hand control: View › Game palette, or the Colors row on a tile map.
- Claude's path: `set_environment` `palette` and `tilemap_create` `palette`. When a map still has the
  kit's colors, `tilemap_create` says so and names the call.
- Guide: the top-down playbook and art direction start with the palette, and the kit2d topic explains it.

**Painted ground** (game palettes, `tiles: "painted"`):
- Grass tufts over shadowed roots, thick in some stretches and thin in others.
- Paths with warm pebbles, no blue specks or checker patches.
- Smaller laid cobbles with a lit top.
- Flowers in clumps of one kind.
- Pines in drooping needle tiers.
- Crowns in leaf clumps.

**2.5D:**
- Painted texture: clusters two to three art pixels wide, gentler, and little on dark surfaces.
- `round`: foliage materials named Leaf, Foliage, Bush, Crown and so on are lit from their crown's
  middle.
- `crisp`: a 4-neighbour push in the low-resolution picture. Terrain layers meet in a narrow band.
  Color textures read the nearest texel of the art-pixel mip level.
- New looks get round 0.7 and crisp 0.35. Saved looks keep 0, and their textures are unchanged.
- A shader bug that made leaves vanish (attribute declared in a chunk the world fog replaces) was
  found by re-drawing the jungle and fixed before any build used it.

**Own tilesets:**
- Interior variants are now drawn, picked per cell.
- A tileset can carry a `pattern` (whole tiles laid out by position).
- `pixel_generate` autotile cuts its whole tiles from a seamless field four tiles square.
- Art-direction guide: "never a visible tile grid".

**Bench and tests:**
- Bench: landscape, plus three new prompts (desert, castle, hedgehog).
- UI test: the Game palette dialog.

## Cost

Builds used the owner's Claude Code at its default model.
- Before, 6 builds: $47.91 (knight $3.90, farm $4.98, harbor $16.32, wizard $7.15, mine $5.55, fox $10.01).
- After, 5 finished builds: $41.05 (knight $5.61, farm $5.44, harbor $13.71, wizard $9.20, fox $7.09).
- Two after-builds stopped mid-turn (desert, mine): their partial cost was not reported.
- Total: about **$89 plus the two partial turns**, API-equivalent on the subscription.
- Re-drawing projects with the final engine cost nothing.

## What remains

- **Top-down buildings and layout.** The palette fixes color and the painted ground fixes texture,
  but Claude still places the kit's houses on the start's layout. Next:
  - Give the kit's top-down buildings more tones, wear and variety (roof shapes, porches, signs),
    so the filler is carefully made too.
  - Have `tilemap_create` dress places more densely (clusters by doors and walls).
  - Measure whether the guide's "signature buildings" step happens. It did not in 3 of 3 builds.
- **Shores:** water has no foam line. Water is always the lower terrain, so it needs per-pair edge art
  (the terrain over water draws it). Not started.
- **Painted ground seams:** where grass meets another terrain, edge tiles take texture from another part
  of the field. Tuft density can jump there; it's subtle.
- **2.5D:** verified on the jungle only. Re-run the mine (camouflage case), castle and forest prompts.
  Watch whether the ground grain from Crisp plus Texture needs crisp near 0.25.
- **Side view:** grid gone with new tilesets; old tilesets now vary per cell. Re-run the hedgehog.
  The fox's "further" frame shows a level-layout problem (a narrow shaft).
- **Not measured this round:** top-down desert, 2.5D mine, 2.5D castle, side-view hedgehog.
  Their prompts are in the bench:
  ```
  FOLIAGE_LIVE_AGENT=1 node scripts/quality-bench.mjs --yes --label r3-after2 --only topdown-desert,iso-mine,iso-castle,side-hedgehog
  ```
- The export and builder unit tests fail in a worktree whose `node_modules` is a junction. This
  happened on the starting commit too.

# Beyond newtest (4k, first item), 2026-12-10

**Question:** do one-prompt games in Foliage reliably reach the "newtest" floor for graphics,
animation and feel, in side view, top-down and 2.5D, and what holds them back?

## How it was measured

`scripts/quality-bench.mjs` builds one-prompt games exactly as a user does: a fresh project from
the 2D or 3D template, the prompt sent from the chat panel to the user's own Claude Code (default
model, full auto), then the game is played (start, move, attack, stand still, go further) and
pictured; `scripts/sprite-strips.mjs` lays out every animated sprite. Prompts are written the way
people ask, in all three views, none tuned to newtest:

| id | view | prompt (short) |
|---|---|---|
| side-fox | side | fox in a mossy cave, pounce, bats, gems, "look really good" |
| side-samurai | side | samurai vs ninjas on rooftops at sunset, combo, dash, juice |
| topdown-knight | top-down | young knight, forest village, river, villagers, slimes, goblins |
| topdown-farm | top-down | cozy farm, crops that grow, 4-way farmer, everything alive |
| iso-wizard | 2.5D | wizard in a jungle temple, fireballs, skeletons, "as good as possible" |
| iso-town | 2.5D | cozy pixel-art town at night, angled camera, lanterns, townsfolk |
| iso-mine (after only) | 2.5D | dwarf miner, torch-lit mine, cave spiders |

## Before (engine at 18a53bc)

![newtest, the floor](newtest-floor.jpg)

| game | minutes | what Claude did | verdict against newtest |
|---|---|---|---|
| side-fox | 11 | kit `cave-run` start, hand-drawn layered fox | well below: flat dark kit backdrop, small hero, empty level ([before-side-fox.jpg](before-side-fox.jpg)) |
| side-samurai | 15 | baked samurai and ninjas (Blender + motion packs), drawn backdrops | below: nice sunset sky, but flat silhouettes, plain roof, empty; hero 48 px, 4-drawing idle, pure profile ([before-side-samurai.jpg](before-side-samurai.jpg)) |
| topdown-knight | 7 | kit `village` start and kit knight | generic kit look, props overlapping, view very close ([before-topdown-knight.jpg](before-topdown-knight.jpg)) |
| topdown-farm | 9 | kit `farm` start and kit farmer | generic kit look |
| iso-wizard | 18 | asked how to draw 3D as pixel art, found nothing, wrote its own screen filter | decent, but a full-resolution filter: no outlines from depth, pixels swim when the camera moves; wizard tiny |
| iso-town | 11 | same: its own dithering filter | decent, same limits |

newtest itself took the long road: a Blender hero with simulated cloth and motion packs baked to
pixel art (66 px, three-quarter turn, high detail), and environment art painted by its own Node
scripts (hue-shifted ramps, lit leaf clusters, ridged mountains, mist, foreground layer). It also
stumbled six times on the way (see "Friction" below).

## What held quality back

1. **The guide aimed low for 2D.** The playbooks steered to the kit start and kit hero and said to
   add far art "only when asked". Claude follows that unless the prompt insists on quality, so most
   2D games looked like the kit. Nothing told Claude what a finished pixel-art game has.
2. **No pixel-art rendering for 3D (2.5D).** Claude had to invent a screen filter each time.
3. **No fixed-angle follow camera** for 2.5D and top-down 3D (only the mouse-orbit camera).
4. **Built-in parallax backdrops were flat** (single-tone triangles and blobs).
5. **Friction on the road newtest took** (each cost a retry or hand-edited JSON):
   own tilesets added a duplicate terrain on every paint and were not solid in side view; `use_motion`
   took 12 clips (a moveset is ~17); weather "clear" refused the scene; `engine_reference` questions
   over 300 characters were refused; the editor refused `set_environment` `indoor` (the guide tells
   Claude to use it for caves); the kit's bats walked on the floor (no flying enemies).

## What changed (engine-wide)

- **3D pixel art** (`environment.pixels`): low-resolution render with whole-number enlarging, outlines
  and light inner edges from the depth, optional stepped shading, orthographic camera snapped to the
  art-pixel grid. Hand: Look › Pixel art, Pixels tall (More: outlines, inner edges, shading steps).
  Claude: `set_environment` `pixels`. Pictures: [off vs on](pixel-look-off-vs-on.png),
  [stepped shading, perspective](pixel-look-shades-and-perspective.png).
- **AngleCamera**: fixed angle above, view height in meters, look-ahead, optional turning;
  `set_up_character` `camera: "angled"`.
- **Art direction** reference topic: what finished pixel-art games do in every view (palette and
  light, value plan, depth layers, tiles, characters and frame counts, juice, UI, fun) and code
  painting techniques; the playbooks point to it and no longer cap far art. Bake guide: what a hero
  needs beyond the defaults (size, three-quarter turn, frames).
- **Backdrops**: ridged lit mountains, hills with tree rows in mist, crowns from leaf clusters
  ([before and after](backdrops-before-after.png)).
- **Fixes**: own tilesets once and solid (documented in `tilemaps`); flying enemies (Enemy "Flies",
  kit flyers use it); 40 clips per `use_motion`; weather "clear"; longer questions; `indoor` accepted.

Also, found while measuring: the colliders of a map painted with its own tileset were built before
the tileset loaded and never again (the after-measure fox fell through its own ground: fixed, checked
in the app on a copy of that project, the fox now lands, runs and collects); the angled camera now
sees through buildings and props that hide the hero (Claude wrote that itself in the town); softer
default outlines with one-pixel slivers left un-inked; `export_glb` takes the `Rig` that
`character()` returns.

## After (same prompts, plus one new 2.5D prompt)

| game | before | after |
|---|---|---|
| side-fox | kit cave, small layered fox ([before](before-side-fox.jpg)) | own fox (8-frame gallop, breathing idle, tail lag, pounce), own bats, gems and a mossy-rock tileset in one palette, cave backdrops with stalactites, light shafts, spores ([after](after-side-fox.jpg)). The fox fell through its own tiles: the engine bug above, now fixed |
| side-samurai | flat silhouettes, 48 px hero, 4-drawing idle ([before](before-side-samurai.jpg)) | big striped sun with glow, layered town silhouettes, detailed roof, a lit house front with lanterns, embers; hero bigger, three-quarter, 10-drawing idle ([after](after-side-samurai.jpg), [strips](samurai-strips-before-after.png)) |
| topdown-knight | kit village and kit knight ([before](before-topdown-knight.jpg)) | own baked 8-direction knight, cloud shadows; the village is still the kit's ([after](after-topdown-knight.jpg)) |
| topdown-farm | kit farm and kit farmer ([before](before-topdown-farm.jpg)) | first after-run: barely changed ([after](after-topdown-farm.jpg)). With the reworded top-down playbook (one more build): own crop growth art, butterflies, icons, cloud shadows, sunbeams, a working plant/water/grow/harvest loop; farmer and buildings still the kit's |
| iso-wizard | its own screen filter ([before](before-iso-wizard.jpg)) | built-in pixel look + angled orthographic camera: crisp, outlined, steady; the low-poly jungle reads as big flat facets ([after](after-iso-wizard.jpg)) |
| iso-town | its own dithering filter ([before](before-iso-town.jpg)) | built-in pixel look, but Claude raised the outlines to 0.8: too inky ([after](after-iso-town.jpg)); defaults softened since |
| iso-mine (new) | | warm torch-lit cave, dwarf with pickaxe, pixel look, angled camera ([after](after-iso-mine.jpg)) |

**Verdict.** Side view moved the most: both side-view games now make their own hero and their own
environment, and the samurai is the closest yet to the newtest floor (beyond it on lighting and sky,
behind it on foliage richness). 2.5D now has a real engine path (no more hand-written filters), steady
pixels and outlines; its look depends on how chunky Claude's models are. Top-down moved least: Claude
keeps the kit's village and farm art and spends its effort on systems; the next step is the kit's
top-down art itself and a stronger nudge to own tiles.

## Cost

15 builds through the app with the owner's Claude Code (default model, Opus 5.5): 6 before (one more
started and discarded: it had picked up the new guide), 7 after, 1 after-rerun. API-equivalent cost
reported by Claude Code: before $33.75 (+ about $3 for the discarded run), after $48.57, rerun $5.48;
about $91 in all, on the subscription. Builds took 7-19 minutes each.

## What remains

- Top-down: the kit's village, farm and character art is the ceiling of most top-down games; it
  needs the same treatment the backdrops got, and own tilesets for top-down need an easy path.
- 2.5D: models built from big flat polygons read as facets; a "pixel" material option (banded,
  textured) for models, and AngleCamera presets per genre (isometric, top-down 3D), would help.
- The placement check still reports "no ground below" for things on a map's own tiles in one
  project although they stand on solid colliders in play (the fox project): not yet understood.
- Wider game views in the bench (the game panel is portrait in a 1600 x 1000 window, so top-down
  framing looks closer than on a normal screen).

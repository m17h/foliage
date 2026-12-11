# Gear on baked characters

Written 2026-12-10, branch `t3/baked-character-gear` (BUILD-PLAN 4k, "Equipment on characters", second part).
Builds on `2026-12-10-gear.md` (slots, `shows`, the model sidecar's `gear`, `wornModel`) and the bake
(`src/shared/bake/README.md`).

## Why
The owner's favorite result is a hero made in 3D, animated with real motion packs and baked to pixel art.
Gear worked on layered 2D characters and 3D characters, not on baked ones (they are sprite sheets). Baked
gear should be the best gear Foliage has: drawn by the same bake as the hero, frame for frame.

## The idea in one line
**An item is a small 3D piece on the character's skeleton, baked by the same bake run as the character
(same frames, camera, pixel grid, light, style, outline), into its own layer whose pixels already know
where the body is in front.** The game lays the layers over the character's sheet, frame by frame.

## Where things live (nothing new to learn)
- The item: its row's `wornModel` (as for 3D characters) and `wornColors`.
- Where it sits: the model's motion sidecar `gear` (bone, `at`, `rot`, `scale`, per-item `fits`), else the
  humanoid guess from the slot's `shows`. One fit serves the 3D character and every bake of it.
- Two kinds of `wornModel`, told apart by the file:
  - **rigid** (a helmet, sword, shield): attached to the slot's bone, like 3D gear today;
  - **skinned** (a chest plate, trousers, a cape): a skinned mesh whose bones carry the character's bone
    names is bound to the character's own skeleton, so it bends with the body; a cape skinned to the
    character's cape bones flows exactly as the hero's own cape does.
- The recipe (`hero.bake.json`) gains two optional fields:
  - `gear`: `false` (no gear layers) or a list of `"slot=table/id"` to bake only those. Left out: every item
    with a `wornModel` that a slot that shows takes (skinned models only).
  - `room`: extra pixels around each frame (`side`, `top`, `bottom`) written by the editor when an item reaches
    outside the character's frame (a spear). The frame grows once; all layers share one frame size.
- Outputs, written by the editor beside the sheet and never by hand:
  - `hero.gear.json`: the index (format `foliage.bakedGear`): per layer the slot, item, files and fingerprint;
  - `hero.gear/<slot>--<table>--<id>.png`, `.normal.png`, `.depth.png`: the layer, laid out exactly like
    `hero.png` (same frame grid, same order).

## Baking a layer
1. The engine prepares the character as before (canvas, frame plans, palette, light thresholds). The layer
   uses all of it.
2. A gear template: the character's model with its own meshes hidden (skeleton, motion, cloak and held blade
   poses intact), the item attached (rigid) or bound (skinned). Item meshes are separate parts named after the
   item, so a blade is a thin part and is kept however small.
3. A short analysis finds the item's colors (its own ramps, mapped to the recipe's style like the body).
   Light thresholds, outline rule, shading, highlights, eye and smear rules are the character's; at 32 px and
   below the item uses the character's single outline color.
4. Every drawing of every animation and drawn direction is rendered at the character's exact times and foot
   pinning offsets; the usual pipeline shades it (forms, bands with hysteresis, outline, flicker repair).
   Long thin item meshes are drawn as pixel-perfect lines like the body's blades.
5. **Occlusion against the body, per pixel.** Each drawing knows its depth per pixel (fill: the surface;
   outline and line pixels: their owner's, pushed back a little; strokes: along the line). The body's drawing
   (from the cache, or rendered again) has the same. An item pixel is kept only where the item is nearer than
   the body pixel there. So a shield on the far arm hides behind the body, a sword behind the back is cut by
   the body's outline, a cape shows only where the body does not cover it, and a helmet covers the hair.
   Mirrored directions mirror both.
6. Packed like the body; depth goes into its own image (16-bit, two channels) for item-against-item order.

Re-bake only what changed: each layer's fingerprint is the character's fingerprint, the item model's bytes,
its resolved mount and fit, and the gear pipeline version. A changed fit re-bakes that one layer; a changed
character re-bakes the character and then its layers; the sidecar's `gear` does not count toward the
character's own fingerprint. Everything runs in the bake controller's queue in the background with progress
("Gear: iron helmet, 2 of 5"), yielding to the UI between frames.

## In the game
`sprite.rig.wear`/inventories already ask the sprite to show gear by slot. For a baked sheet the sprite asks
for `hero.sprite.json#gear=<slot, item, colors...>`: an asset composed in the background from the sheet and the
worn layers (color and normal map), pixel by pixel: the nearest item pixel wins, else the body. Recolors
(`wornColors`) shift each matching ramp in OKLab (shading kept), exact colors map exactly. The old look stays
until the new one is ready; a re-bake reloads it. Saves, Continue, paused changes: as for all gear (the
inventory is the truth).

## Hand control
The pixel-art screen gets a **Gear** section: the slots that show, each with its items (pick one to wear it in
the preview, every animation and direction), the picked item's fit in plain numbers (forward/up/side in cm,
turn in degrees, size in %), Reset, and "Ask AI about this". A change saves the fit into the sidecar and
re-bakes that one layer in the background; the preview shows the result. Layers not baked yet say so.

## Claude
`baked_pixel_art` takes `gear: { slot: "table/id" }`: the animation (or every animation) wearing it, every
direction, and what was baked, guessed or is missing. `engine_reference("gear")` gets a "Baked characters"
part: make the item in Blender (or the existing simple model paths) around the bone's origin at its real size,
set `wornModel`, write the fit, look, fix. No new tool.

## Not yet
- `hides` on baked characters (hair under a helmet): needs a body variant per hidden set; the item covers
  what it is in front of, which handles most helmets.
- A cape item with its own `cloak_01..` chain only settles per pose in the bake (no flow); skinned to the
  character's animated cape bones it flows.
- Items that go in several slots bake once per slot (items that look the same in one slot, a recolor of another,
  share one bake).

## Proof
`scripts/make-baked-gear-demo.mjs` (a bare ranger, helmet, sword, shield, a cape skinned to its cape bones). UI test
40: side view and top-down in 8 facings, the Gear section, a fit change re-baking only that item, worn while playing,
swapped, recolored, saved and continued. 41: a copy of the owner's newtest hero with a helmet and a far-arm shield.
42 (live only): Claude makes a wizard hat by itself.

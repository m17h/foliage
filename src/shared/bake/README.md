# 3D to pixel art (`shared/bake`)

Turns an animated 3D model into ordinary sprite sheets: every animation, in
every direction the view needs, shaded in color ramps, outlined, free of
flicker, with a normal map. The GPU part is the off-screen model renderer
(`runtime/render/models`, `ModelBaker`); everything after it is here, pure
and unit tested. The editor side is `renderer/src/bake` (engine, background
controller, previews), the screen `renderer/src/panels/bake`, the agent tools
`main/agent/bake-tools.ts`.

## Files in a project

```
assets/sprites/ranger.bake.json      the recipe (recipe.ts): model, clips, view, directions,
                                     size, style, outline, shading, colors, fixes...
assets/sprites/ranger.png            frames: one row per animation and direction
assets/sprites/ranger.normal.png     the same layout, normals (OpenGL style)
assets/sprites/ranger.sprite.json    clips "Walk@down-left", `directions`, `mirror`
```

`{ "model": "../models/ranger.glb" }` is a complete recipe: everything else
is derived (settings.ts). The editor records `outputs` (the three files,
chosen on the first bake so they collide with nothing) and `baked` (a
fingerprint of model bytes, recipe, style and pipeline version). It bakes
again when the model, the recipe or its style file changes, and on opening a
project when a fingerprint differs; a bake replaces exactly the recorded
outputs.

## Pipeline

1. **Analysis** (once per model version and look): a few poses from the
   drawn facings; albedo colors clustered into color classes
   (`clusterColors`: exact colors, merged by OKLab distance and a budget,
   small but distinct ones kept), light band thresholds calibrated so the base
   tone dominates (`calibrateBands`), thin parts (blades, straps: won cells vs
   covered samples, plus names), small high-contrast details (eyes:
   `detailClasses`), mirror symmetry (`mirrorMismatch`), frame plans.
2. **Frame plan** (`sampling.ts`): pose speed from bone positions at 60 Hz;
   key poses at its slow points (extremes, contacts), in-betweens at equal
   steps of pose distance; durations by the midpoint rule; holds written as
   repeated frames at a chosen base rate; loops never draw their end twice.
3. **Resolve** (`resolve.ts`): mode per output cell keyed by (color class,
   part); thin parts and kept details win with fewer samples; median light,
   nearest depth, mean normal, rest-pose position.
4. **Shade** (`shade.ts`): light band per pixel with hysteresis against the
   same surface point in the previous frame; lone band pixels cleaned; ramp
   lookup (the material picks the ramp, light only the step; never
   nearest-color snapping of a lit render); highlights on edges facing the
   light; inner lines on the farther of two overlapping parts; outer outline
   from coverage with a 4-neighbour kernel (sel-out, selective, dark, none);
   normal map.
5. **Temporal** (`temporal.ts`): A-B-A flicker repair on small connected
   changes (cyclic for loops), boil metric (tone changes where the surface
   neither moved nor turned).
6. **Fixes** (`sequence.ts`): painted pixels stored in the recipe per
   animation, direction and drawing, applied while the drawing's pose
   fingerprint matches.
7. **Drawn, not rendered** (`forms.ts`, `marks.ts`, palette): before shading,
   small color islands take the color around them, silhouette spurs and notches
   are smoothed, and form light gives each part one lit and one shadow side
   instead of per-face bands; small band clusters merge. Similar colors of one
   material share a ramp, small accents use three tones, a size budget (about
   12 colors at 24 px, 15 at 32, 20 at 48) is met by simplifying accents before
   any main color merges, and sprites of 32 px and below share one dark outline.
   Overlays drawn from the skeleton: eye marks placed from the head's orientation
   (both eyes front, one in profile, none from behind), blades, staffs and limbs
   under 2 px as pixel-perfect lines between their projected ends (depth-tested),
   and smears on fast swings. Walk and run frames pin the planted foot to a pixel
   center; their ground speed (art px/s, from the root's travel) goes into the
   sheet as `speed`.
8. **Views**: side; top-down is an oblique 3/4 (35° camera, heights stretched back
   to full size, like hand-drawn RPG art); isometric is the exact 2:1 camera (30°)
   with one meter = one 32 x 16 tile, props turned 45° and squashed by √(2/3) so
   a 1 m wall is 16 px: buildings and characters stand on the same tiles.
9. **Pack** (`sheet.ts`): one grid sheet, the sprite sheet contract's
   direction names and mirror map; the plain animation name plays the
   default direction.
10. **Gear layers** (`gear.ts`, engine `prepareGear`/`gearSequence`, design
   `docs/design/2026-12-10-baked-gear.md`): an item's 3D piece on the character's
   skeleton (body meshes hidden) is baked at the character's exact times, foot
   offsets, canvas, light thresholds and style, with its own small palette (the
   character's line color at 32 px and below). Every finished pixel gets a depth
   (`frameDepth`: surfaces, outlines pushed back a little, strokes along their
   line), and item pixels behind the character's are removed (`occludeByBody`).
   Layers are packed like the sheet plus a 16-bit depth image for item-against-item
   order (`composeGear`). Files: `<sheet>.gear.json` and `<sheet>.gear/`.

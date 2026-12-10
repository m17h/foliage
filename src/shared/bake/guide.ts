/** Agent guide section for 3D-to-pixel-art bakes (sent every turn: short; details are in the tool descriptions). */
export const BAKE_GUIDE = `## Pixel art from 3D models

\`model_to_pixel_art\` turns an animated .glb into finished pixel sprite sheets
(every animation, every direction, shaded in color ramps, outlined,
flicker-free, normal map). It writes \`<name>.bake.json\` (the recipe) with
\`<name>.png\`, \`.normal.png\`, \`.sprite.json\` beside it, and re-bakes them by
itself whenever the model, recipe or style changes: edit the model or
recipe, never the PNG.

- Choose it for many animations or directions (top-down / isometric 8-way),
  consistent volume and lighting, models made with Blender, buildings and
  props in isometric. Draw by hand (\`pixel_*\`) for tiles, effects and tiny
  sprites; use layered characters for 2D-designed heroes with swappable gear.
- Defaults are good: pass only view, directions and height the game needs;
  then look at the pictures, adjust one thing at a time (\`model_to_pixel_art\` with \`recipe\`),
  and fix single frames with \`baked_pixel_art\` (faces, hands).
- A game's hero deserves more than the defaults: side view 48-72 px tall,
  \`detail\` high, \`turn\` 20-30 (or -20 to -30) so it faces a little toward
  the player (three-quarter, chest and face readable), \`motion\` smooth and
  per-clip \`frames\` for key moves (idle 8-10, run 10-12, attacks 8-12). Look
  at every animation's strip (\`baked_pixel_art\`) at 4x and fix what reads
  badly (a weapon lost against the body, a face, a stiff pose) in the model.
- Models that bake well: low detail, flat colors (one material per color),
  nothing thinner than two output pixels (blades and straps are kept, but
  fingers are mush: mitten hands), bold proportions (big head and hands,
  chunky limbs), poses held at extremes, a clear silhouette from the view.
- Faces get eye marks and blades become clean lines by themselves; isometric
  bakes put 1 m on one 32 x 16 tile, so buildings and characters line up.
- Code: the sheet's clips are "<animation>@<direction>"; face with
  \`entity.sprite.face(x, y)\` and play the plain animation name; move walks and
  runs at \`entity.sprite.speedOf('walk')\` (units/s, feet don't slide).`

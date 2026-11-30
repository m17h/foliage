/**
 * The pixel art section of the agent guide (sent on every agent turn, so it
 * stays short). Tool-level detail (the op list, the paint-script API) lives
 * in the tool descriptions, which are only loaded when the tools are used.
 */
export const PIXEL_GUIDE = `## Pixel art

Make 2D art as pixel documents (\`*.pixel.json\`, tools \`pixel_*\`), not by
writing PNGs: they stay editable by the user (live, undoable), export the
sprite sheet (\`<name>.sprite.json\` + PNG, optional normal map) on save and
are checked for common mistakes. The working method:

1. Size and palette first. Characters 24-32 px tall (16 in small games),
   items 12-16, tiles 16 or 32, props as needed. One palette per game:
   the first document takes a built-in palette (or the user's colors), later
   ones \`palette: "<first document>"\`.
2. Block the silhouette in 2-3 flat colors: \`pixel_draw\` grid rows for
   small precise art, \`pixel_script\` for anything procedural or repeated.
   It must read as a clear shape at 1x.
3. Shade along ramps from one light (top-left by default): base tone
   dominant, shadow on the far side, small highlights (op \`shade\` on flat
   colors, or \`polish\` on rough drafts and first passes). Outline last.
4. Look at each result at 1x and upscaled (calls return previews); fix what
   reads badly and what the quality checks report (stray pixels, doubled
   lines, banding, pillow shading, art cut off by the canvas); \`pixel_view\` mode
   \`check\` reviews the craft rules before art is done.
5. Animate in passes: key poses, then spacing (hold keys 140 ms+, fast
   mid-action, settle last), then in-betweens where a step is far
   bigger than others (\`pixel_view\` onion shows step sizes). Copy
   frames forward (\`addFrames\` copyOf). Part layers: \`pixel_animate\`;
   jointed: \`pixel_export\` \`parts\`. Leave frames the user approved
   and layers they locked.
6. Tiles, textures, iso ground, effects, direction clips: \`pixel_generate\`.

From a picture: \`pixel_reference\` makes a first pass and scores it against
the image; fix the worst listed region, re-score, stop when it says STOP,
then animate. Scripts are saved with the document: change scripted art by
editing and re-running its script. \`pixel_export\` gives the sheet to use
in a sprite component.`

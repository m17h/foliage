/**
 * The `light2d-shadows` reference topic (engine_reference("light2d-shadows")): things that block
 * 2D light (walls, solid tiles, sprites with `occluder`), sprite shadows that lean away from
 * lights, game code and a torch-lit dungeon. Pointed to from the `layers` topic.
 */
export const SHADOWS_2D_GUIDE = `## Shadows from 2D light

Needs 2D light (layers with \`"light": true\` and \`environment.light2d\`;
engine_reference("layers")). Two kinds, both off until set:

**Things that block light.** \`environment.light2d.shadows\`: { \`on\` (true),
\`softness\` 0-1 (0.5; each light's own \`softness\` widens its penumbra too),
\`darkness\` 0-1 (0.75; how much of the fill light the shadow takes away too, so
shadows read in dark scenes; 0 blocks only the light itself),
\`quality\` \`auto\` (the scene's) | \`low\` (3 lights cast at once) | \`medium\` |
\`high\` (6) }. Then walls and solid tiles of tile maps block light (not water,
slopes or one-way platforms; a map's \`"blocksLight": false\`, or a terrain's in
its \`terrains\`, lets light through), and so does any sprite with
\`"occluder": { "shape": "box", "size": [0.6, 0.3] }\` (a box at the bottom
middle of its art, width and height as parts of the frame: right for things
that stand seen from above, trees, pillars, crates) or \`{ "shape": "art" }\`
(its whole shape: side views). Every point, cone and directional light casts
(glowing sprites and torch tiles too) unless its \`light\` says
\`"shadows": false\`; the strongest in view cast at once (the quality's number),
the rest light without shadows. Faces turned to a light stay lit (a wall's
face under a torch, the grassy top of side-view ground); seen from above,
standing art is shadowed by what is between the light and its feet. Shadows
fall in lit layers that move with the world (parallax [1, 1]), from blockers
in such layers; pixel art gets them in whole art pixels and in \`bands\` steps.
The Night and Cave moods turn them on.

**Shadows that follow light.** A sprite \`shadow\` with \`"mode": "lights"\`
leans away from the lights near it instead of sitting at its \`offset\`
(\`"drop"\`, the default): a contact shadow under it plus one per strong light
(up to three), as dark as lights carry the scene against the fill light
(\`opacity\` at most). Seen from above (scenes sorted by where things stand, or
without gravity) its silhouette is cast along the ground away from each light,
longer the farther and lower the light; side view, a flat shadow on the ground
slides and stretches away. With the scene's shadows on, a light behind a wall
casts none.

**Game code.** \`entity.light.shadows = false\` stops a light casting shadows;
\`entity.sprite.occluder = 'box'\` (or \`'art'\`, \`true\`, \`{ shape, size }\`,
\`null\` to stop) makes an object block light. Changes last until the scene
loads again.

**Worked example: a torch-lit dungeon.** A top-down pixel-art scene
(\`"sort2d": "feet"\`, gravity [0, 0, 0]) with a dungeon tile map whose stone
walls and wall-torch tiles are painted, the \`world\` layer lit:
\`\`\`json
"environment": { "ambientColor": "#2c2838", "ambientIntensity": 0.16,
  "light2d": { "shadows": { "on": true, "softness": 0.4 } } }
\`\`\`
Torch tiles light the rooms and their walls cast soft shadows. Add a brazier:
an object with \`"light": { "kind": "point", "color": "#ff9a3c", "intensity":
1.3, "range": 7, "softness": 0.4, "flicker": 0.4 }\`. Make pillars and crates
block light: \`"occluder": { "shape": "box", "size": [0.7, 0.35] }\` on their
sprites. Give the player \`"shadow": { "opacity": 0.6, "blur": 1, "mode":
"lights" }\` so its shadow swings away from each torch it passes.
\`capture_viewport\` (shadows show in the editor too; \`play_game\` \`capture\`
shows flicker) and adjust softness, the fill light and light ranges until the
rooms read well.`

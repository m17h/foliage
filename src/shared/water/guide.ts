/**
 * The 2D water reference (engine_reference("water"), pointed to from the
 * "layers" and "tilemaps" topics): living water on tile maps,
 * the Water area object, settings, game code and how to check it.
 */
import { WATER_DEFAULTS } from './format'

const d = WATER_DEFAULTS

export const WATER_GUIDE = `## 2D water (reflections, waves, wobble)

2D water mirrors what is above it, has a surface that waves when things fall
in, and wobbles and darkens what is under it. Two places hold it:
- a tile map's \`"water"\` (in its \`*.tilemap.json\`): its water tiles (not lava)
  come alive. Maps without it draw their water exactly as before; new maps
  are made with \`"water": {}\`. Set it with \`tilemap_edit\` op \`settings\`
  (\`{ "op": "settings", "water": { ... } }\` merges field by field and keeps
  what the user set by hand; \`"water": null\` goes back to plain tiles).
- a Water area object for scenes without tile maps: \`components.water\`
  \`{ "size": [w, h], "view": "side" | "top", ...settings }\`, a rectangle
  centered on the object (side view: its top edge is the surface). It is drawn
  in the object's layer, over what that layer and those behind it show.

Settings (all optional; \`{}\` is the usual look): \`reflect\` (${d.reflect}), \`strength\`
0-1 (${d.strength}), \`waves\` 0-1 (${d.waves} calm, 0.8 lively; side view), \`color\` hex
(${d.color}; reflections and depth tint toward it), \`clearness\` 0-1 (${d.clearness}; low =
murky), \`ripple\` 0-1 (${d.ripple}), \`fade\` 0-1 (${d.fade}; how deep the reflection reaches),
\`wobble\` 0-1 (${d.wobble}), \`shimmer\` 0-1 (${d.shimmer}; light dancing under the surface),
\`splash\` (effect played where something falls in fast, default "${d.splash}", "" none),
\`sky\` (top-down: drifting clouds reflect too).

Side view: the reflection is the picture above the surface, flipped at it
(layers, objects, the player, lights and glows), rippled in whole art pixels
for pixel art and fading with depth. Waves are spring columns along the
surface: things falling in, climbing out and wading make them; the scene's
weather wind adds small idle waves. Top-down: sprites standing at the edge
show upside down below their feet (things lying \`flat\` do not). A sprite with
\`"reflect": false\` (its shadow, outline and glow too) never shows in water, in
either view. Waves only move in Play: check the
still look with \`capture_viewport\`, the motion with \`play_game\` \`capture\`.

Game code: \`game.water.surfaceAt(x, y?)\` is the surface's height with waves
(null where none; y picks the nearest water), \`depthAt(x, y)\` (-1 outside),
\`contains(x, y)\`, \`splash(x, y?, strength = 0.5, { effect? })\` (waves and the
splash effect), \`wave(x, y, velocity, radius?)\` (a quiet push). An object's own
water: \`entity.water\` (a Water area or a map with living water) has the same
plus \`settings\`, \`set({ strength: 0.8 })\` and \`calm()\`. A boat that bobs:
\`\`\`ts
setup({ entity, game }) {
  return {
    update() {
      const y = game.water.surfaceAt(entity.position.x, entity.position.y)
      if (y !== null) entity.position.y += (y - 0.1 - entity.position.y) * 0.2
    },
  }
},
\`\`\`
Example, a pond on a side-view map (the \`settings\` op's \`water\`, or the map file):
\`\`\`json
"water": { "strength": 0.6, "waves": 0.8, "color": "#3a7fc0", "clearness": 0.6, "shimmer": 0.3 }
\`\`\`
and a Water area in a top-down scene:
\`\`\`json
{ "id": "pond", "name": "Pond", "transform": { "position": [4, -2, 0] },
  "components": { "water": { "size": [6, 4], "view": "top", "sky": true } } }
\`\`\``

/**
 * The `layers` reference topic (engine_reference("layers")): 2D layers,
 * fills, per-sprite layering, 2D light, the 2D look and moods, game code,
 * and a worked example of dressing a flat scene. Lists come from the
 * schemas so the text never drifts.
 */
import { FILL_KINDS, FILL_MIX, MIX_INFO, MIX_MODES, SPRITE_MIX_MODES } from './format'
import { MOODS_2D } from './moods'
import { WATER_GUIDE } from '../water/guide'

const code = (values: readonly string[]) => values.map((v) => `\`${v}\``).join(', ')

export const LAYERS_GUIDE = `## 2D layers, light and look

Rich 2D scenes are made of layers: far and near backgrounds moving at
different speeds, washes of color and light over the world, glows, shadows
under things, mist in front, a vignette. All of it is plain scene-file
fields; check the result with \`capture_viewport\` (and \`play_game\` \`capture\` while
playing: drift, mist and flicker move only in the game).

**Layers.** A 2D scene's top-level \`"layers"\` lists them back to front.
Without it the scene is one implicit layer drawn exactly as before (and
per-sprite effects, fills, 2D light and the 2D look do nothing), so add
\`layers\` first. Fields (all optional except \`id\`):
- \`id\` (lowercase, digits, -, _), \`name\`, \`visible\`, \`locked\` (not pickable
  in the viewport), \`opacity\` 0-1, \`tint\` (hex, multiplies the layer).
  The user's locks protect a layer from you; generated backdrop layers come
  locked by the engine (\`lockedBy\` \`engine\`) and are yours to change.
- \`mix\`: how it mixes with what is below, on display colors like drawing
  apps: ${MIX_MODES.map((m) => `\`${m}\` (${MIX_INFO[m].line.toLowerCase()})`).join(', ')}.
- \`parallax\` [x, y]: how much it moves with the camera. 1 = with the world,
  0 = fixed to the screen, 0.2-0.8 = far backgrounds, 1.2-1.6 = foreground.
  Measured from where the scene's first camera starts (what that camera
  shows at the start is where you place things).
- \`drift\` [x, y] world units/s (clouds, mist; while playing), \`offset\` [x, y].
- \`repeat\`: \`none\` | \`x\` | \`y\` | \`both\`: repeats the layer's contents forever
  (spacing \`repeatSize\` [w, h], default the contents' size). One wide
  background image + \`"repeat": "x"\` tiles endlessly.
- \`light\`: true = lit by 2D light (below); false shows the art as drawn.
- \`fill\`: a generated picture drawn before the layer's objects, no image
  needed: \`kind\` ${code(FILL_KINDS)}; \`color\`, \`colors\` (gradient, 2-5, top to
  bottom), \`angle\` (gradient direction / shaft lean, degrees), \`amount\` 0-1,
  \`scale\` (puff or beam size, world units), \`height\` + \`thickness\` (the band
  of world Y it covers; 0 = everywhere), \`speed\` (churn), \`softness\` 0-1,
  \`pixelate\` (in art pixels; default true), \`seed\`. \`color\`, \`gradient\` and
  \`vignette\` cover the screen (give them parallax [0, 0]); mist, clouds and
  shafts live in the layer's world. Usual mixes: ${FILL_KINDS.map((k) => `${k} \`${FILL_MIX[k]}\``).join(', ')}.

An object's layer is \`"layer": "<id>"\` on the entity (beside \`name\`);
children inherit their parent's; objects without one are in the layer with
id \`world\` (else the first). Draw order inside a layer is as before (Z,
then sprite \`order\`). Unknown layer ids are an error in the scene file.

**Per-sprite layering** (sprite component fields, layered scenes):
- \`mix\`: ${code(SPRITE_MIX_MODES)} (with what is before it in its layer;
  \`add\` for fire and magic, \`multiply\` for shadow blobs).
- \`glow\`: { \`light\` (light it gives off in lit layers, 0-10), \`radius\` (reach
  past the art), \`color\` (\`"auto"\` = the art's colors), \`halo\` (soft bloom
  around it) }. Glowing sprites are not darkened by light.
- \`shadow\`: { \`color\`, \`opacity\`, \`offset\` [x, y] art px, \`blur\` art px (0 crisp) }.
- \`outline\`: { \`color\`, \`width\` 1-4 art px, \`opacity\` }.
- \`overlay\`: { \`color\`, \`amount\` } (hit flash, silhouette);
  \`gradientMap\`: { \`colors\` dark to light, \`amount\` } (recolor by brightness).
- \`stack\`: up to 8 extra images drawn with it, no extra objects: { \`image\`,
  \`behind\`, \`offset\` [x, y], \`scale\` [x, y], \`color\`, \`opacity\`, \`mix\`,
  \`animation\` (own; empty follows the sprite's frame when the sheets match),
  \`glow\` }.
- \`light\`: \`"none"\` = shows as drawn in a lit layer; \`normals\`: \`auto\` (the
  sheet's normal map, else one made from pixel art automatically), \`art\`
  (always made from the art), \`flat\`.
- \`cycles\`: color cycling (colors of the art moving along a ramp: water,
  lava, runes), in any scene, layered or not; fields under "Sprite sheets"
  (\`engine_reference("sprites")\`). Works with every field above.

**2D light.** In layers with \`"light": true\` the picture is the art times
(the fill light + lights). Units: 1 = the art as drawn, when
\`environment.light2d\` is present (write it, \`{}\` is enough, whenever a layer
is lit; without it values are read in three's 3D units, pi = as drawn; the
editor converts when light first comes on). Fill light =
\`environment.ambientColor\` x \`ambientIntensity\` (1 = as drawn; 0.35 = night;
0.15 = cave). Lights are the
usual \`light\` objects: \`point\` (a pool of radius \`range\`), \`spot\` (a cone
pointing along the object's local -Y, i.e. down at rotation 0; rotate Z to
aim; \`angle\` = cone width), \`directional\` (even light; shapes normal-mapped
art from its direction), \`ambient\` (adds to the fill light). \`intensity\` 1
adds the light's full color at its middle (0.6-2 typical; a glow's \`light\` 1 does). 2D extras:
\`softness\` 0-1 (crisp pool .. long fade, default 0.5), \`flicker\` 0-1 (a flame;
while playing). A light acts at its spot on screen, in every lit layer.
\`environment.light2d\`: { \`pixel\` (light changes in whole art pixels,
default true), \`bands\` (0 smooth, 2-8 steps), \`shape\` (0-2, how strongly
normal-mapped art reacts), \`shadows\` (below) }.

**Shadows from light.** Two kinds, both off until set:
- Things that block light: \`environment.light2d.shadows\`: { \`on\` (true),
  \`softness\` 0-1 (0.5; each light's own \`softness\` widens its penumbra too),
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
- Shadows that follow light: a sprite \`shadow\` with \`"mode": "lights"\` leans
  away from the lights near it instead of sitting at its \`offset\`: a contact
  shadow under it plus one per strong light (up to three), as dark as lights
  carry the scene against the fill light (\`opacity\` at most). Seen from above
  (scenes sorted by where things stand, or without gravity) its silhouette is
  cast along the ground away from each light, longer the farther and lower the
  light; side view, a flat shadow on the ground slides and stretches away. With
  the scene's shadows on, a light behind a wall casts none.

**Wind and touch (\`sway\`, sprite field, any 2D or 3D scene, with or
without layers).** Plants and hanging things move with the scene's wind
(\`environment.weather\` \`wind\` 0-1 and \`windDirection\`; game code
\`game.effects.wind\`) and bend when characters or anything else moving passes
through them, springing back with a little overshoot: bushes, flowers, grass,
trees, banners, flags, vines, lanterns on chains. Gusts run across the scene
so neighbours move one after another, each object has its own flutter, and
with no wind a small breeze remains. Pixel art moves in whole art pixels per
row band (rows by the anchor stay, never smeared); smooth art bends smoothly;
outlines, shadows, glows, stacked images and dissolve move with it.
\`sway\`: { \`amount\` 0-2 (0.5 a plant; 0.2-0.3 a big tree; 1 tall grass),
\`anchor\` \`bottom\` (its base stays: plants) | \`top\` (hangs and swings:
banners, vines, lanterns) | \`whole\` (bobs: floats, hovering signs), \`touch\`
0-1 (how much passers-by push it, 0.6), \`stiffness\` 0-1 (0 soft and slow, 1
quick), \`speed\` (its flutter, 1), \`rustle\` (optional effect played where
something pushes through, e.g. \`"builtin:falling-leaves"\`) }; \`{}\` gives the
defaults. Use it on plants and hanging cloth or chains, not on characters,
props or buildings. Tile maps: the map file's \`sway\` { \`amount\` (1),
\`touch\` (0.7) } moves its plant tiles the same way (tufts, flowers, reeds,
crops, bushes, trees; vines and chains swing; tall grass ripples); new maps
have it, maps without it stand still. It moves while playing (and in the
editor while View › Play effects is on), so check it with \`play_game\`
\`frames\` (a strip over time) and walk a character through. Game code:
\`entity.sprite.sway = { anchor: 'top' }\` (merged with what it has), \`= null\`
stops; reading it gives the settings or null.

**2D look** (layered scenes): \`environment.look\` as in 3D, using
\`exposure\`, \`grade\`, \`temperature\`, \`tint\`, \`contrast\`, \`saturation\`, \`bloom\`
(glow of bright light and of glowing sprites) and \`vignette\` (the look never
softens 2D art: no blur, no anti-aliasing; soften chosen layers with \`blur\`, below). \`environment.screen\` (retro):
\`scanlines\`, \`aberration\`, \`grain\`, \`curvature\` (0-1), \`colors\` (0 = all, else
levels per channel, dithered in art pixels). Without \`look\` nothing is graded.

**Painted depth** (painted, non-pixel 2D: the Hollow Knight or Ori look).
Distance in painted 2D comes from far layers fading into the air and from
soft focus. Layer fields (all optional; absent = as drawn):
- \`haze\`: { \`color\` (the air: usually the sky near the horizon), \`amount\`
  0-1 }: pulls the layer toward the color, keeping its shape (far hills pale
  and bluish). Pixel art may use it too: it recolors, never softens.
- \`blur\`: how far the layer's picture spreads, in world units at the screen
  (the same look at any window size): about 0.3-0.8% of the view's height for
  far layers, 1-3% for an out-of-focus foreground. Transparency is kept (soft
  edges, no fringes). **Pixel-art scenes** (a pixel-perfect camera) ignore
  \`blur\` so pixels stay crisp, unless the layer also has
  \`"blurPixelArt": true\` (only when the user asks for blurred pixel art).
  Layers without blur or haze cost nothing extra.
The Layers panel's **Add depth** sets both for every layer from its parallax
in one step: the layer that stays sharp (the world, parallax 1) is clear;
farther layers get more haze and a little blur, nearer ones more blur. It
leaves alone layers with a generated fill, a mixing mode other than normal,
or parallax 0. By hand, with a view 10 units tall (\`orthoSize\` 5): far
mountains at parallax 0.2 \`"haze": { "color": "#9fb4d4", "amount": 0.4 },
"blur": 0.05\`; hills at 0.55 haze 0.22, blur 0.03; the world sharp; branches
in front at parallax 1.5 \`"blur": 0.1\`. \`capture_viewport\` and adjust.

**Moods** (one choice: fill light, look, which layers are lit, a "Mood" wash
layer \`mood-wash\` at the front). The Look section's swatches apply them; by
file, write the same fields:
${MOODS_2D.map((m) => `- ${m.label} (\`${m.id}\`): fill \`${m.ambientColor}\` x ${m.ambientIntensity}, layers lit: ${m.lit ? 'yes' : 'no'}${m.wash ? `, wash ${m.wash.fill.kind} \`${m.wash.mix}\` at ${m.wash.opacity}` : ''}; look ${JSON.stringify(m.look)}.`).join('\n')}

**Game code.** \`game.layers.get('mist')\` (id or name) gives the live layer:
\`visible\`, \`opacity\`, \`tint\`, \`mix\`, \`parallax\`, \`drift\`, \`offset\`, \`light\`,
\`fill\` (change its fields in place), \`blur\` (0 = sharp), \`blurPixelArt\`,
\`haze\` ({ color, amount } or null; change its fields in place) and \`await layer.fade(0, 2)\` (opacity over
2 s of game time). \`game.layers.list\`. \`entity.layer = 'foreground'\` moves an
object. Lights flicker by code with \`entity.light.intensity = ...\`; a glow
sprite's light by \`entity.sprite\`'s component is in the scene file only.
\`entity.light.shadows = false\` stops a light casting shadows;
\`entity.sprite.occluder = 'box'\` (or \`'art'\`, \`{ shape, size }\`, \`null\`)
makes an object block light. Changes last until the scene loads again.

**Worked example: dressing a flat scene.** A 2D platformer with ground and
a player (16 px per unit, pixel-perfect camera at [0, 2, 50]):
\`\`\`json
"layers": [
  { "id": "sky", "name": "Sky", "parallax": [0, 0],
    "fill": { "kind": "gradient", "colors": ["#1d2550", "#6d4c8f", "#f08a5d"] } },
  { "id": "far", "name": "Far hills", "parallax": [0.3, 0.5], "repeat": "x", "tint": "#8b86c9" },
  { "id": "near", "name": "Near trees", "parallax": [0.65, 0.8], "repeat": "x", "light": true },
  { "id": "world", "name": "World", "light": true },
  { "id": "dusk", "name": "Dusk", "mix": "softLight", "opacity": 0.5, "parallax": [0, 0],
    "fill": { "kind": "gradient", "colors": ["#5a4aa8", "#ff9466"] } },
  { "id": "mist", "name": "Mist", "mix": "screen", "parallax": [1.3, 1.1], "drift": [0.4, 0], "opacity": 0.7,
    "fill": { "kind": "mist", "color": "#c9d6ff", "amount": 0.4, "height": -0.5, "thickness": 3 } },
  { "id": "vignette", "name": "Vignette", "mix": "multiply", "parallax": [0, 0],
    "fill": { "kind": "vignette", "color": "#000000", "amount": 0.5 } }
]
\`\`\`
Put the hill sprites in \`"layer": "far"\`, the trees in \`"near"\`. Set
\`"ambientColor": "#ffb48a", "ambientIntensity": 0.6, "light2d": {}\`, then a
lantern: a child of the player with \`"light": { "kind": "point", "color":
"#ffc477", "intensity": 1.4, "range": 6, "softness": 0.3, "flicker": 0.3 }\`, and
\`"glow": { "light": 0, "halo": 1.2 }\` on the lantern sprite. Add
\`"look": { "bloom": 0.45, "vignette": 0.2, "grade": "warm" }\` to the
environment. \`capture_viewport\` and adjust.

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
rooms read well.

${WATER_GUIDE}`

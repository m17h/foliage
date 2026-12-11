/**
 * The `look` reference topic (engine_reference("look")): moods, sky, sun,
 * fog, post-processing, quality and materials. Lists come from the schemas
 * so the text never drifts.
 */
import { BUILTIN_INFO, BUILTIN_MATERIALS } from '../material'
import { MOODS } from './moods'
import { GRADES, QUALITY_LEVELS, SKY_KINDS, TONE_MAPPINGS } from './schema'

const code = (values: readonly string[]) => values.map((v) => `\`${v}\``).join(', ')

export const LOOK_GUIDE = `## The look of 3D worlds

A 3D scene's \`environment\` can hold \`sky\`, \`fog\`, \`look\` (the camera's
color and effects), \`pixels\` (3D drawn as pixel art), \`quality\` and \`mood\`. Without them a scene is plain
(flat \`background\`, studio light): fine for blockouts, flat for a game.
The editor and the game draw them identically. 2D scenes ignore them.

**Moods** set sky, sun, fog, fill light and grade together (one undo step);
start there and adjust: \`set_environment({ environment: { mood: "golden-hour" } })\`.
${MOODS.map((m) => `- \`${m.id}\`: ${m.description}`).join('\n')}
- \`none\`: back to the plain look.

**Sun and time of day.** The sun is the first enabled directional light (or
\`sky.sun\`, an entity id). The sky, fog and shadows follow its direction;
\`timeOfDay\` (0-24) turns it (sunrise ~5:20 in the east +X, noon high in
the south +Z, sunset ~18:40 west; \`sky.heading\` turns that path). Its
color and strength follow its height automatically (warm and weak near the
horizon; below it the moon shines instead), so keep the light's own color
near white. Game code: \`game.sky.timeOfDay = 18\` (day cycles),
\`game.sky.quality = 'low'\`. Big worlds (shadow casters spread over more than
~40 m) get cascaded sun shadows that follow the camera.

**sky** (fields merge): \`kind\` ${code(SKY_KINDS)}; \`timeOfDay\`, \`heading\`,
\`haze\` 0-1 (crisp blue .. milky), \`clouds\` 0-1 (coverage), \`cloudSpeed\`
(drift while playing), \`cloudShade\` 0-1 (storm-dark undersides), \`stars\`
0-1, \`style\` \`realistic\`|\`stylized\` (+ \`top\`, \`horizon\` hex colors),
\`image\` (project path of a 2:1 panorama .hdr/.exr/.png/.jpg/.webp, or 6 cube
faces +X,-X,+Y,-Y,+Z,-Z) with \`rotation\`, \`brightness\`, \`lighting\` (how much
the sky lights objects, 0-4). The sky also gives reflections and soft fill
light; \`ambientIntensity\` adds flat light on top (moods keep it low).

**fog**: \`amount\` 0-1 (distance fog; 0.05 light haze, 0.4 thick), \`ground\`
0-1 (fog pooling below \`height\` meters), \`start\` (meters kept clear),
\`color\` \`auto\` (the sky's horizon, glowing toward the sun) or hex.

**indoor** (rooms, caves, dungeons, covered streets): \`{}\` turns it on, \`null\`
off. Places with a roof or rock above keep out the sky's light (its fill and
reflections; the sun is shadowed anyway) and point/spot lights spread a soft
bounce around them, so lamps and torches light a room; open ground looks the
same. \`sky\` 0-1 (daylight still reaching covered places, default 0.12),
\`bounce\` 0-2 (default 1). Built from solid shadow-casting meshes seen from
above, so it is the quick route for any interior; doorways and windows under
a roof do not let daylight in by themselves (a soft light there does), and
the fill light (\`ambientIntensity\`) still reaches everywhere as the floor.

**look** (post-processing):\`exposure\` (1), \`toneMapping\` ${code(TONE_MAPPINGS)},
\`grade\` ${code(GRADES)}, \`temperature\`, \`tint\`, \`contrast\`, \`saturation\`
(-1..1, 0 = unchanged), \`bloom\` 0-1, \`ao\` 0-1 (contact shadows),
\`vignette\` 0-1, \`antialias\`. \`quality\`: ${code(QUALITY_LEVELS)} (scales
shadows, ambient occlusion, bloom, anti-aliasing; default medium).

**pixels** (the whole 3D picture drawn as pixel art, for 2.5D games): \`{}\`
on, \`null\` off. Everything (models, terrain, sky, effects) is drawn at a low
resolution and enlarged with hard square pixels, with outlines from the
depth, so ordinary models read as pixel art from any camera angle. Fields:
\`height\` art pixels from top to bottom of the screen (90-1080, default 270;
180 chunky, 360 fine), \`outline\` 0-1 (dark lines where something stands in
front of what is behind), \`edges\` 0-1 (light lines on ridges and corners),
\`shades\` 0-16 (every lamp, torch and the sun lights in that many tones,
like a short shading ramp, default 4; the colors and textures themselves stay as they are;
0 smooth), \`texture\` 0-1 (plain-colored surfaces painted in clusters of a darker,
cooler and a lighter, warmer tone at the art-pixel size, so flat facets read as painted;
small clusters, gentle on dark surfaces), \`round\` 0-1 (leaves, bushes and crowns, by a
material name like Leaf, Foliage, Bush, Crown, Hedge, lit as one soft round shape instead of
facet by facet; looks turned on now start at 0.7), \`crisp\` 0-1 (art pixels set apart from
neighbours so soft light and textures read as clusters; new looks 0.35). Name foliage materials so.
Bold shapes, flat or simply textured colors and a clear key light read best;
details under one art pixel vanish, so make props chunky. Pair it with
\`AngleCamera\` (topic \`characters\`) on an orthographic camera, which is
snapped to the pixel grid so nothing shimmers while it moves (perspective
works too). Pixel-art sprites can stand in the same world (sprite
\`billboard: "upright"\`, \`lit: true\`).

Examples: \`{ mood: "night", fog: { amount: 0.2 } }\`; \`{ timeOfDay: 7 }\`;
\`{ sky: { clouds: 0.8 }, look: { grade: "cinematic" } }\`; \`{ fog: null }\`.
Check with \`capture_viewport\` (it shows the look) or \`play_game\` with \`capture\`.

## Materials and textures

\`mesh.material\` names what a mesh is made of (its \`color\`, \`metalness\` and
\`roughness\` then do not apply): \`"builtin:<name>"\`, a project
\`*.material.json\`, or an image path (its colors, repeating every meter).
Built-ins need no files and are tileable in world meters (seamless across
blocks of any size): ${BUILTIN_MATERIALS.map((name) => `\`${name}\` (${BUILTIN_INFO[name].description.toLowerCase()})`).join(', ')}.
Use \`update_entity\` (the fields you give merge into the mesh):
\`{ "mesh": { "shape": "plane", "material": "builtin:grass" } }\`.

A material file (every field optional):

\`\`\`json
{ "format": "foliage.material", "version": 1,
  "base": "stone", "color": "#8fa07a",
  "map": "assets/textures/moss.png", "normalMap": "assets/textures/moss_n.png",
  "roughness": 0.9, "tileSize": [2, 2], "mapping": "world" }
\`\`\`

Fields: \`base\` (a built-in to start from), \`kind\` \`standard\`|\`water\`|\`glass\`,
\`color\`, \`map\` (color image), \`normalMap\` (OpenGL style), \`normalScale\`,
\`roughness\` + \`roughnessMap\` (G), \`metalness\` + \`metalnessMap\` (B), \`aoMap\`
(R), \`emissive\` + \`emissiveIntensity\` + \`emissiveMap\` (glow; bloom picks it
up), \`opacity\`, \`alphaCutoff\` (cut-out leaves), \`tileSize\` [w, h] (meters
per repeat with \`mapping: "world"\`; repeats per UV unit with \`"uv"\`),
\`doubleSided\`. A mossy stone ground: \`{ "base": "stone", "color": "#8fa07a" }\`.
Water: a \`plane\` with \`builtin:water\` (animated waves, sky reflections);
glass: a thin box with \`builtin:glass\`. Materials are shared: changing
\`entity.mesh.material\` in game code changes every mesh using it.`

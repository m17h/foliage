/**
 * The `effects` reference topic (engine_reference("effects")): effect files,
 * the `effect` component, weather and wind, game code, with worked
 * examples. Lists come from the schemas and the library so they never drift.
 */
import { BLEND_MODES, EMITTER_SHAPES, PARTICLE_ALIGNS, PARTICLE_SHAPES } from './format'
import { BUILTIN_PALETTE_NAMES } from './picture'
import { BUILTIN_EFFECTS } from './library'
import { WEATHER_KINDS } from './weather'

const code = (values: readonly string[]) => values.map((v) => `\`${v}\``).join(', ')

export const EFFECTS_GUIDE = `## Effects and weather

Fire, smoke, sparks, splashes, magic and weather are particle effects,
drawn the same in the editor and in Play, in 3D and (as pixel art) in 2D.

**Put one in a scene**: an object with an \`effect\` component.
\`{ "effect": { "effect": "builtin:campfire" } }\` is all it needs; it plays
when the scene starts. Fields: \`effect\` (\`builtin:<id>\` or a project
\`*.effect.json\`), \`autoplay\` (true), \`loop\` (omitted: the effect's own),
\`amount\` (particles x, 1), \`size\` (scales particles, shapes, speeds and its
light, 1), \`speed\` (time x, 1), \`color\` (recolors the whole effect around
it: blue fire, green smoke), \`light\` (its flickering light, true), \`style\`
\`auto\`|\`smooth\`|\`pixel\` (auto: pixel art in 2D scenes, snapped to the
camera's pixels per unit), \`bone\` (follow a bone of the object's model,
e.g. "hand_r" for a torch in the hand), \`seed\`. Put effects on the ground
where they belong (campfires at the terrain height: \`game.terrain\`/the
editor places them for you). The object needs no mesh; the editor shows a
sparkle icon. Check what you made with \`view_effect\` (a contact sheet over
time) and \`capture_viewport\`.

Built-ins (\`builtin:<id>\`): ${BUILTIN_EFFECTS.map((e) => `\`${e.id}\` (${e.category}${e.loop === false ? ', once' : ''})`).join(', ')}.

**Effect files** (\`effects/<name>.effect.json\`; every built-in is this
format, so start from one: the inspector's "Make my own from this…" copies
it into the project). An effect has \`name\`, \`category\`, \`duration\` (s of
one cycle; bursts and delays count from its start), \`loop\`, \`prewarm\`
(starts as if already burning), \`color\` (its main color, for recoloring),
\`extent\` (m across, for framing), \`emitters\` (1-12), optional \`light\`
{ color, intensity, range, flicker 0-1, followBursts (flashes with bursts:
explosions), fade, offset }, and \`pixel\` { size, colors, fps, palette } for
the 2D version (below).

**Changing an effect**: \`view_effect({ effect or entity, set: {...} })\` merges
the change into the file and shows the result in one call: \`set\` is a
partial effect (\`{ emitters: [{ name: "flames", rate: 60, forces: { gravity:
-3 } }] }\`; emitters by name, a new name adds one, \`{ name, remove: true }\`
removes one, \`null\` removes a field). On an object playing a built-in it
makes that object's own copy first. The user also tunes effects by hand
(Inspector › Particles: rate, lifetime, speed, gravity, size and color over
life...). The editor records those fields in the file's \`hand\` record
(\`"hand": { "flames": ["rate", "forces.gravity"], "@effect": ["loop"] }\`,
per part name, \`@effect\` for the effect's own fields): \`set\` keeps their
values unless you pass \`force: true\`, which is for when they asked for that
change. Prefer \`set\`; if you write the whole file, keep every hand-set value
and the \`hand\` record as they are (a write that drops them is flagged), and
never add marks to it yourself.

Each emitter: \`name\`; \`shape\` { type ${code(EMITTER_SHAPES)}, radius,
size [x,y,z], angle (cone), surface (only the shell/rim), offset };
\`rate\` (per s), \`ratePerMeter\` (trails behind moving objects), \`bursts\`
[{ time, count, cycles, interval, chance }], \`delay\`, \`duration\`, \`max\`
alive; \`lifetime\`, \`speed\`, \`size\`, \`rotation\`, \`spin\` take a value or
[min, max]; \`direction\` + \`spread\` (degrees; spheres emit outward, cones
open around the direction); \`velocity\`, \`inherit\` (share of the object's
motion); over life: \`sizeOverLife\` and \`opacity\` (evenly spaced values
like [0, 1, 0], or [t, v] pairs), \`color\` (hex colors evenly spaced, or
[t, "#hex"] pairs); \`palette\` (each particle picks one color: confetti,
leaves); \`colorVariation\` { color, amount }; \`aspect\`; \`brightness\` (>1
glows through bloom: fire 4-6, sparks 8-10); \`flicker\` 0-1 (twinkle);
\`forces\` { gravity (m/s² down; negative rises like hot air), drag, wind
(how much the scene's wind carries it), turbulence (number or { strength,
scale, speed }), attract { point, strength }, orbit (deg/s around the
object's up), acceleration [x,y,z] }; \`collide\` { bounce, friction, die,
offset } (hits the terrain or the floor under the effect); \`space\`
\`world\` (particles stay where born: smoke behind a moving torch) or
\`local\` (move with the object: portals); \`render\` { shape
${code(PARTICLE_SHAPES)} (drawn by the engine; smoke and flame are
animated), blend ${code(BLEND_MODES)} (add glows: fire, sparks, magic;
normal covers: smoke, dust, leaves), align ${code(PARTICLE_ALIGNS)}
(velocity stretches along motion by \`stretch\` seconds: rain, sparks;
ground lies flat: ripples, shockwaves), \`lit\` (takes the scene's light:
smoke), \`soft\` (m of fade into the ground), \`frames\` (flipbook plays per
life), \`trail\` { length s, width m, points, color }, \`order\`, \`picture\`
(the project's own art instead of \`shape\`: below) };
\`subEmitters\` [{ on death|collide|birth, emitter (another emitter's name,
which then only emits this way), count, chance, inherit }].

A small fire of your own (coordinates in meters, Y up):

\`\`\`json
{ "format": "foliage.effect", "version": 1, "name": "Brazier", "category": "fire",
  "color": "#ff7a1f", "extent": 0.8, "prewarm": true,
  "emitters": [
    { "name": "flames", "shape": { "type": "disc", "radius": 0.15 }, "rate": 40,
      "lifetime": [0.4, 0.8], "speed": [0.4, 0.8], "size": [0.22, 0.34],
      "sizeOverLife": [0.6, 1, 0.3], "color": ["#fff2c0", "#ffa040", "#c03010"],
      "opacity": [0, 1, 0], "brightness": 5,
      "forces": { "gravity": -2, "drag": 1.4, "turbulence": 0.8 },
      "render": { "shape": "flame", "blend": "add", "align": "upright" } },
    { "name": "smoke", "shape": { "type": "point", "offset": [0, 0.6, 0] }, "rate": 4,
      "lifetime": [2, 3], "speed": [0.4, 0.7], "size": [0.3, 0.4], "sizeOverLife": [0.5, 2],
      "color": "#5a5652", "opacity": [0, 0.3, 0], "forces": { "gravity": -0.3, "wind": 1 },
      "render": { "shape": "smoke", "blend": "normal", "lit": true } } ],
  "light": { "color": "#ff9040", "intensity": 4, "range": 5, "flicker": 0.4 } }
\`\`\`

Chains: a firework is a \`rocket\` (one burst, a trail, \`subEmitters\`
[{ on: "death", emitter: "burst", count: 140 }]), a \`burst\` sphere whose
particles fire \`glitter\` on death with chance 0.45. Rain that splashes:
drops with \`collide: { die: true }\` and \`subEmitters\` [{ on: "collide",
emitter: "splash" }]. A file with a mistake is reported (field and what is
allowed) and shows nothing until fixed.

**Your own particle pictures** (\`render.picture\`): a part draws the
project's own art instead of an engine shape: \`{ "file":
"effects/coin.pixel.json" }\` (a pixel art document: its frames), a
\`*.sprite.json\` (its frames; \`animation\` picks one), or an image (PNG;
\`columns\` and \`rows\` make it a sheet of frames). Frames play by \`play\`:
\`life\` (default: over each particle's life, \`render.frames\` times: puffs that
break up, a hit flash), \`random\` (each particle keeps one random frame:
leaves, debris, runes), \`fps\` (\`fps\` frames a second, default the
document's own timing or 12; \`loop\` false stops on the last frame: spinning
coins). \`frames\` uses only the first N. \`tint\` (default false) multiplies
the art by the color over life: draw white art with tint true to recolor it;
keep it false for art in its own colors. \`shape\` stays as the fallback
while the file loads or if it is missing. In 2D pixel art one picture pixel is
one art pixel: a 12x12 picture is 12 art pixels across when the particle is
at the middle of its \`size\` range (size and sizeOverLife grow it in whole
steps 2x, 3x, shrink it in whole pixels), turns only in quarter turns, and
keeps its exact colors (drawn like a sprite, covering, unless tinted); in 3D it is \`size\` meters, smoothly filtered.
Repainting the file updates the effect at once, in the editor and in Play.

When to draw one: built-in shapes are right for background things (torches,
dust, fireflies). The game's signature moments (coin pickups, a skull when an
enemy dies, runes of a spell, hand-drawn hit puffs, a level-up burst) look
like *this* game with its own pictures. Draw it with the pixel tools in the
game's palette: \`pixel_create\` a small document next to the effect (8-24 px,
about the particle's size in art pixels: size in m x the scene's pixels per
unit; 2-8 frames for life or fps play), draw with \`pixel_draw\` or
\`pixel_script\`, check it with \`pixel_view\` (frames mode), then point
\`render.picture\` at it and check the motion with \`view_effect\` (\`pixel:
true\` for 2D). Big readable shapes, few colors, an outline from the darkest
color, shapes that break up instead of fading. \`pixel_generate\` kind effect
(slash, impact, explosion, smoke, fire, sparkle, magic, splash) makes such a
clip in the palette in one call: use it as a picture with play life. The
person can also pick or draw pictures by hand (Particles › Picture › "Draw
your own…" opens Pixel Studio).

**Pixel art done right** (2D, \`pixel\`): particles always snap to the art's
pixel grid and are redrawn in upright pixels (never a rotated grid); trails
are drawn as whole pixels. \`pixel.fps\` (e.g. 12) moves and animates the
effect in steps like hand-drawn effects (omitted: every frame).
\`pixel.palette\` locks every drawn color to a palette: a built-in
(${BUILTIN_PALETTE_NAMES.map((n) => `\`${n}\``).join(', ')}), a project
\`*.pixel.json\` or \`*.pixelstyle.json\` (its palette), or a list of hex
colors; glowing parts then cover instead of adding, so the screen shows
exactly the palette. Use the game's own palette for every effect of a pixel
game, and write the effect's colors in it too (the Particles section's
Palette row moves a whole effect onto a palette in one step).

**Weather** is a scene setting next to the mood: \`environment.weather\` {
kind ${code(WEATHER_KINDS)}, amount 0-1, wind 0-1 (0 calm, 1 a gale; moves
effects, terrain grass and trees), windDirection (compass degrees it blows
toward: 0 north -Z, 90 east +X), wet }. Weather follows the camera, stays
out from under roofs (3D, medium and high quality), splashes on what is on
top, and is a screen layer in 2D. Moods bring their own: \`stormy\` heavy
rain and wind, \`foggy-morning\` mist (marked \`fromMood\`; weather set by
hand stays when the mood changes). Set it with
\`set_environment({ environment: { weather: { kind: "snow", amount: 0.7 } } })\`
(fields merge; \`weather: null\` clears it).

**Game code**: \`entity.effect?.play()\`, \`stop()\` (particles finish),
\`clear()\`, \`burst(30)\`, \`amount\`, \`speed\`, \`playing\`, \`particles\`.
\`game.effects.spawn('explosion', position)\` plays a one-shot that removes
itself (a looping effect plays one cycle); options \`{ size, color, amount,
rotation, duration (a looping effect plays that long), loop: true (keeps
playing until stopped), attach: entity, bone: 'hand_r', light, seed }\`
(\`spawn('torch', { attach: hero, bone: 'hand_r' })\` follows the hand until
destroyed). \`game.effects.wind
= { strength: 0.8, direction: 90 }\` changes the wind while playing;
\`game.effects.builtins\` lists the built-ins. A behavior setting that
chooses an effect is \`{ type: 'effect', default: 'dust-puff' }\` (the card
shows the effect picker; the value is what \`spawn\` takes, \`''\` for none). The engine's character
controllers play \`footstep-dust\` under each step on dusty ground
(parameter \`footstepDust\`).`

/**
 * The `effects` reference topic (engine_reference("effects")): effect files,
 * the `effect` component, weather and wind, game code; the `effects-fields`
 * topic: every field of an effect file, with an example; and the `effects-library` topic: every built-in by kind, with
 * what it is for. Lists come from the schemas and the library so they never
 * drift.
 */
import { BLEND_MODES, EFFECT_CATEGORIES, EFFECT_PROPS, EMITTER_SHAPES, PARTICLE_ALIGNS, PARTICLE_SHAPES } from './format'
import { BUILTIN_PALETTE_NAMES } from './picture'
import { BUILTIN_EFFECTS, CATEGORY_LABELS } from './library'
import { MAX_VARIANTS } from './takes'
import { EFFECT_SOUNDS } from '../sound/library'
import { BUILTIN_PICTURES } from './builtin-pictures'
import { WEATHER_KINDS } from './weather'
import { DISTORT_KINDS } from './distort'
import { DISSOLVE_PATTERNS } from '../sprite-dissolve'

const code = (values: readonly string[]) => values.map((v) => `\`${v}\``).join(', ')

export const EFFECTS_GUIDE = `## Effects and weather

Fire, smoke, sparks, splashes, magic and weather are particle effects,
drawn the same in the editor and in Play, in 3D and (as pixel art) in 2D.

**Built-in or the game's own.** Built-ins are right for background and
ambient things: torches, campfires, dust, fireflies, rain splashes. The
game's signature moments (the player's attack, pickups, level-ups, getting
hurt, a boss's moves, defeating an enemy) get the project's OWN effects,
made in the project's effect style, with custom pictures where they help
(a coin, a skull, runes, hand-drawn hit puffs): those make a game look like
itself. Start from the closest built-in (\`view_effect\` \`copyTo\` makes the
project's own copy, in the style: below) or write one from scratch in
\`effects/<name>.effect.json\`. Always look at what you made with
\`view_effect\` (and \`check: true\` before calling it done), then in the
game with \`play_game\` \`frames\`.

**The project's effect style** (\`effects/style.json\`, optional; the user
sets it by hand in "Effect style…"): \`{ "format": "foliage.effectstyle",
"version": 1, "palette": "meadow", "look": "chunky", "pixelSize": 1,
"budget": 2000 }\`. \`palette\` (a built-in palette, a project
\`*.pixel.json\`/\`*.pixelstyle.json\`, or hex colors): write the effect's
colors in it and set its \`pixel.palette\` to it. \`look\` \`soft\` (smooth
motion) or \`chunky\` (pixel art steps: \`pixel.fps\` 12, \`pixel.colors\` 3).
\`pixelSize\` (\`pixel.size\` of new effects). \`budget\`: particles the
effects placed in one scene may reach together (default 2000; the editor
warns above it). Every field is optional; read it before making effects for a
game, follow it, and set it (write the file) when the user asks for a look.
\`view_effect\` reports it, and the copies "Make my own" and your \`set\` on a
built-in make are already in it.

**Craft (what makes an effect read).**
- Timing: anticipation (a short gather or flash), impact (the brightest,
  biggest moment, very fast), dissipation (slower, breaking up). Most of an
  effect's life is the falloff; fast in, slow out.
- Hot core to cool edge: the center brightest and lightest (white, yellow),
  the edges darker and cooler (orange, red, purple); colors over life follow
  the same path.
- Value contrast with the background: a dark game needs bright effects, a
  bright one needs dark outlines or darker cores; check on both backgrounds
  of the contact sheet.
- Silhouette before detail: the shape must read in one frame at game size
  (a ring, a burst, a slash); detail second.
- Pixel art: few, big particles (2+ art pixels) that break apart into
  smaller ones instead of fading out; uneven timing (hold the impact frame,
  then quick steps); \`pixel.fps\` 8-12 for stepped hand-drawn motion; keep
  to the palette (\`pixel.palette\`). No particle under one art pixel.
- Keep it short: hits and pickups 0.2-0.6 s, explosions under 1.5 s (smoke
  may trail); nothing should linger after its moment.
- Restraint: one strong effect beats five busy ones; leave the budget room
  for the rest of the scene.

**Put one in a scene**: an object with an \`effect\` component.
\`{ "effect": { "effect": "builtin:campfire" } }\` is all it needs; it plays
when the scene starts. Fields: \`effect\` (\`builtin:<id>\` or a project
\`*.effect.json\`), \`autoplay\` (true), \`loop\` (omitted: the effect's own),
\`amount\` (particles x, 1), \`size\` (scales particles, shapes, speeds and its
light, 1), \`speed\` (time x, 1), \`color\` (recolors the whole effect around
it: blue fire, green smoke), \`light\` (its flickering light, true), \`style\`
\`auto\`|\`smooth\`|\`pixel\` (auto: pixel art in 2D scenes, snapped to the
camera's pixels per unit), \`bone\` (follow a bone of the object's model,
e.g. "hand_r" for a torch in the hand), \`target\` (where its beams go:
another object's id or name, or [x, y, z] from this object), \`seed\`. Put effects on the ground
where they belong (campfires at the terrain height: \`game.terrain\`/the
editor places them for you). The object needs no mesh; the editor shows a
sparkle icon. Check what you made with \`view_effect\` (a contact sheet over
time) and \`capture_viewport\`.

Built-ins (\`builtin:<id>\`, ${BUILTIN_EFFECTS.length} of them): engine_reference("effects-library")
lists every one by kind with what it is for, whether it plays once and its sound.

**Effect files** (\`effects/<name>.effect.json\`) are lists of emitters with
shapes, forces, colors over life, light, sound, beams, trails, bends and your
own pictures: \`engine_reference("effects-fields")\`.

**Changing an effect**: \`view_effect({ effect or entity, set: {...} })\` merges
the change into the file and shows the result in one call: \`set\` is a
partial effect (\`{ emitters: [{ name: "flames", rate: 60, forces: { gravity:
-3 } }] }\`; emitters by name, a new name adds one, \`{ name, remove: true }\`
removes one, \`{ name: "smoke", rename: "soot" }\` renames one (its hand-set
fields and the chains that start it follow; other fields in the same entry
are merged into it), \`null\` removes a field). \`source: true\` adds the
effect's JSON as written to the answer (a built-in's too): read it before
rewriting or copying one.

**Making a built-in the project's own.** Built-ins never change. \`view_effect({
effect: "builtin:hit", copyTo: "effects/goblin-hit.effect.json" })\` copies it
there (in the project's effect style, with its sound; the name comes from the
file name; a path that exists is refused), then \`set\` in the same call
changes the copy. To point what plays it at the copy, add \`entity\`: alone it
repoints that object's effect component (only when it plays that built-in),
and with \`use: "Health.hurtEffect"\` (behavior.setting) it sets that
behavior setting of the object instead, one undo step. \`set\` on a built-in
with \`entity\` also gives that object its own copy, but only when its effect
component plays exactly that built-in; anything else is refused with what to
pass. Copy before changing what a behavior uses (Pickup's \`effect\`, Health's
\`hurtEffect\`...): the built-in stays as it is for every other object.

**What the user set by hand.** The user also tunes effects by hand
(Inspector › Particles: rate, lifetime, speed, gravity, size and color over
life...). The editor records those fields in the file's \`hand\` record
(\`"hand": { "flames": ["rate", "forces.gravity"], "@effect": ["loop"] }\`,
per part name, \`@effect\` for the effect's own fields): \`set\` keeps their
values unless you pass \`force: true\`, which is for when they asked for that
change. Prefer \`set\`; if you write the whole file, keep every hand-set value
and the \`hand\` record as they are (a write that drops them is flagged), and
never add marks to it yourself. In the workbench the user also pins settings
(the pin by a setting, or a whole group's): a pin is a \`hand\` mark, so
pinned values stay exactly like hand-set ones.

**Takes (variations to choose from).** When the user wants options ("show me
a few", "make it more magical", unsure what they want), show takes instead of
changing the file: \`view_effect({ effect or entity, variants: [{...}, ...] })\`
with 1-${MAX_VARIANTS} \`set\` patches (3-4 is usual), each a different direction (colors, motion, shape,
timing), in the effect's and the project's style. Nothing is written: you get
one row per take ("Now" first) and the user sees the same takes in the effect
workbench as "Claude's takes", where they keep one by clicking it (one undo
step; what it changed becomes hand-set). Hand-set and pinned values stay in
each take unless \`force: true\`. Keep a take yourself only when they ask
("keep the second one"): call \`view_effect\` with \`set\` = that take's patch.
The workbench also makes takes by itself, without you (Takes, Shuffle).

**Finding effects.** Optional \`tags\` (short words the picker's search finds
it by: \`["hit", "coin", "pickup"]\`) and \`family\` (effects with the same
family are versions of one effect, sizes or colors, shown as one card in the
picker): give the game's own effects tags, and a family to versions you make
of one effect.

**Your own particle pictures**: for the signature moments above (coin pickups, a skull when
an enemy dies, runes of a spell, hand-drawn hit puffs, a level-up burst),
where the game's own pictures make it look like *this* game. Draw it with the pixel tools in the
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

**Impact** (optional \`impact\` on the effect: how a hit feels): \`{ "shake":
0.3, "shakeTime": 0.25, "flash": { "color": "#ffffff", "strength": 0.4 },
"hitStop": 60, "when": "start" }\`. \`shake\` 0-1 (0.1 a footstep thud, 0.3 a
sword hit, 0.7+ a big explosion; seconds \`shakeTime\`), \`flash\` a color over
the whole screen fading at once (0.2-0.5; white for hits, the effect's color
for magic), \`hitStop\` ms game time holds (40-80 for hits, 100-150 for a
heavy finisher; at most 250, repeated freezes are capped so they never
stall; it is a clock of its own, \`game.time.scale\` is never touched, so your
slow motion stays yours), \`when\` \`start\` (once as it plays) or \`bursts\` (every burst: each
hit of a volley). It plays in Play and exported games, not in the editor's
view, and only for effects on screen; shake goes through the follow camera
(\`camera-shake\` event) or the view itself. Players can turn shaking and
flashing down (Settings › Shaking and flashing: full, less, off; Play menu ›
Less shaking and flashing in the editor), so never carry meaning by a flash
alone. The engine's \`camera-shake\` events carry the strength after that
setting, marked \`scaled: true\`: a camera of your own that listens uses
\`strength\` as it is (\`const shake = new ScreenShake()\` from 'engine' is the
built-in cameras' shake: \`shake.add(strength, seconds)\` on the event,
\`shake.step(dt)\` each frame, then move the view by \`shake.x\`, \`shake.y\`
along its right and up). For shakes and flashes your code makes, multiply by
\`shakingAmount(game)\` (from 'engine': 1 full, 0.3 less, 0 off), or emit
\`camera-shake\` without \`scaled\` and the follow camera applies it. Use it for the game's big moments only: the player's hits, getting
hurt, explosions, a boss landing; never on ambient or looping effects. The
user tunes it by hand in the Effect section (More › Impact: Shake, Flash,
Freeze).

**Checking an effect.** \`view_effect\` shows a contact sheet and reports
numbers: peak particles against the project's budget, when a one-shot's last
particle is gone, colors off the palette (the effect's own, else the effect
style's), the smallest particle in art pixels (2D), and the scene's placed
effects together. \`check: true\` lists findings instead, each with a fix and
usually a \`set\` patch to pass back: \`budget\` (too many particles), \`linger\`
(a one-shot's particles outlive its moment), \`invisible-tail\` (alive after
fading out), \`off-palette\`, \`sub-pixel\` (pixel-art particles under one art
pixel), \`style-look\`. Then see it in the game at its moment: \`play_game\`
with the \`input\` that triggers it and \`frames: 6, every: 80\` returns a strip
of pictures over time right after the input.

**My effects** are the person's own effects, kept in the app's data (in no
project) and offered in every project's effect picker. List them:
\`editor_command({ find: "my effects" })\` (rows \`mine:<id>\`). Use one:
\`editor_command({ id: "mine:<id>" })\` copies it into the project
(\`effects/<name>.effect.json\`, its pictures in \`effects/<name>/\`; a name
in use gets \`-2\`) and says its path, then it plays like any project effect
(\`args: { add: true }\` also adds an object playing it). When they want an
effect kept for other games: \`editor_command({ id: "effects.saveMine", args:
{ effect: "effects/coin.effect.json" } })\` (its pictures and sound go too).
If that name is saved already it stops: ask them, then pass \`replace: true\`
or \`keepBoth: true\`. Never write into that folder yourself. An \`.effect\`
file (format \`foliage.effect-package\`) is one effect with its files, for
sharing: JSON { name, effect (naming its files \`files/<name>\`), files: [{
path: "files/coin.png", data: base64 }] }. People export them (workbench,
Assets, the picker) and import them (Assets › Import, or drop one in).

**Weather** is a scene setting next to the mood: \`environment.weather\` {
kind ${code(WEATHER_KINDS)}, amount 0-1, wind 0-1 (0 calm, 1 a gale; moves
effects, terrain grass and trees), windDirection (compass degrees it blows
toward: 0 north -Z, 90 east +X), wet }. For weather of your own (petals, ash,
embers, pages, bubbles) take the kind that moves like it and give \`picture\`
(your image, sheet or pixel document; several frames: each piece shows one;
a plain image's grid: columns, rows), \`tint\`, \`size\` (x) and \`fall\` (x,
negative rises): { kind: "leaves", picture: "art/petals.png", size: 1.4 }. Weather follows the camera, stays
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
playing until stopped), attach: entity, bone: 'hand_r', light, seed, source:
entity (whose picture its picture parts break) }\`
(\`spawn('torch', { attach: hero, bone: 'hand_r' })\` follows the hand until
destroyed). Beams: \`spawn('lightning', { from: wizard, to: enemy })\` (\`from\` an
entity it follows or a point, \`to\` an entity, its id or name, or a point);
\`effect.target = enemy\` (or null) aims beams of a playing effect. \`game.effects.wind
= { strength: 0.8, direction: 90 }\` changes the wind while playing;
\`game.effects.builtins\` lists the built-ins. A behavior setting that
chooses an effect is \`{ type: 'effect', default: 'dust-puff' }\` (the card
shows the effect picker; the value is what \`spawn\` takes, \`''\` for none). The engine's character
controllers play \`footstep-dust\` under each step on dusty ground
(parameter \`footstepDust\`); with its \`dust\` parameter the platformer plays
\`jumpDust\` and \`landDust\` (\`jump-dust\`, \`land-dust\`). Behaviors' effect
defaults: Pickup \`coin-pickup\` (\`heal\` for healing pickups), Health \`hurt\`
and \`defeat-puff\`, attacks \`hitEffect\` \`hit\`. Games made before these
defaults keep the ones they had (\`hit-spark\`, no hurt effect, \`dust-puff\`,
\`magic-sparkle\`, \`footstep-dust\`): the editor wrote those into their
behaviors when they were opened, so a setting you see written is a choice.`

/** One line per built-in: id, what it is (its description's first sentence, kept short), once, its sound. */
const libraryLine = (e: (typeof BUILTIN_EFFECTS)[number]): string => {
  const what = String(e.description ?? '').split(/\.(?:\s|$)/)[0]!.trim()
  const short = what.length > 130 ? `${what.slice(0, 128).replace(/[\s,:;]+\S*$/, '')}…` : what
  const sound = EFFECT_SOUNDS[e.id]
  return `- \`${e.id}\`${e.loop === false ? ' (once)' : ''}: ${short}${sound ? ` [${sound.slice(8)}]` : ''}`
}

export const EFFECTS_FIELDS_GUIDE = `## Effect files, field by field

How to use, style and check effects: \`engine_reference("effects")\`.

**Effect files** (\`effects/<name>.effect.json\`; every built-in is this
format, so start from one: the inspector's "Make my own from this…" copies
it into the project). An effect has \`name\`, \`description\` (one plain
sentence: what it is and where it goes; the picker shows it), \`category\`
(one of ${code(EFFECT_CATEGORIES)}: where the picker lists it), \`tags\`,
\`duration\` (s of one cycle; bursts and delays count from its start),
\`loop\`, \`prewarm\` (starts as if already burning), \`color\` (its main
color, for recoloring), \`extent\` (m across, for framing), \`emitters\`
(1-12), optional \`light\` { color, intensity, range, flicker 0-1, followBursts
(flashes with bursts: explosions), fade, offset }, \`props\` (scenery it
brings in 3D, up to 4 of ${code(EFFECT_PROPS)}; the component's \`props:
false\` hides it), \`sound\` (the sound it carries in scenes with automatic
sound, a built-in or a project sound: loops while it plays, a one-shot when
it starts; a copy of a built-in keeps the built-in's), \`pixel\` { size,
colors, fps, palette, pixelsPerUnit (art pixels per meter; omitted: the
scene's camera, else 16) } for the 2D version, and \`impact\` { shake, flash,
hitStop } for how it hits (topic \`effects\`).

Each emitter: \`name\`; \`shape\` { type ${code(EMITTER_SHAPES)}, radius,
size [x,y,z], angle (cone), surface (only the shell/rim), offset; picture:
chunk, outward, breakTime (below) };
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
(the project's own art instead of \`shape\`: below), \`glsl\` (a shader of your own
instead of \`shape\`: \`vec4 particle(vec2 uv, float life, float random, float age)\` gives color and opacity
at uv 0..1; it is multiplied by the color over life, and forces, trails and light work as always) };
\`subEmitters\` [{ on death|collide|birth, emitter (another emitter's name,
which then only emits this way), count, chance, inherit }]; \`distort\`
(the part bends the picture instead of drawing: below).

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

**Beams** (a part with \`beam\`): instead of particles the part draws beams
from the object to a target: lasers, lightning, loot beams, tethers. Each
beam is one "particle" of the part: \`bursts\`/\`rate\` start beams (usually
one burst of 1, \`max\` small), \`lifetime\` is how long one shows (a beam never
outlives its effect: it fades when the effect stops, so a steady laser is one
beam with a long lifetime), \`size\` is its width, and \`color\`, \`opacity\`,
\`sizeOverLife\`, \`brightness\`, \`flicker\` work over its life; \`shape.offset\`
is where it starts. \`beam\` { \`to\` [x,y,z] (where it ends from the object when
nothing aims it; [0, 4, 0] stands up: loot beams), \`segments\`, \`jag\` (m it
strays sideways: 0 laser, 0.2-0.6 lightning), \`rejag\` (new shape per
second: lightning flicker), \`branches\` { count, length (share), spread
(deg) }, \`widthOverLength\` (curve from object to target), \`colorOverLength\`,
\`glow\` (soft glow x width; a darker rim in pixel art), \`grow\` (s to reach
the target) }. Chains of a beam start at its end (sparks where it hits).
Built-ins: \`lightning\`, \`laser\`, \`loot-beam\`.

**Trails of an object's path** (a part with \`ribbon\`): the part draws where
the object went (dashes, sword swings, comets), not particles. Along it, from
the object to its end, it takes the part's \`color\`, \`opacity\` (write [1, 0]:
it runs along the trail) and width \`size\` x \`sizeOverLife\`. \`ribbon\` {
\`length\` (s of path kept), \`points\`, \`minSpeed\` (m/s; draws only while the
object moves this fast), \`edge\` [x,y,z] (a band from the object to this
point: a blade; attach the effect to the hand \`bone\`) }. It needs motion:
check it with \`view_effect\` \`motion\` (\`swing\` turns a blade back and forth;
view_effect moves trails by itself). Built-ins: \`dash-trail\`,
\`spell-trail\`, \`sword-swing\`. A one-shot slash that needs no motion: \`slash\`.

**Bending the picture** (a part with \`distort\`): its particles draw no
color; each one bends the picture behind it. \`distort\` { \`kind\`
${code(DISTORT_KINDS)}, \`strength\` (m the picture moves at most; in 2D pixel
art it moves whole art pixels, so at 16 px a meter 0.07 is one pixel: haze
0.05-0.08, a hit's shockwave 0.15-0.25, a boss slam 0.4), \`scale\` (m, ripple
size: haze, wobble), \`speed\` (ripples, the swirl's shimmer), \`ring\`
(shockwave ring width, share of its radius), \`soft\` (edge fade 0-1),
\`split\` (0-1, colors split apart where it bends: shockwaves) }. The part's
\`size\` x \`sizeOverLife\` is how big each bend is (a shockwave: one particle
growing from 0.1 to 1), \`opacity\` its strength over life, and speed, gravity
and the rest move it (haze: a few big particles rising with negative
gravity). When to use: heat over fire, lava, forges and deserts (\`haze\`);
the moment of a big hit, a stomp, an explosion or a boss slam
(\`shockwave\`, with the explosion's own parts; one per hit, not on small
ones); portals, rifts, spells pulling things in (\`swirl\`); under water,
dreams, poison or drunk screens (\`wobble\`, one big long-lived particle over
the area). Keep it subtle: a bend is felt more than seen, and it costs a
full-screen pass while one is alive (nothing otherwise). Shockwaves and bends
covering much of the screen follow the player's "Shaking and flashing"
setting (less: 30%, off: none). It hides behind what stands in front of it in
3D. \`view_effect\` and the workbench draw bends over a test pattern so they
show; check it in the game too. Built-ins: \`heat-haze\`, \`shockwave\`,
\`shockwave-large\`, \`portal-swirl\`, \`underwater-wobble\`.

**Breaking an object into its pixels** (a part with \`shape\` { \`type\`:
\`"picture"\` }): one particle per art pixel of the object's sprite as it is
drawn now (its frame, flips), from where each pixel is, in its own colors
(\`color\` over life multiplies them: keep it white, or end on a tint), as big
as the pixel (\`size\` is used only without a picture). \`shape\` { \`chunk\`
(art pixels per piece; omitted: every pixel of pixel art, blobs of painted
art, bigger when the picture has more pixels than the part's \`max\`),
\`outward\` 0-1 (fly out from the picture's middle rather than along
\`direction\`), \`breakTime\` (s: the whole picture breaks off piece by
piece, a crumble; else a burst with a big \`count\`, e.g. 5000, sends every
piece at once) }. Pieces go in the order the sprite dissolves, so the sprite
loses exactly the pixels that fly. Use \`render\` { shape \`square\`, blend
\`normal\` }, \`rotation: 0\`, gravity and \`collide\` so they land; \`max\`
1024-2048. On an object without a sprite (a 3D model) the part comes from a
small ball. Where the picture comes from: an \`effect\` component on the
object (live, as it animates), \`game.effects.spawn(effect, { source: enemy
})\` (the object as it is now; what is left of its picture stays and
dissolves with the pieces, so destroy it right after), the defeat effect of
Health and the break effect of Breakable (they pass the object), and
\`entity.breakApart(effect?, { keep, size, color })\` (default
\`pixel-burst\`: plays it, dissolves the sprite in step and removes the object
when the last piece left). Built-ins: \`pixel-burst\` (a defeat for any
sprite), \`crumble\`, \`pixel-vortex\` (sucked into a point: banished,
teleported, taken by a portal).

**Dissolving a sprite** (the sprite's \`dissolve\` { \`amount\` 0-1, \`edgeColor\`,
\`edgeWidth\` 0-0.5, \`pattern\` ${code(DISSOLVE_PATTERNS)} }): eats the art away
in whole art pixels (soft blobs on painted art) with a glowing edge: 0 as
drawn, 1 gone. Animate it: \`game.tween(enemy.sprite, { dissolve: 1 }, { seconds: 0.8 })\`,
\`entity.sprite.dissolve = { amount: 0.5, edgeColor: "#66ccff", pattern: "top"
}\` (a number sets the amount), or a sequence's \`dissolve\` track. For
teleporting out, a ghost fading, a burning letter, a spawn-in (tween from 1 to
0). The person sets it by hand under the Sprite section's More (Dissolve, with
a preview).

**2D ground**: in 2D, parts with \`collide\` land on what is solid. Side view
(scene gravity): tiles and fixed objects (bounce off walls too). Top-down (no
gravity): a fake height: they fly up and fall back to the line each started
on, and the effect's depth (Z) spreads them over the ground. Effect field
\`ground2d\` { mode \`auto\`|\`solid\`|\`height\`|\`none\` (fall through), depth
(0-2, 0.5) } overrides it.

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
A smaller effect (component or spawn \`size\` under 1) never shrinks a picture below its own pixels
(that would drop pixels of the art); keep a picture part's \`size\` one value and \`sizeOverLife\`
1 to under 1.5 and let its frames animate it.
\`pixelOnly: true\` draws the picture only in 2D pixel art and the part's \`shape\` in smooth 3D
(pixel art scaled up in 3D looks blurry): then \`size\` sets the 3D look and the picture the 2D look.

**The engine's own pixel art** (\`"file": "builtin:<name>"\`, no file needed, drawn in grays
to take the part's colors: use \`tint: true\`): ${BUILTIN_PICTURES.map((p) => `\`builtin:${p.name}\` (${p.frames[0]![0]!.length}x${p.frames[0]!.length}${p.frames.length > 1 ? `, ${p.frames.length} frames` : ''}: ${p.description.split(':')[0]!.replace(/[.\s]+$/, '').toLowerCase()})`).join(', ')}.
The starter built-ins (coin-pickup, hit, defeat-puff...) use them with \`pixelOnly\`. The person
copies one into the project to change it (the Picture row's "Edit a copy").`

export const EFFECTS_LIBRARY_GUIDE = `## Built-in effects

Every built-in (\`builtin:<id>\`, or the bare id in \`spawn\` and behavior
settings), by kind: what it is for, "(once)" when it plays once, and [the
sound it carries] in scenes with automatic sound. Look at one with
\`view_effect\` before using it, and read its JSON with \`source: true\`. For
the game's signature moments, copy the closest one (\`copyTo\`) and make it
the game's own.

${EFFECT_CATEGORIES.filter((c) => BUILTIN_EFFECTS.some((e) => e.category === c))
  .map((c) => `### ${CATEGORY_LABELS[c]} (\`${c}\`)\n${BUILTIN_EFFECTS.filter((e) => e.category === c).map(libraryLine).join('\n')}`)
  .join('\n\n')}`

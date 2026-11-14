/**
 * `engine_reference("sliders")`: what a slider can drive and how to
 * address it, with worked examples. Kept beside the format so they change
 * together.
 */
import { SLIDER_MAPS, SLIDERS_FILE } from './format'

export const SLIDERS_REFERENCE = `## Sliders (${SLIDERS_FILE})

A slider is a control the user drags to tune their game: a label, a range and the things it drives. Moving it changes those real settings (scene files, terrain and material files), live in the editor and in a running game; the file keeps every slider's value. Make them with the \`sliders\` tool (it checks every address and reports what each target drives, or what exists instead) or by writing ${SLIDERS_FILE}; the editor shows them in the Sliders panel at once. The user can rename, re-range, regroup and remove them.

Slider fields: id (lowercase start: "grass", "light-hue"), label (plain words), group? (heading, e.g. "World", "Player"), description? (one sentence, its tooltip), kind: number (default) | switch | color | choice, min/max/step/unit (number), options (choice), default? (Reset goes there), value (omit when making: it starts where its first target is), targets[] (none: a code-only slider).

Target fields: on, field, map (${SLIDER_MAPS.join(' | ')}; default set), to? ([value at min, value at max]: numbers or colors; choice sliders: {"<option>": value}), curve? (linear | smooth | easeIn | easeOut), amount? (hue: saturation gray colors get, 0-1). The engine adds scene (scene targets belong to the scene open when made) and base (the values before the slider: multiply/add/color maps work from it, removing with putBack restores it) and origin. Never write base or origin. A setting a slider drives can still be changed directly (by the user or you): that value becomes the slider's new starting point (no jump when it moves next; set and blend targets become add). Ground cover density is drawn at most 1x / 2x / 4x at Low / Medium / High Quality; the tool says when a slider goes past it.

What "on" can be, and example fields:
- environment: the scene's look. sky.timeOfDay (or timeOfDay; turns the sun), sky.clouds, sky.haze, sky.brightness, fog.amount, fog.ground, fog.color, look.exposure, look.bloom, look.temperature, look.saturation, look.contrast, look.vignette, ambientColor, ambientIntensity, background (all fields: engine_reference("look")).
- object:<id> (one object), tag:<tag> (every object with the tag), behavior:<Name> (every object using it), all:<component> (all:light, all:mesh, all:sprite, all:model, all:camera, all:body, all:collider). Fields: light.intensity, light.color, light.range, mesh.color, mesh.roughness, sprite.color, sprite.opacity, sprite.speed, model.color, model.speed, body.mass, body.gravityScale, collider.friction, collider.bounciness, transform.position.y, transform.scale, enabled, behaviors.<Name>.<param> (with behavior:<Name> just <param>), <custom component>.<key>.
- layer:<id>: a 2D scene's layer (its id in the scene's layers). opacity, tint, parallax.x, parallax.y, drift.x, offset.y, visible, light, fill.amount, fill.color, fill.speed, fill.softness, fill.height (a layer without a fill gets the default one).
- terrain (the scene's terrain) or terrain:<file>: scatter.<type id>.density (how many are drawn: cover 0-4, objects 0-1; live, no replanting), scatter.<id>.tint, scatter.<id>.wind, layers.<id>.tiling, layers.<id>.tint, water.level, water.color, detail.
- material:<file.material.json>: color, roughness, metalness, emissive, emissiveIntensity, opacity, normalScale.

Maps: set (target = value, or the point between to[0] and to[1]); blend (to required: numbers or colors); multiply / add (from the base: "grass ×2" keeps each place's own amount); hue (colors take this hue, 0-360°; white light gets "amount" saturation), hueShift (turn the hue by degrees), saturation, brightness (× the slider). One slider can drive several targets, each with its own map, to and curve ("Mood": time of day, fog and light together).

Game code: game.sliders.get('grass') (number, true/false, "#rrggbb" or the option), game.sliders.on('grass', (value) => ...) (stops with the entity), game.sliders.set('grass', 1.5) (this run only, e.g. a settings menu), game.sliders.list(). A behavior parameter follows a slider with slider: '<id>' in its declaration: { type: 'number', default: 12, slider: 'jump' }. So a slider can change literally anything: make a code-only slider and read it in code.

When the user asks to adjust something themselves ("let me tune the grass", "a slider for how warm the light is"), make a slider instead of asking for a number; to change one ("a bit foggier"), move the existing slider (values) rather than the setting underneath. Ranges: from "none" to clearly too much, with the current look near the middle; steps the user can feel.

Examples:
1. Grass density on a terrain:
{"id": "grass", "label": "Grass density", "group": "World", "min": 0, "max": 3, "step": 0.05, "unit": "×",
 "targets": [{"on": "terrain", "field": "scatter.grass.density", "map": "multiply"}, {"on": "terrain", "field": "scatter.flowers.density", "map": "multiply"}]}
2. Hue of the lighting (every light and the ambient light take the hue):
{"id": "light-hue", "label": "Light hue", "group": "Look", "min": 0, "max": 360, "step": 1, "unit": "°", "value": 35,
 "targets": [{"on": "all:light", "field": "light.color", "map": "hue", "amount": 0.45}, {"on": "environment", "field": "ambientColor", "map": "hue", "amount": 0.3}]}
3. Code only (enemies read it):
{"id": "difficulty", "label": "Difficulty", "kind": "choice", "options": ["Easy", "Normal", "Hard"], "value": "Normal", "targets": []}
then in code: const speed = { Easy: 2, Normal: 3, Hard: 5 }[game.sliders.get<string>('difficulty')]; or follow it with game.sliders.on.
A 2D platformer's jump height for every player: {"id": "jump", "label": "Jump height", "min": 1, "max": 12, "targets": [{"on": "tag:player", "field": "behaviors.PlatformerCharacter.jumpHeight"}]}.`

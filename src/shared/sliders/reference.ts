/**
 * `engine_reference("sliders")`: the Tuning panel's controls, what a slider
 * can drive and how to address it, with worked examples. Kept beside the
 * format so they change together.
 */
import { SLIDER_MAPS, SLIDERS_FILE } from './format'

export const SLIDERS_REFERENCE = `## Tuning panel: sliders, switches, choices, colors, buttons (${SLIDERS_FILE})

The Tuning panel holds the user's own controls for tuning their game live: number sliders, switches, choices, colors and buttons. Moving one changes the real settings it drives (scene files, terrain, material and filter files), at once in the editor and in a running or paused game; the file keeps every value. Make them with the \`sliders\` tool (it checks every address and reports what each target drives, or what exists instead) or by writing ${SLIDERS_FILE}; the panel shows them at once. The user can rename, re-range, regroup, star and remove them. (Not the Controls screen: that is input actions and keys.)

Two views, worked out from the targets: Game (targets in every scene "*", screen filters, materials, code-only controls, buttons) and Here (what the user has selected, and controls pinned to this scene: one object, its look). Game-wide things (run speed, glow) go in Game by themselves; the user moves a control with its menu (Use across the game / Only here).

Kinds, and when: number (a slider, for amounts: speed, height, strength; the user can also type a value), switch (on/off), choice (one of a few named options), color, text (words: a title, a message; drives text settings), button (runs game code). Pick the kind that fits the setting; vectors use one slider per axis or a size multiplier.

Control fields: id (lowercase start: "grass", "run-speed"), label (plain words), group? (section heading: "Player", "World", "Look", "Game"; pick one), description? (one sentence, its tooltip), kind: number (default) | switch | color | choice | text | button, min/max/step/unit (number), options (choice), default? (Reset goes there), value (omit when making: it starts where its first target is), toggle? (number only: {on: true, offValue?}: a switch on the row, "Glow on/off + strength"; off gives the targets offValue, default min; values {id: false/true} flips it), inPlay? (true: shown while playing; when any control has it, only those show in Play), targets[] (none: a code-only control).

Target fields: on, field, map (${SLIDER_MAPS.join(' | ')}; default set), to? ([value at min, value at max]: numbers or colors; choice: {"<option>": value}), curve? (linear | smooth | easeIn | easeOut), amount? (hue: saturation gray colors get, 0-1), scene? (made by you: game-wide targets (tag:, behavior:, all:, copies:, environment) apply in every scene, "*", so level 2 follows too; object:<id> stays in its scene; give a scene path to pin one). The engine adds base and origin (values before the slider); never write them. A setting a slider drives can still be changed directly: that becomes the slider's new starting point.

What "on" can be, and example fields:
- environment: the scene's look. sky.timeOfDay (or timeOfDay), sky.clouds, fog.amount, fog.color, look.exposure, look.bloom (0-1), look.vignette (0-1), look.saturation, look.contrast, look.temperature, ambientColor, ambientIntensity, background; 2D screen effects: screen.scanlines, screen.grain, screen.aberration, screen.curvature (0-1), screen.colors (0 off, 2-32); also weather.amount, weather.wind, indoor.bounce, light2d.bands, sound.musicVolume (a part the scene lacks starts from its defaults; sound starts silent). All look fields: engine_reference("look").
- object:<id>, tag:<tag> (every object with it), behavior:<Name> (every object using it), all:<component> (all:light, all:sprite...), copies:<file.object.json> (every copy of a reusable object). Fields: light.intensity, light.color, mesh.color, sprite.opacity, model.speed, body.gravityScale, camera.fov, camera.orthoSize (2D zoom), effect.amount, effect.speed, sound.volume, transform.scale, enabled, behaviors.<Name>.<param> (with behavior:<Name> just <param>), <custom component>.<key>.
- layer:<id> (2D layers): opacity, tint, parallax.x, drift.x, fill.amount, fill.color, blur, haze.amount, haze.color...
- terrain or terrain:<file>: scatter.<type id>.density, layers.<id>.tiling, water.level...; material:<file.material.json>: color, roughness, emissiveIntensity...
- filter:<id>: a screen filter (filters/<id>.filter.json): enabled, <uniform> (engine_reference("filters")).

Maps: set (target = value or the point between to[0] and to[1]); blend (to required); multiply / add (from the base: "grass ×2" keeps each place's own amount); hue (0-360°), hueShift, saturation, brightness. One control can drive several targets.

Game code: game.sliders.get('grass') (number, true/false, "#rrggbb" or the option; a switched-off slider gives its off value), game.sliders.on('grass', (value) => ...), game.sliders.set('grass', 1.5) (this run; the panel shows "set by the game"), game.sliders.onPress('respawn', () => ...) (buttons), game.sliders.list(). A behavior parameter follows a control with slider: '<id>' in its declaration ({ type: 'number', default: 12, slider: 'jump' }): the way to make one value game-wide in code.

When to make one: the user wants to adjust something themselves ("let me tune the run speed", "a slider for how warm the light is", "a button to respawn"): make a control instead of asking for a number. To change one ("a bit foggier"), move it (values) rather than the setting underneath. Ranges: from "none" to clearly too much, the current look near the middle, steps the user can feel.

Check it works (every time): after making a control, move it to its min and max with values and confirm a change, then move it back. Looks: a picture at each end (capture_viewport; screen filters show only in play_game capture). Movement and timing (speeds, jumps, cooldowns): play_game with the same input at each end and compare distances or times (run speed 2 vs 14: about 2 m vs 13 m in 1 s). A target that "matches nothing", or no change, means a wrong address: fix it.

Things that fight a slider: a transform on an object with a dynamic body or a movement behavior (physics and the behavior move it back: drive the behavior's speed/height instead); game code that writes a value every frame or reads a parameter once at start (read params live, or follow the slider with game.sliders.on). In Play the game notices when a value is changed right back and the tool says "IN PLAY: Something keeps changing this".

Examples:
1. Player run speed, every scene (platformer: PlatformerCharacter; a behavior of the game: its own speed parameter; top-down: TopDownCharacter walkSpeed, where 0 means Automatic, so give a real value):
{"id": "run-speed", "label": "Run speed", "group": "Player", "min": 2, "max": 14, "step": 0.1, "unit": "m/s", "targets": [{"on": "behavior:PlatformerCharacter", "field": "runSpeed"}]}
2. Glow on/off + strength (look.bloom, which the editor calls Glow: label it "Glow"; 2D scenes too):
{"id": "glow", "label": "Glow", "group": "Look", "min": 0, "max": 1, "step": 0.01, "value": 0.4, "toggle": {"on": true, "offValue": 0}, "targets": [{"on": "environment", "field": "look.bloom"}]}
3. A screen filter's strength (after making filters/crt.filter.json with a uniform "amount"):
{"id": "crt", "label": "CRT", "group": "Look", "min": 0, "max": 1, "step": 0.01, "toggle": {"on": true}, "targets": [{"on": "filter:crt", "field": "amount"}]}
4. Code only: {"id": "difficulty", "label": "Difficulty", "group": "Game", "kind": "choice", "options": ["Easy", "Normal", "Hard"], "value": "Normal", "targets": []}; in code const speed = { Easy: 2, Normal: 3, Hard: 5 }[game.sliders.get<string>('difficulty')].
5. A button: {"id": "respawn", "label": "Respawn player", "group": "Game", "kind": "button"}; in game.ts: game.sliders.onPress('respawn', () => { const p = game.findByTag('player')[0]; p?.position.set(0, 2, 0) }). Another: "Spawn 10 enemies" looping game.spawn.
6. Hue of the lighting: {"id": "light-hue", "label": "Light hue", "group": "Look", "min": 0, "max": 360, "step": 1, "unit": "°", "value": 35, "targets": [{"on": "all:light", "field": "light.color", "map": "hue", "amount": 0.45}]}`

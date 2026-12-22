/** `engine_reference("sequences")`: Sequence objects, their tracks and keys, playing them, editing them alongside the user. */
import { EASE_FAMILIES } from '../tween/ease'

export const SEQUENCES_REFERENCE = `## Sequences

A Sequence is an object with a \`sequence\` component: a short timeline of
keys for a scene moment (a door swinging open with a creak, a bridge
lowering, the camera sweeping to the boss, a light flickering on, a short
cutscene). The user sees it in the Sequence tab under the view, scrubs it,
drags keys to retime it and keys new poses by moving things in the view. It
is usually the quick route for timed moments the user may want to tune;
\`game.tween\` (engine_reference "tweens") stays the tool for motion that
reacts to play, and your own code for anything else.

\`\`\`json
{ "id": "gate-opens", "name": "Gate opens", "components": {
  "sequence": { "length": 2.5, "tracks": [
    { "target": "gate", "property": "rotation", "keys": [{ "time": 1.2, "value": [0, 95, 0], "ease": "backOut" }] },
    { "target": "gate", "property": "sound", "keys": [{ "time": 0.1, "sound": "builtin:door" }] },
    { "property": "camera", "keys": [{ "time": 0, "camera": "gate-cam", "lookAt": "gate" }, { "time": 2.5, "camera": "game" }] }
  ] },
  "behaviors": { "Sequence": { "holdPlayer": true, "skip": "pause" } } } }
\`\`\`

Tracks: one per object and property (\`target\` is the object's id;
"self" is the Sequence object), keys sorted by \`time\` (seconds).
- Values (change between keys): \`position\` [x, y, z] (local, meters; 2D
  may give [x, y]: depth stays), \`rotation\` [x, y, z] degrees (720 spins
  twice; 2D turns z), \`scale\` (a number or [x, y, z]), \`visible\` (true or
  false, holds until the next key), \`opacity\` 0..1 and \`color\` "#hex" (a
  sprite, model or shape), \`dissolve\` 0..1 (a sprite eaten away in whole
  art pixels with its glowing edge: 1 gone), \`light.intensity\`,
  \`light.color\`, and \`fade\`
  (no target: the screen covered 0..1, track \`color\` default black, track
  \`style\` "dissolve" | "iris" | "wipe" | "pixelate" | "shutter" (or a gray
  picture's path, or a transition your code draws) covers as that scene
  transition does, the value how far).
  \`ease\` on a key is how the value ARRIVES at it from the key before
  (default "smooth"; ${EASE_FAMILIES.slice(0, 4).join(', ')}... with In/Out/InOut,
  \`backOut\` pops, \`bounceOut\` lands). Before the first key the value comes
  from where the object is when the sequence starts, so one key is enough
  to "open the door" from wherever it is.
- \`camera\` (no target; each key is a shot from then on): \`camera\` cuts to a
  camera object ("game" hands the view back), \`follow\` travels a Path
  object over \`seconds\` (default: until the next key) with \`ease\`, \`lookAt\`
  keeps it turned to an object (null stops; 2D keeps it centred). A follow
  or lookAt without a camera object moves the game's camera and puts it
  back. At the end the view always goes back to the game's camera.
- \`sound\` (target optional: where it is heard from): \`sound\`, \`volume\`.
- \`animation\` (target: a model or sprite): \`clip\`, \`loop\`.
- \`action\` (no target): \`do\` a link action (\`"open"\` on \`target\`, game
  actions like \`message\`, \`give\`, \`scene\`, \`disable\`; \`value\`), or \`event\`:
  a name your code hears (\`game.events.on('gate-open', fn)\`).
- \`wait\` (no target): holds the playhead at its time until \`press\` (an
  input action, e.g. "interact") or the game \`event\` happens (a Talk ending).
- \`length\` (default: up to the last key), \`loop\`.

Playing it: the Sequence behavior on the same object: \`playOnStart\`,
\`holdPlayer\` (cutscenes), \`skip\` (an action that jumps to the end; its
actions still happen), \`once\`; links play it (\`{ "when": "on", "do":
"play", "target": "gate-opens" }\`; also restart, stop, skip) and hear its
\`started\`, \`finished\`, \`skipped\`. Code: \`game.sequence('gate-opens')\` ->
\`play({ holdPlayer, skip, from })\` (await: true at the end), \`pause()\`,
\`stop('here' | 'start' | 'end')\`, \`seek(s)\`, \`time\`, \`loop\`, \`speed\`, \`skip()\`.
Objects with physics bodies are moved in the physics steps (riders are
carried; dynamic ones are held on the path). A track whose object is
missing is skipped (said once in the console) and the timeline shows it.

More examples:

\`\`\`json
"sequence": { "length": 4, "tracks": [
  { "property": "fade", "keys": [{ "time": 0, "value": 1 }, { "time": 0.6, "value": 0 }, { "time": 3.4, "value": 0 }, { "time": 4, "value": 1 }] },
  { "property": "camera", "keys": [{ "time": 0, "follow": "fly-route", "seconds": 4, "ease": "sineInOut", "lookAt": "castle" }] },
  { "property": "action", "keys": [{ "time": 4, "do": "scene", "value": "scenes/castle.scene.json" }] }
] }

"sequence": { "loop": true, "length": 1.6, "tracks": [
  { "target": "lamp", "property": "light.intensity", "keys": [
    { "time": 0, "value": 2 }, { "time": 0.08, "value": 0.3, "ease": "linear" }, { "time": 0.16, "value": 2, "ease": "linear" },
    { "time": 0.9, "value": 1.6 }, { "time": 0.95, "value": 0.2, "ease": "linear" }, { "time": 1.1, "value": 2 } ] }
] }
\`\`\`

Editing alongside the user: create it with create_entity (\`preset:
"empty"\`, the component and the behavior) or Add › More › Sequence. With
update_entity, \`sequence\` merges per track: send only the tracks you
change (found by \`target\` + \`property\`; their \`keys\` replace that
track's keys), \`{ target, property, remove: true }\` drops one. Keys the user
set by hand carry \`"hand": true\`: send them back as they are (their time,
value and ease); a change to them is refused with the keys named, unless
the track has \`"force": true\` because the user asked for that change.
Check it: select it and capture_view, or play_game.`

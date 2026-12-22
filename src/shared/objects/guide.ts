/** The agent's reference for reusable objects and placing: engine_reference("objects"). */

export const OBJECTS_GUIDE = `## Reusable objects and placing

A reusable object is an object with its children, behaviors and settings
saved as \`assets/objects/<name>.object.json\` and placed many times. Placed
copies stay linked: change the original file and every copy follows, except
for the settings a copy changed itself. The user does the same with "Save as
reusable" (object menu), Assets (drag to place, double-click to edit the
original) and the place brush.

### The file

\`\`\`json
{
  "format": "foliage.object",
  "version": 1,
  "id": "obj_crate01",
  "name": "Crate",
  "description": "A wooden crate, 1 m on each side.",
  "entities": [
    { "id": "crate", "name": "Crate", "parent": null, "components": { "collider": { "shape": "box", "size": [1, 1, 1], "offset": [0, 0.5, 0] } } },
    { "id": "body", "name": "Body", "parent": "crate", "transform": { "position": [0, 0.5, 0] }, "components": { "mesh": { "shape": "box", "material": "builtin:planks" } } }
  ]
}
\`\`\`

- The same entity format as scenes. Exactly one root (\`parent: null\`); its
  position is ignored (copies stand where they are put), its rotation and
  scale are what new copies start with. Put the floor at y = 0 (children
  above the root) so copies stand on surfaces.
- Ids inside the file are short words without "/" or ":" ("body", "lid"):
  they name the parts in a copy's changes.
- Give every file an \`id\` ("obj_" + letters): scenes find the file again
  after it is renamed or moved. A copied file needs a new id.
- An entity inside an object file can itself be a copy (nesting): a stack of
  crates is an object whose entities have \`copyOf\` crate.

### Copies in scene files

\`\`\`json
{ "id": "e_k3", "name": "Crate", "parent": null, "transform": { "position": [4, 0, -2], "rotation": [0, 30, 0], "scale": [1, 1, 1] },
  "components": { "copyOf": { "file": "assets/objects/crate.object.json", "id": "obj_crate01",
    "changes": { "body:mesh.material": "builtin:metal", "behaviors.Spin.speed": 3 }, "removed": ["lid"] } } }
\`\`\`

- A copy is ONE entity in the file; its id, name, parent, enabled and
  transform are its own. Write only that entity to place a copy.
- \`changes\`: what this copy does differently. Keys: "<setting>" for the
  copy's root, "<part>:<setting>" for a part (nested: "top/lid:mesh.color").
  Settings: name, enabled, transform.position|rotation|scale (parts),
  <component> (whole; null removes it), <component>.<field>,
  behaviors.<Name> (whole; null removes it), behaviors.<Name>.<param>.
  \`removed\`: part paths this copy does not have.
- In the live editor (describe_scene, update_entity) copies
  are expanded: the root plus one entity per part with the id
  "<copy id>/<part>" (e_k3/body). Edit them like any entity; what differs
  from the original is stored as changes when the scene saves. Ordinary
  children can be added under a copy or its parts.
- Unlink (make ordinary objects): place_objects arrange do "unlink", or
  update_entity with components {"copyOf": null} on the copy's root.
- Change the original: edit the .object.json; open scenes follow at once.

### A variant: duplicate as unique

"An enemy like this one, but icy and faster" starts from the one there is:

1. \`editor_command({ id: "edit.duplicateUnique", args: { id: "e_bat", name: "Ice bat" } })\`
   answers \`Made: object e_x1 "Ice bat"; files art/ice-bat.pixel.json, ...\`.
   The new object shares nothing with the old one: a copy of a reusable object
   has a new original (its own changes already in it), and every picture,
   character, model, material, effect, sound recipe and map it is made of is
   copied. Built-in art, code, recordings, palettes, animation packs, tile sets
   and the objects its behaviors spawn stay shared.
2. Change the copies: recolor its art (pixel tools, the bake recipe's
   \`colors\`), its settings (\`update_entity\` for this one; its .object.json for
   every Ice bat placed later), then move it (it stands where the old one does).

A file without an object in the scene (or a scene: "a second level like this
one"): \`editor_command({ id: "assets.duplicate", args: { path:
"assets/objects/bat.object.json", name: "Ice bat" } })\` makes the same kind of
independent copy next to it; the first file listed is the copy of \`path\`. Never
copy these files by hand: they name each other and an object needs a new id.
\`edit.duplicate\` (no args) makes one more of the same: use it, or
place_objects, when they should stay alike.

### Placing (place_objects)

Everything stands on the surface below it (terrain, Shapes, models), not at
y = 0 and not half buried. Sources: a .object.json, a .glb/.gltf model, or a
Shape (box, sphere, cylinder, cone, capsule, torus). Several sources mix at
random. For blockouts there is a starter kit: "Starter kit/<piece>.object.json"
(copied into assets/objects/kit/ on first use; pieces: crate, barrel, wall,
floor, door-frame, stairs, platform, ramp, fence, torch-post, sign; walls,
floors and fences are 2 m wide).

- Exact spots: {"source": "assets/objects/crate.object.json", "points": [[2, 5], [4, 5]]}
- Scatter: {"source": ["assets/objects/reed-a.object.json", "assets/objects/reed-b.object.json"], "scatter": {"center": [0, 0], "radius": 12, "count": 20}, "size": [0.9, 1.2]}
  (random turn by default; spacing from their size unless given)
- Arrange existing ones: {"arrange": {"ids": [...], "do": "ground"}}; "align"
  with axis x|y|z and edge min|center|max (lines up at the first one);
  "distribute" (equal gaps, axis x or z); "save" one entity as a reusable
  object (it becomes a copy of the new file; optional file path).
- A model that holds many things (a level in one .glb) taken apart:
  {"arrange": {"ids": ["relay"], "do": "split"}}. The object stays as a group
  and every named part of the model becomes an object inside it, showing that
  part of the same file (\`model.part\`), in place, with its collision and
  materials; one undo step. A model joined into one mesh is written again as
  \`<name>-pieces.glb\` with whatever stands apart as parts ("Ground",
  "Piece 4", "Piece 4 (2)" for ones that look the same): rename what matters.
  Best is a file that already has names: in a Blender script leave each thing
  its own named object (parts of one thing joined) instead of joining the level.

### Spawning from game code

\`game.spawn('assets/objects/crate', { position: [0, 3, 0], rotation: [0, 90, 0], scale: 1.5, parent })\`
returns the new entity with its behaviors running (\`setup\` and \`start\` ran);
\`entity.destroy()\` removes it. The ".object.json" may be left out. Every
reusable object of the project is read when the game starts, so spawning is
immediate and costs only creating the entities (hundreds are fine; destroy
what leaves the screen).

Enemies, pickups or crates that keep coming need no code: the engine's
\`Spawner\` behavior (on an empty object where they appear):
\`"behaviors": { "Spawner": { "thing": "assets/objects/slime.object.json", "count": 0, "every": 3, "radius": 6, "ground": true, "alive": 5 } }\`
(count 0: never stops; alive: at most that many at once; also delay, turn,
sound, and \`mix\`: a list of more object paths, each spawn picks one at random).
Do not name a project behavior "Spawner" (it would replace the engine's).
Your own behaviors take a reusable object as a parameter of type "object"
(the user picks it on the behavior's card):

\`\`\`ts
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'WaveMaker',
  params: { enemy: { type: 'object', default: '', label: 'Enemy' }, size: { type: 'number', default: 5, min: 1 } },
  setup({ entity, params, game }) {
    game.every(20, () => {
      const p = entity.object3D.position
      for (let i = 0; i < params.size; i++) game.spawn(params.enemy, { position: [p.x + i * 2, p.y, p.z] })
    })
  },
})
\`\`\`

A thing designed in code (a robot from three.js parts) works the same way:
give it an object file whose root has a collider and a behavior that builds
the look in \`setup\` under \`entity.object3D\`, and spawn that file instead of
adding groups to \`game.scene\`. It can then be clicked, tuned on its card,
placed by hand and named in a \`Spawner\`. (Looks made in code show while the
game runs; Shapes or a model in the file show in the editor too.)

A pickup as a reusable object: a root with a trigger collider and a
\`Pickup\` behavior (on overlap with the player: add to a counter, play an
effect, \`entity.destroy()\`), a spinning Shape child. Place it around with
place_objects scatter, or spawn it from an enemy's \`destroy\` hook.

A village from kit pieces: place floor tiles on a 2 m grid with points
([[0,0],[2,0],[0,2],...]), walls on their edges (rotation via a second
place_objects call per direction, or update_entity), a door frame in one
wall, torch posts at the corners; then scatter barrels and crates around.
Wall pieces are 2.5 m tall and solid: the default 3D jump can't clear them;
fences (1 m) are hopped over, so the edge of a play area needs walls.
Save a finished house as a reusable object ("save") and place more houses.`

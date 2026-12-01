/** `engine_reference("joints")`: the `joint` component, `entity.joint` and `physics.connect`. */
export const JOINTS_REFERENCE = `## Joints

A \`joint\` component holds an object with a body to another object (\`to\`,
its id) or to a fixed point in the world (no \`to\`). The user tunes it in the
inspector (Joint section) and drags its points in the view, so it is usually
the quick route for doors, chains, bridges, lamps, pendulums, see-saws,
drawbridges and trap doors; raw Rapier (\`game.physics.world\`) is still there
when a game needs something else.

\`\`\`json
{ "id": "door", "transform": { "position": [0.6, 1, 0], "scale": [1, 2, 0.1] },
  "components": { "mesh": { "shape": "box" }, "body": { "kind": "dynamic", "mass": 10 }, "collider": {},
    "joint": { "kind": "hinge", "to": "door-frame", "anchor": [-0.5, 0, 0], "limits": [0, 110], "spring": 20 } } }
\`\`\`

Kinds: \`hinge\` (turns around \`axis\`), \`slider\` (slides along \`axis\`),
\`rope\` (never further apart than \`length\`, slack closer), \`spring\`
(pulled back to \`length\`), \`ball\` (turns any way around one point),
\`fixed\` (a weld: holds them as they are, until \`joint.break()\`).

Fields (all optional except \`kind\`):
- \`anchor\` [x, y, z]: where the joint is on this object, in its own space
  (scales and turns with it): a door's edge is [-0.5, 0, 0] on a box.
- \`to\`: the other object's id; omitted: the world. Inside a reusable
  object, \`to\` names another part by its id in the object file; copies,
  Duplicate and Paste connect each copy to its own parts.
- \`targetAnchor\`: where it holds on the other object (its own space), or a
  world point without \`to\`. Omitted: where \`anchor\` is when the game starts
  ("connect them where they are"); ropes and springs to an object tie to its
  origin. A rope or spring to the world needs \`targetAnchor\` (the hook).
- \`axis\` (this object's space): hinge default up [0, 1, 0], slider [1, 0, 0].
- \`limits\` [min, max]: hinge degrees (within -180..180), slider meters,
  measured from where it starts (0 = as placed).
- \`motorSpeed\` (hinge °/s, slider m/s) and \`motorStrength\` (the torque in
  N·m or force in N it may use; 0 = no motor). Lifting a 50 kg, 4 m
  drawbridge by its end needs about 1000.
- \`spring\` (hinge, slider: pull back to \`rest\`; spring kind: stiffness),
  \`damping\` (calms the bounce), \`rest\` (hinge degrees, slider meters).
- \`length\` (rope, spring; default the distance at the start).
- \`collide\` (false): the two connected objects collide with each other.

Both sides need bodies to move: a dynamic body on what swings; what it
holds to may be static, kinematic, or have only a collider. An object
without a body is not connected (the console and inspector say so). 2D
scenes: everything stays on the z = 0 plane; hinges turn around Z (the axis
is ignored), sliders and ropes stay in the plane.

Ready-made: Add › More › Rope bridge (end blocks, planks hinged plank to
plank, the right block holding the last) and Add › More › Chain (links on
ball joints hanging from the world). Make them yourself the same way: each
piece one joint (\`to\` the piece before), a static end holding the last.

Examples:
- Pendulum / wrecking ball: a dynamic ball with
  \`{ "kind": "rope", "targetAnchor": [0, 8, 0], "length": 5 }\` (heavy \`mass\`).
- Hanging lamp: \`{ "kind": "ball", "to": "ceiling-beam", "anchor": [0, 0.6, 0] }\`.
- See-saw: a plank with \`{ "kind": "hinge", "to": "pivot", "axis": [0, 0, 1], "limits": [-20, 20] }\`.
- Drawbridge: \`{ "kind": "hinge", "anchor": [-0.5, 0, 0], "axis": [0, 0, 1], "limits": [0, 85], "motorSpeed": -20, "motorStrength": 2000 }\`;
  game code flips \`motorSpeed\` to raise or lower it.
- Sliding door: \`{ "kind": "slider", "axis": [1, 0, 0], "limits": [0, 1.2], "motorSpeed": 0, "motorStrength": 200 }\`.

Game code: \`entity.joint\` (null without one): \`kind\`, \`target\`,
\`connected\`, \`angle\` (hinge degrees), \`position\` (slider meters),
\`distance\` (between the anchors), \`motorSpeed\`, \`motorStrength\`, \`limits\`
(settable), \`set({ length: 2 })\` (any field; remade where both sides are
now), \`break()\`. \`game.physics.connect(entity, { kind, to, ... })\` adds or
replaces one (\`to\`: an entity or id). Destroying either side lets go.`

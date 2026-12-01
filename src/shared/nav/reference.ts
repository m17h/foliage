/** `engine_reference("navigation")`: the 3D navmesh, crowd steering and `game.nav`. */
export const NAVIGATION_REFERENCE = `## Navigation (3D)

In 3D scenes the engine bakes a navmesh (Recast) by itself the first time a
walker needs one: from every static, solid collider (walls, buildings,
Shapes, mesh colliders, terrain ground and its tree trunks and rocks).
Triggers, moving bodies and characters are not part of it; ground under
terrain water is left out. It is sized for the biggest walker in the scene
(its collider's width and height), steps up to 0.35 m and slopes up to
about 48 degrees, like the movers. Tiles near walkers are baked first (tens
of ms for an arena, a few hundred for a big village or terrain), the rest a
little each frame; until then the older grid search steers.

It stays current by itself: a static collider that appears, goes, moves or
turns into a trigger (a Door opening, a Breakable destroyed) rebuilds only
the tiles it touched.

Built in, usually the quick route:
- Enemy and Companion walk it as a crowd (DetourCrowd): they follow the
  shortest way round walls, steer around each other and the player, never
  overlap, and still move with their physics character (walls, steps,
  falling, knockback). Enemy's "Keeps apart" also sets how far apart they
  pass. Their patrols, routes and Paths choose where to go; the navmesh
  is how they get there.
- \`NavAgent\` (from 'engine') does the same for a walker of your own:
  \`const nav = new NavAgent(game, entity, { plane: '3d', radius, height })\`,
  then each fixed step \`nav.toward(goal, speed, dt, out)\` gives the velocity
  for a \`Mover\` (\`mover.move(out, dt)\`); \`nav.away(from, speed, out)\` flees
  to walkable ground.

\`game.nav\` for game code (world points, Vector3):
- \`status\`: 'off' (2D), 'loading', 'baking', 'ready', 'failed'; \`await game.nav.ready()\`.
- \`path(from, to)\`: corner points of the walkable way (the last is \`to\`, or the
  nearest point that can be reached); null when there is none.
- \`reachable(from, to)\`: can a walker get all the way there?
- \`closest(point, reach = 2)\`: nearest walkable point, or null (spawn points,
  "is this spot inside a wall?").
- \`randomPoint(around, radius)\`: a walkable point to wander to or spawn at.
- \`rebuild()\`: bake again (only for walls game code changes without physics
  noticing; moved and removed colliders are picked up by themselves).
Before it is ready (and in 2D) these answer from the grid search; 2D tile maps
keep \`game.tilemap.findPath\`.

Checking it: \`play_game\` \`capture: "navmesh"\` draws it over the game:
bright green where walkable ground ends, faint green between its pieces,
orange where each walker is headed. The user has Play menu › Show walkable
area. When an enemy can't reach a place, look there: a gap narrower than the
walker (two of its widths) is closed, a step over 0.35 m or a steeper slope
cuts the ground in two, a floating platform with no ramp or stairs is an
island. Jumps and drops between levels are not walked (no jump links yet):
give such places a ramp or stairs.
`

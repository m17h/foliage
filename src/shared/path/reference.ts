/** `engine_reference("paths")`: Path objects, their followers and `entity.path`. */
export const PATHS_REFERENCE = `## Paths

A Path is an object with a \`path\` component: a route of points the user
drags in the view (2D and 3D), so a patrol, a platform's ride or a rail is
something they can reshape by hand instead of numbers in code. Usually the
quick route for anything that travels a fixed way; write your own movement
when a game needs something else.

\`\`\`json
{ "id": "lift-route", "name": "Lift route", "transform": { "position": [10, 2, 0] },
  "components": { "path": { "points": [[0, 0, 0], [4, 3, 0], [8, 0, 0]], "curve": "smooth" } } }
\`\`\`

- \`points\`: in the object's own space (moving, turning or scaling the
  object moves the route). 2D: the XY plane ([x, y] is fine, z = 0). 3D: put
  ground routes about 0.05 m above the ground, at feet height.
- \`closed\` (false): a loop. \`curve\` (\`straight\`): \`smooth\` passes through
  every point (centripetal Catmull-Rom, no overshoot).
- Create it with create_entity (\`preset: "empty"\`, \`components: { path: ... }\`);
  update_entity replaces \`points\` whole. Add › More › Path makes one by hand.

Followers (entity parameters take the Path object's id):
- MovingPlatform \`path\`: rides along it, starting at the nearest point;
  \`travel\` (\`auto\`: round a loop, back and forth along an open path;
  \`pingpong\`; \`loop\`), \`stopAtPoints\`, \`wait\`, \`speed\`. Riders are carried.
  Without \`path\` it moves by \`move\` as always.
- Patroller \`route\` (2D): walks along it, turning at the ends of an open
  path, at walls and ledges; still chases when set to.
- Enemy \`route\` (does: patrol) and Wanderer \`route\`: walk its points (about
  every 1.5 m on smooth paths), there and back along an open path.
- Edits to the points while playing reach the followers at once.

Game code (\`entity.path\`, world space, distances in meters along it; open
paths clamp to 0..length, loops wrap):
\`length\`, \`closed\`, \`smooth\`, \`points\`, \`pointDistances\`,
\`pointAt(d, out?)\`, \`directionAt(d, out?)\`, \`pointAtFraction(f, out?)\`,
\`closest(pos)\` -> \`{ point, distance, offset }\`, \`waypoints(spacing?, pingPong?)\`.
\`PathTravel\` (from 'engine') moves along one with easing and stops, as
MovingPlatform does (a cart, a train, a camera on rails):

\`\`\`ts
const travel = new PathTravel({ travel: 'loop' })
travel.start(route.path!, entity.getWorldPosition(new THREE.Vector3()))
// fixedUpdate(dt):
travel.step(route.path!, dt, params.speed)
entity.position.copy(travel.position(route.path!)) // a root object; else convert to its parent's space
entity.lookAt(entity.position.clone().add(travel.heading(route.path!)))
\`\`\`

Check: select the Path (its points show in the view) or capture_view; the
line is drawn faintly in pictures too.`

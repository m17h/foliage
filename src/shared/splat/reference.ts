/**
 * `engine_reference("splats")`: Gaussian splats for the AI. Kept here, next
 * to the code, so the tools' descriptions stay small.
 */
import { SPLAT_UP_AXES } from './component'

export const SPLATS_REFERENCE = `## Splats (Gaussian splats)

A splat is a captured or generated place or object made of millions of soft
coloured blobs: it looks photographic, has its light baked in, no animation,
and no surfaces of its own (collision comes from a collider file or
splat_world). Use one for a photographic or generated place to walk in, a
vista or far background, or a scanned prop. Use Shapes, models and terrain
for things that move, change or must be edited piece by piece.

### Files and the \`splat\` component
- Splat files live in \`assets/splats/\`: .spz (preferred, small), .ply, .splat, .ksplat, .sog.
- \`<name>.collider.glb\` next to a splat is its ready-made collision (made
  splats and World Labs worlds have one), in the splat file's own frame.
- An object shows a splat with the \`splat\` component:
  \`{"splat": {"file": "assets/splats/hall.spz"}}\` plus, all optional:
  \`fix\` {up: ${SPLAT_UP_AXES.map((a) => `"${a}"`).join('|')}, turn (degrees), mirror, scale (to metres), offset [x,y,z]} (how the file sits:
  trainer and World Labs files are usually up "-y"),
  \`followMood\` (default true; false for splats made from the scene itself,
  whose light is already the scene's), \`tint\`, \`brightness\`, \`saturation\`,
  \`opacity\`, \`detail\` (share of the Quality budget), \`collision\`,
  \`lightObjects\`, \`surface\`.
- Place, move or change one with create_entity / update_entity like any object.

### make_splat
- \`{from: "content"}\` turns the whole open scene into one splat (terrain,
  Shapes, models, characters, kit pieces; the sky and effects stay out), with a
  collider of its solid parts, placed where the content stood with the
  originals turned off (one undo step). \`objects: [ids]\` for some objects.
  \`quality\`: quick (about 120k splats, seconds), good (400k, default),
  best (1M). Returns the file, counts, and pictures with facts.
- \`{from: "photos", source: "<folder or video in the project>"}\` trains on
  this computer (Brush; COLMAP finds the cameras first when the photos have no
  camera data). Quick about 5-12 min, good 12-35, best 30-90 on a recent
  graphics card. Returns a job id at once. Experimental: right near where the
  photos were taken, smeared with thin dark streaks elsewhere; the result says
  when a capture came out poor. A splat the user imported from a capture app
  looks better: suggest that first.
- \`{from: "prompt", prompt: "...", images: ["assets/ref.jpg@0", "assets/back.jpg@180"]}\`
  asks World Labs (only when the user connected it; costs their credits; the
  user approves each). About 5 minutes; returns a job id. "@azimuth" is the
  direction each picture looks (0 front, 90 right, 180 back). quality "best"
  is Marble Plus (bigger spaces, more credits).
- \`{job: "<id>"}\` reports progress (and a preview picture while training);
  \`{job, cancel: true}\` stops it. Do other work between checks.

### view_splat
\`{entity}\` or \`{file}\`, \`views\`: front, back, left, right, top, corner, or
\`{from: [x,y,z], at?: [x,y,z]}\`. Returns pictures plus: size, bounds, the floor
height, a top-down map ("." open floor, "+" low obstacle, "#" wall) and a
clear place to stand. Positions are in the object's own frame: add the
object's position. If there is no floor and the pictures look sideways, fix
\`up\` and look again.

### splat_world
\`{entity, action, options}\`. make_level does clean-up, straightening, real
size where it can tell, collision, a player start (\`options.player\`, default
when there is none) and light for meshes in one call. collision rebuilds with
\`options.settings\`; edit appends \`options.ops\` (shapes in world coordinates;
\`options.clear\` first); info reports floor, levels, size, collision;
view returns a picture of the collision; straighten; size with
\`options.points\` [a, b] and \`options.metres\`. Exact fields below. A place
trained from photos is straightened from the photos, sized from their height,
and the player starts where a photo was taken (no general clean-up: it was
cleaned against its cameras when made).

### A place to walk around in (2 to 4 calls)
1. Get a splat: best a file the user imported (create_entity with the splat
   component); else make_splat (prompt, content, or photos: experimental).
2. view_splat({entity}): check it stands upright, note the floor and the
   clear place to stand.
3. splat_world({entity, action: "make_level"}): collision and a player
   at a clear place (the built-in hero with a following camera).
4. play_game({capture: true, input: [...]}) to check walking.

### Tips
- A splat made from the scene has the scene's light baked in: change the
  mood before making it, or make it again after.
- Splats in 2D scenes: a far background layer (a picture of a splat), not a
  walkable world.
`

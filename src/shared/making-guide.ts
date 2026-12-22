/**
 * `engine_reference("making")`: the tool steps for jobs that take several
 * tools in a row, one section each. Steps and facts only: what the thing
 * looks like is the game's own (agent-core.ts, art-direction.ts).
 */
export const MAKING_STEPS_GUIDE = `## Making things: the tool steps

Known routes through the tools, one per job. Take another when the game asks
for it. Each assumes the look is decided first (topic \`art-direction\`).

### A flat world (2D), from above or from the side
1. **Ground.** \`tilemap_create\` \`start: "blank"\` (\`view\` \`top\` or \`side\`,
   \`size\`) for a layout of your own, or a start (\`village\`, \`cave-run\`...) for
   a generated layout: paths, water, walls or ledges, and marked places that
   are still empty. Paint with \`tilemap_edit\` (topic \`tilemaps\`).
   A world can also be sprites and Shapes with no tile map: whatever suits.
2. **Your own ground art.** One tile set per terrain: \`pixel_generate\` kind
   \`autotile\` (\`rule: "blob47"\`, \`view\`, sources \`{texture, ramp}\`, 3-4
   variants) or a PNG and \`.tileset.json\` from your own script, painted as
   \`"<file>#<terrain>"\` or put in place of a built-in terrain with
   \`tilemap_edit\` \`replace\`. The inside of an area comes from one seamless
   field several tiles square (\`pattern\` in the tile set), so no grid shows.
   Built-in tiles take the game's colors from \`set_environment\` \`palette\`.
3. **Things on it.** Paint them (\`pixel_script\`, your own script) or model
   them and bake the set together (\`model_to_pixel_art\` \`models: [...]\`,
   \`view: "topdown"\` or \`"side"\`, \`directions: 1\`). Place with
   \`place_objects\` (\`solid: true\` gives the base a collider), or
   \`tilemap_edit\` \`populate\` with \`object\` to put one on every matching
   marked place. Pivot at the feet; top-down scenes use \`"sort2d": "feet"\`.
4. **Camera.** \`pixelsPerUnit\` = the art's; \`orthoSize\` = half the height
   shown: wide enough that the first screen shows a place, close enough that
   the hero reads. \`tilemap_create\` reports the "Player start" in world units
   and puts the camera there.
5. **Depth and light**: topics \`layers\` (parallax backdrops, washes, mist, 2D
   lights), \`light2d-shadows\`, \`wind\`, \`water\`.
6. **The hero**: below, then \`set_up_character\` (from above:
   TopDownCharacter; from the side: PlatformerCharacter + FollowCamera2D).

### An outdoor 3D place
1. \`terrain_create\` (hills, island, valley, mountains, flat; painted and
   planted), then \`terrain_edit\` \`flatten\` and \`clear\` where things stand.
   Its built-in trees, rocks and grass can be swapped for your own models
   (\`setScatterType\`) and its ground layers for your own materials.
2. A mood (\`set_environment\`: clear-day, golden-hour, overcast,
   foggy-morning, night, stormy, stylized), then its sun, fog and grade tuned
   to your palette; weather (topics \`look\`, \`materials\`).
3. Your models with \`place_objects\` (\`scatter\`, \`avoid\`): they stand on the
   ground below them. Things gather where people use them: doors, paths, work.
4. Start the player facing what the place is about. End the world visibly
   (below).

### Rooms, streets and built levels in 3D
1. Model the level's pieces in \`run_blender\`, every thing its own named
   object ("North wall", "Pipe rack 2"); \`place_objects\` \`arrange\` \`split\`
   turns each into a scene object. Or build it from object files.
2. Colliders: \`mesh\` for static shapes you walk in or through, boxes for
   simple ones. A body with \`kind: "static"\` for walls you must not cross.
3. Light it: rooms and caves \`set_environment\` \`indoor: {}\`; a few lamps with
   real reach and dark between them. Layered materials, decals and worn edges
   keep large walls and floors from looking bare (topic \`materials\`).

### 3D drawn as pixel art (2.5D)
A 3D scene of bold, chunky models with \`set_environment\` \`pixels: {}\` (the
whole picture becomes pixel art with outlines; topic \`look\`), an orthographic
camera and \`set_up_character\` \`camera: "angled"\` (AngleCamera, topic
\`characters\`). Hero too small: lower \`AngleCamera.height\`. Test the fight in
Play: distances look different from above.

### A character with animations
- **A model.** Build the body in \`run_blender\` on the engine's skeleton
  (\`foliage.humanoid()\` plus your own parts, or a \`foliage.character(...)\`
  body that you reshape and dress); creatures get \`foliage.armature\` and
  clips keyed in the script. Humanoids: ONE \`search_motion\` with every clip as
  a list, \`model\` and \`use: true\`. In 3D: \`set_up_character\`.
- **As sprites.** The same model with \`model_to_pixel_art\` (\`settings.clips\`
  named idle, walk, run, attack, hurt, die; from above 8 directions), then
  \`set_up_character\` on the sprite.
- **Drawn.** Frames with \`pixel_script\` / \`pixel_animate\` or your own script;
  or, when the user asks for hand-drawn layered parts, \`create_character\`.

### An enemy or other character that acts
\`set_up_character\` \`as: "npc"\` on your art (Enemy + Health: \`does\` guard,
patrol or wander, then chases what it sees within \`sight\` m, default 6;
\`attack\` melee or ranged). Save it as an object file; \`place_objects\` copies
or a \`Spawner\` put many in the game. Check with \`play_game\` \`input\` + \`watch\`.
Something that behaves unlike anything here: your own behavior on an object
file, with its numbers as parameters.

### What the player holds
A tool, weapon or lamp is an object of its own (an object file, or a child of
the hero, its hand bone or the camera), so it can be clicked, moved in the
hand and swapped. Seen in first person it fills much of the picture: model it
in detail, with several materials, and move it (sway, recoil, reload).

### The edge of the world
A 3D hero that leaves the ground falls and respawns, but a world should end at
something the player sees: on a terrain \`terrain_edit\` \`rim\` (the land rises
into hills or a cliff too steep to climb; the distant land carries it on),
else water, a wall, a fence or a cliff that fits the game. Never an invisible
wall in open land; an unseen blocker belongs only where something visible
already stops the eye. Walls you build need a static body and collider, at
least 2.5 m tall (the default jump clears about 1.75 m), each running past the
corner by its thickness so no gap opens; \`play_game\` says when the player can
get out.`

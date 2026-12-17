/**
 * `engine_reference("art-direction")`: what makes a pixel-art game look and feel
 * finished, per view, and which engine routes get there. Written from what the
 * best games of each view do (side view, top-down, 2.5D), never from one example
 * game: it names qualities and techniques, not a style to copy. The per-turn
 * core (agent-core.ts) only points here.
 */
export const ART_DIRECTION_GUIDE = `## Art direction: games that look and feel finished

The bar for a first build is a pixel-art game a player would pay for, and
there is no ceiling: every build should try to beat the last. Ready-made parts
(the 2D kit, starts, built-in effects) are a quick start and good filler; what
gives a game its identity (the hero, the ground and walls, the backdrops,
signature props, enemies and effects) is worth making for this game, in its
own palette, unless the user asks for quick or plain. Look at the result like
a critic (pictures at game size and close crops), name the weakest thing,
fix it, look again.

### This game's own guide
Read with \`set_environment({environment:{artDirection:{}}})\`. The creator edits
it under View › Art direction. Match it when making new visuals. Keep one-off
overrides local to the requested piece. Change the guide only when asked.
Send artDirection alone. Fields merge, null clears a field, and preview:true
inside artDirection compares without saving. Example:
\`{environment:{artDirection:{style:"old-school-rpg",lighting:"Lanterns with cool shadows",preview:true}}}\`.
Use short single lines (up to 140 characters) for proportions, lighting,
outlines, texture, architecture, environment (including references), interface
and animation. Optional style is a built-in pixel style listed by pixel_view.
New blank pixel art and generators use it unless you specify a style or palette.
Check a new document's palette, light and scale with pixel_view mode info.
Compare the picture with the notes too. Existing art and scenes stay as drawn.
Change the 2D world's colors separately with set_environment palette.

### Every view
- **One palette, one light.** A few hue-shifted ramps per material (shadows
  cooler and richer, lights warmer and paler; never plain black or white
  shading), shared by tiles, props, characters, backdrops and UI. One key
  light direction for everything; rim light where it reads.
- **Value plan.** The playfield in mid values, the hero with the strongest
  contrast (dark outline, light face), backgrounds lower in contrast and
  closer to the sky's color. Check the hero and hazards in grayscale at
  game size. Reserve a broad, light shape on each enemy (helmet, wings,
  shoulder plates) that survives shadow. Quiet the ground under combat
  with a narrower ramp and fewer seams. Tiny bright eyes alone disappear.
- **Dark places are moody, not murky.** Caves, night and dungeons keep
  the play area readable: walking surfaces lit (a bright top edge, light
  pooling from torches, crystals, windows, one in every screen), the hero
  and pickups brighter than what is behind, the far background darker and
  cooler but never black. Keep about half the picture above 12% brightness;
  \`play_game\` pictures say when most of the frame is near-black.
- **Texture with restraint.** Clusters, not noise: 3-5 tones per surface, a
  lit edge on every top, dithering only in gradients. 2-4 variants of every
  common tile so the eye finds no grid.
- **Life everywhere.** Plants sway (\`wind\`), water moves (\`water\`), color
  cycles for lava and runes, particles in the air (dust, leaves, embers,
  fireflies), lights that flicker, idle animations on everything that lives.
- **Characters read and move well.** A clear silhouette, a 1 px darker
  outline, more frames than seems needed: idle 6-10 (breathing, cloth),
  walk/run 8-12, jump, fall and land with anticipation and squash, attacks
  6-10 with wind-up, a smear or arc and follow-through, hurt, defeat.
  Secondary motion (capes, hair, tails, ears) sells it. Enemies get the same
  care. Fastest route to many smooth frames: a model with motion baked to
  pixel art (\`pixel-art-from-3d\`): humanoids from \`foliage.character\` (cloak,
  hair, armour, weapons; cloth can be simulated in Blender) with the motion
  packs; animals and creatures modelled and keyframed in Blender, then baked;
  or a layered character (\`layered-characters\`) for drawn designs.
- **Juice.** Hits: anticipation, a hit-stop of 40-80 ms, white flash,
  knockback, shake on heavy hits, sparks in the game's effect style, a sound
  (\`effects\`: impact). Moves: dust on jumps and landings (PlatformerCharacter
  \`dust: true\`), coyote time and jump buffering (built in); squash and stretch is drawn into
  the jump, land and attack frames (never scale pixel art in code: its pixels
  stop being square). Attacks you code yourself hit each target once per
  swing (\`engine_reference("gameplay")\`, "Fighting feel").
  Pickups pop, sparkle and bump their counter. The camera looks ahead and
  eases (FollowCamera2D, AngleCamera).
- **UI in the game's style:** \`ScreenStyle\` (font, colors) on the built-in
  screens and HUD; icons drawn to match.

### Side view
Depth carries the picture: 3-5 parallax layers (\`layers\`): a sky gradient
with sun or moon and clouds, far silhouettes (mountains, city, cave walls)
washed toward the sky color, a middle layer (hills, trees, buildings, pillars)
a little less washed, the playfield, and a dark foreground (grass, leaves,
roots, chains) that slides past in front. Each step back is lighter, bluer
and lower in contrast. Light shafts, mist bands and drifting particles sit
between layers. Ground tiles: a bright lip on top (grass, moss, snow, sand),
a textured body that darkens with depth, clean corners and slopes,
decorations growing on surfaces. Never a visible tile grid: the inside of
an area comes from one seamless field several tiles square (\`pixel_generate\`
autotile with a texture recipe does it; your own script: a \`pattern\` in the
tileset), plus edge, corner and scattered-detail pieces. Make backdrops wide
and seamless (\`repeat\`). Check the camera after the next two jumps as
well as at spawn. The next landing and a reason to go there should be
visible before takeoff. Keep room to see past tall trunks or cliffs.
Watch the top of each jump with the HUD on. If a platform or flying enemy
passes behind the hearts, change \`Hud.corner\`, camera or patrol height.
Check the far path too. Canvas-only captures omit the HUD.

### Top-down
A consistent 3/4 view (fronts of walls, cliffs and buildings visible, tops lit),
soft shadows under everything that stands (\`light2d-shadows\`), paths worn into
grass, edges where terrains meet (sand to grass, water with foam), clutter
in clusters by doors and walls, tall things the hero walks behind (\`sort2d\`
feet). Characters in 4 or 8 directions (bakes do 8 at once). Night and
interiors: dark fill, warm lights with real reach.

The game's own top-down art, step by step (a start's layout stays; its look
becomes this game's):
1. **Palette first** (one call): \`set_environment\` \`palette\` (or
   \`tilemap_create\` \`palette\`) gives the built-in tiles, trees and 2D kit
   houses and props the game's colors in every scene: a preset (storybook,
   meadow, golden, autumn, earthy, dusk, winter, desert, tropical, haunted) or
   \`colors\` per group (grass, leaves, earth, sand, stone, water, wood, roofs,
   walls, snow) picked to suit the hero and the mood, plus \`saturation\`,
   \`brightness\` and a \`tint\` toward the place's light. Use the same ramps
   for everything you draw below. The user changes it in View › Game palette.
2. **Ground**: the built-in ground is painted (grass clumps, warm pebbles,
   laid cobbles, leafy crowns) in those colors. A place that needs ground of
   its own (a glowing swamp, a marble court): one \`pixel_generate\` kind
   \`autotile\` per terrain (\`rule: "blob47"\`, \`view: "topdown"\`, sources
   \`{texture, ramp}\`, 3-4 variants), then \`tilemap_edit\` \`replace\` with
   \`"<file>#<terrain>"\`. Look at a close shot: clusters, no grid, clean edges.
3. **Buildings and big props** (houses, well, market stalls, fences, bridge,
   trees): modelled with the \`foliage\` builders in one \`run_blender\` and
   baked together (\`model_to_pixel_art\` \`models: [...]\`, \`view: "topdown"\`,
   \`directions: 1\`), so they share one light and outline with the cast;
   small props and plants painted with a \`pixel_script\` in the same ramps.
   Shadows under them (\`light2d-shadows\`), \`sort2d\` feet so the hero walks
   behind roofs and trees. For example, \`foliage.building("Post",
   kind="shop", goods="parcels", awning="#2a8a96")\` adds an envelope
   sign and a display beside the door. Change the goods to \`"produce"\`
   for a grocer or \`"none"\` to place your own stock.
4. **Characters**: 4 or 8 facings (bakes do 8 at once), walk 6-8 frames,
   idle that breathes, an attack with a smear; villagers and enemies get the
   same treatment, recolored for variety.
5. **Life and light**: swaying grass and trees (\`wind\`), water that moves
   (cycles or \`water\`), particles (petals, fireflies, dust), cloud shadows,
   lights at doors and windows at night.
6. **Opening view**: frame the hero with a recognizable destination, a
   clear approach and a reason to go there. Give a shop a sign and stock
   that show its trade. Try the first interaction in Play. If the bag and
   quest progress look alike, use \`Hud.showNames: true\`. For things the
   player spends, consider \`Hud.totals: false\`. Set \`GameRules.livesIcon\`
   to a small project portrait or a matching symbol.

### 2.5D (a 3D world drawn as pixel art)
A 3D scene with \`environment.pixels\` (topic \`look\`): every model becomes pixel
art with outlines at one pixel size, from any angle, and AngleCamera keeps a
fixed view from above. Build chunky: bold shapes and simple flat or lightly
textured colors (details under one art pixel vanish), a strong key light with
long shadows, warm point lights at night, fog for depth, emissive bits that
bloom. Aim for a 24-48 pixel hero in the actual Play camera. A 1.3 m
dwarf at pitch 50 with 270 art pixels gets about 28 pixels at
\`AngleCamera.height: 8\`. Check the silhouette in shadow and in a
fight. Use a bold, bright head shape against dark rock. \`shades: 3-5\` steps every light like a short shading ramp
(lanterns cast pools in rings) and \`texture\` paints colors in clusters so
low-poly facets read as painted pixel art: 0.5-0.7 where foliage and grass
lead, 0.2-0.35 for towns, stone and dark caves (strong on dark rock it reads
as camouflage); look at a close shot and adjust. Pixel-art sprites can live in the same world (upright
billboards) for effects or a hand-drawn cast.

### Painting art with code
Environment art painted by a script stays easy to change and re-run: a
\`pixel_script\` (palette, ramps, noise, dither, shade, outline built in), or
plain Node scripts in the project (\`art/src/*.mjs\`, no packages: a small PNG
writer with zlib, then \`*.sprite.json\` / \`*.tileset.json\` beside the
pictures) with a short \`art/README.md\` on how to re-run them. Techniques
that carry over to any setting:
- Ramps: 5-7 colors per material from dark to light, hue turning (cool,
  saturated shadows to warm, pale lights); pick tones by a value plus a
  little ordered (Bayer) dither only where values meet.
- Foliage: many small leaf-shaped clusters, dark ones first and lit ones
  only on the side facing the light; crowns from overlapping lobes; trunks
  and branches as tapering curves with bark noise.
- Rock and soil: cells or stones with a lit top-left rim and a dark lower
  edge; grass or moss lips with blades hanging over the edge.
- Backdrops: a noise height field drawn ridge behind ridge (lit by its
  slope), rows of tiny trees or buildings sinking into mist, clouds as heaps
  of round puffs lit from one side; every layer mixed toward the sky color by
  its distance; wrap the noise so the picture repeats without a seam.
- Light: soft beams and glows as additive layers or sprites (\`mix: "add"\`),
  plus real 2D lights for what they touch.
Look at each picture at game size before placing it, and again in the scene.

### Fun
A clear goal and a reason to move on, enemies that telegraph and can be
read, a difficulty that ramps, secrets and rewards off the main path,
feedback on every action. Play it with \`play_game\` \`input\` like a player and
tune numbers until it feels good; leave the numbers the user will want to
tweak on the cards or as Tuning controls.`

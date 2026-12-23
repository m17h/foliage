/**
 * `engine_reference("art-direction")`: what makes a game look and feel
 * finished, whatever its genre, style or camera: deciding the look, composing
 * the screen, light, detail, motion, screens in the same style, and how to
 * judge the result. Qualities and techniques, never a look to copy. The tool
 * steps are in `making` (making-guide.ts); the per-turn core only points here.
 */
export const ART_DIRECTION_GUIDE = `## Art direction: games that look and feel finished

The first answer should already look like a game someone would pay for, and
like no other one. That comes from a few decisions kept everywhere, care where
the player looks, and looking again until nothing stands out as weak.

### Decide before building
Write down, in a line or two each:
- **The place and the moment.** Where is this, what happens here, what was
  going on just before the player arrived? The answers give you the things
  that belong in it, how worn they are and where they stand.
- **What makes it recognizable**: two or three things only this game has (a
  landmark, a way the hero moves, an odd material, a color nobody expects). If
  the plan could be any game of its kind, change it until it couldn't.
- **Palette**: one main family, one supporting, one accent kept for what
  matters (the hero, danger, rewards). Shadows shift cooler and richer, lights
  warmer and paler; pure black, white and grey rarely belong.
- **Light**: one key light, with a direction, a color and a time of day.
  Everything agrees with it: tiles, sprites, models, backdrops, portraits.
- **Shapes and detail**: round or angular, chunky or fine, how thick an
  outline, how many tones, how much texture. One level of detail for the whole
  picture: a detailed hero on flat ground looks like two games.
A name for the style ("pixel art", "low poly", "realistic") is not yet a look.

### The picture on the screen
- **Fill the first screen with a place.** Near, middle and far; a landmark or
  destination to walk toward; a clear way there; and things in clusters where
  they are used, with quiet between them. Choose the camera distance for this:
  too close shows a hero and a floor, too far shows ants.
- **Under way already.** Things at different stages, some finished, some just
  begun, some broken; creatures and people busy with something; traces of use
  on the ground. The player steps into it.
- **Values first.** The hero and what they act on have the strongest contrast,
  the ground under them is calm and mid-toned, the far background paler (or
  darker, at night) and lower in contrast. Check it small: a \`play_game\` \`capture\`
  with \`maxSize: 400\`, in a fight or mid-action, still shows the hero, the
  danger and the goal at once. If not, calm the ground or split them by light
  and color. An enemy needs one broad light or colored shape that survives shadow; tiny
  bright eyes alone disappear.
- **Dark places are moody, not murky**: surfaces you walk on are lit, pools of
  light in every screen, the background dark and cool but never black. Keep
  about half the picture above 12% brightness; \`play_game\` says when most of
  a frame is near-black.
- **No visible repetition.** Large surfaces vary: broad patches of tone, wear
  along edges and paths, a few accents. Repeated things come in 3-5 variants,
  turned, sized and tinted. Clusters read as texture, even noise reads as noise.
- **Edges are where quality shows**: grass over a path, foam at water, a base
  where a wall meets the ground, soft shadow under everything that stands.
- **Nothing covers what matters.** Leave the player, the target and the thing
  being defended clear of HUD panels, tall walls, trees and the weapon in hand,
  also at the top of a jump and in the middle of a fight.

### Light and air
Contrast between warm and cool does more than brightness. Use shadows with a
visible direction, bounce or fill so they keep color, haze that separates near
from far, and something moving in the air that belongs here (dust, pollen,
embers, spray). Night and interiors: dark fill, a few lamps with real reach.

### Things that move
- **Characters**: a silhouette you can name at a glance, a face or front that
  reads, weight in every step. Idle breathes, moves have anticipation and
  follow-through, cloth, hair and tails lag behind. Sprites: idle 6-10 frames,
  walk and run 8-12, attacks 6-10 with a wind-up and a smear. Enemies get the
  same care as the hero, and each kind its own outline and habit.
- **The world**: plants sway, water moves, lights flicker, machines run,
  animals wander. Nothing that would move in life stands frozen.
- **Feedback on every action**: wind-up, a hit-stop of 40-80 ms, flash,
  knockback, sparks and dust in the game's effect style, a sound; pickups pop
  and bump their counter; the camera eases and looks ahead. (Pixel art is never
  scaled in code; draw squash and stretch into the frames.)

### Screens and HUD
The title, HUD, dialogs and endings are the first and last things people see.
Design them as part of this world: lettering, frames and icons made of its
materials and colors, words in its voice, only the numbers the player needs,
at the edges of a wide screen, and no larger than reading them takes: most HUD
text is 2-3% of the screen's height, the one number that matters about 5%, a
map a fifth. The world is the picture; the HUD is its margin. The title shows the game's
name as a piece of art over the game's own scene.

### By camera
- **From the side**: depth comes from 3-5 layers, each step back paler, closer
  to the sky's color and lower in contrast, plus a dark foreground sliding past
  in front. The next landing and a reason to go there are visible before the
  jump. Surfaces: a bright lip on top, a body that darkens with depth.
- **From above**: one consistent angle (fronts visible, tops lit). Tall things
  the hero walks behind (\`sort2d\` feet), paths worn where people walk, edges
  where terrains meet.
- **A 3D world drawn as pixels**: broad calm surfaces, bold shapes and flat or lightly textured
  colors (details under one art pixel vanish), a strong key light with long
  shadows. A hero of 24-48 art pixels in the Play camera, with a bright head
  shape. \`shades: 3-5\` steps the light like a ramp; \`texture\` 0.5-0.7 where
  foliage leads, 0.2-0.35 for stone and towns.
- **3D, first or third person**: real sizes (a door is 2 m, a step 0.18 m),
  beveled edges that catch light, two or three materials per object with
  different roughness, wear where hands and feet go, trim, pipes, signs and
  cables that explain what a wall is. Light and dark areas along the route,
  a sky worth looking at, and landmarks to steer by. What is in the player's
  hands fills the screen all game long: the best model in the game.
- **Anything else** (one screen, a board, a cockpit, a page, a body): the same
  questions. What is the picture, where does the eye go, what moves, and what
  answers the player's touch?

### Making art with code
Programs make large, coherent art and are easy to change and run again: one
palette and a few shared functions (shade by the key light, outline, noise,
scatter) at the top, then each piece built from them. Use \`pixel_script\`,
\`paint_pictures\` (a canvas: full-color pictures, textures, icons), a
Node script in the project (\`art/src/*.mjs\`, a small PNG writer with zlib,
then \`*.sprite.json\` / \`*.tileset.json\` beside the pictures; say in
\`art/README.md\` how to run it) or \`run_blender\`.
- Ramps of 5-7 tones per material with the hue turning from shadow to light;
  dither only where two values meet, never as a surface.
- Foliage: many small leaf-shaped clusters, dark ones first, lit ones only on
  the side facing the light; crowns from overlapping lobes.
- Rock, soil, brick: separate stones or cells with a lit upper edge and a dark
  lower one, sizes varied, a few missing or cracked.
- Backdrops: ridge behind ridge from a wrapped noise line, each mixed toward the
  sky color by its distance, small trees or buildings sinking into mist.
- Spend lines of code where the player looks: a hero, an enemy or a signature
  building deserves many parts, not one box with a color.
Look at every piece at game size before placing it, then again in the scene.

### Judging it
Look at the wide picture as if it were a stranger's game. What is weakest?
Would the picture sell the game? Could you tell its name from it? Fix the
biggest thing first (composition, then light, then the piece that lets the rest
down) before polishing small ones. Play it too: a goal, enemies that show what
they are about to do, a difficulty that grows, something to find off the path.

### This project's own style guide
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
Change the 2D world's colors separately with set_environment palette.`

# Beyond newtest, round two (4k), 2026-12-10

**Question:** round one lifted side view most. Can the other views (2.5D, top-down) go clearly past
the floor too, and can round one's regressions be fixed? Two bars: newtest
(`../2026-12-10-beyond-newtest/newtest-floor.jpg`) and Space Game 2 (the owner's game; pictures from a
copy of its build: [space-game-2-reference.jpg](space-game-2-reference.jpg)). Neither is a style to
copy; both are a minimum.

## Short answer

- **2.5D: much better, now a real look.** The grain, black specks and muddy color came from the engine
  (shading steps rounded the finished picture, textures had no mipmaps). Fixed in the engine: light now
  falls in steps inside every material, textures average into clean clusters, and a painted texture
  turns low-poly facets into pixel clusters. The same projects, unchanged, look clean and richer.
  Against Space Game 2's 3D station: comparable crispness and light now; behind it on crafted detail
  (its models are built for the look). Past newtest on light and mood; not yet on art richness.
- **Side view: the murky cave is gone.** Most of the cave picture was near-black (81%); after, 47%,
  because play_game now says so in numbers and Claude brightened it itself. The "×2" box was the
  engine's lives banner after the fox fell through its own tiles; a lost life now pops the lives
  readout instead.
- **Top-down: still the weakest, and honestly not fixed.** All three top-down builds made their own
  baked characters (knight, villager, fisherman) but kept the kit's ground, houses and props. A
  stronger playbook did not change Claude's choice: making own ground is too many steps to feel worth
  it. The next step is in "What remains".

## How it was measured

Same method as round one: `scripts/quality-bench.mjs`, one-prompt builds through the app with the
owner's Claude Code (default model), pictures and frame strips. **Before** = the engine at the start
of this round (550c706), three builds kept as projects so the engine could be re-run on them.
**After** = this branch at e9f8ce2 (nine builds; six old prompts plus three: `side-diver`,
`topdown-harbor`, `iso-forest`). Changes made after the after-builds (stronger painted texture, a few
fixes) were checked by drawing those same after-projects with the final engine
(`scripts/runtime-harness.mjs`, 1280 x 800), and the before-projects with both engines.

## Pictures

| view | picture | what it shows |
|---|---|---|
| 2.5D | [same-project-old-vs-new-engine.jpg](same-project-old-vs-new-engine.jpg) | the two before-projects, untouched, drawn by the old and new engine |
| 2.5D | [iso-town-before-after.jpg](iso-town-before-after.jpg) | night town: round 1 before (Claude's own filter) to round 2 final |
| 2.5D | [iso-jungle-before-after.jpg](iso-jungle-before-after.jpg) | jungle wizard: facets, then painted clusters |
| 2.5D | [iso-new-prompts.jpg](iso-new-prompts.jpg) | new forest and mine prompts (bench and final engine) |
| side | [side-before-after.jpg](side-before-after.jpg) | fox cave through both rounds, the new diver |
| top-down | [topdown-before-after.jpg](topdown-before-after.jpg) | knight, farm, the new harbor, Space Game 2's village |
| bar | [space-game-2-reference.jpg](space-game-2-reference.jpg) | Space Game 2 on foot (village, station) and in space |

## Per view, honestly

**2.5D night town.** Before: black specks over the cobbles (outline ink on tiny depth steps rounded
into near-black, plus posterized texture noise) and grainy grass. After: clean cobbles, cool moonlight
and warm lamp pools that fall off in rings, no specks. Better than round one's "before" (Claude's own
filter) too, which the reviewer preferred last time. Still plain: flat light pools, few props per
screen. *Worse:* the painted texture at the value Claude chose put a weathered look on roofs; walls
were blotchy until the texture was weighted by orientation (walls a third).

**2.5D jungle.** Before: posterized noise in the grass, bushes as big flat facets. After (bench):
clean but soft and still faceted; at the value Claude chose the painted texture was invisible. Final
engine: crowns read as leaf clusters, the path has real pixel texture. The wizard is still small and
the camera close.

**2.5D new prompts.** Forest: sunny, readable, bridge, river, flowers, a campfire with banded light;
the best 2.5D picture so far. Mine: warm torch light and rails, but on dark rock the painted texture
reads as camouflage (the guide now says 0.2-0.35 for stone and caves). *Worse than its bench picture.*

**Side view.** Fox: before 81% near-black (median brightness 4%), after 47% (median 9%), lit ground
edges, crystals, readable. Claude got the darkness note during the build (63-88% near-black early on)
and fixed the lighting itself. Its own ground tile repeats in a visible grid. Diver (new): lovely light
rays and a baked brass-helmet diver, but the frames show empty water (the wreck is out of view at the
start).

**Top-down.** Knight, farm, harbor: own baked characters every time (an improvement in round one that
held), the farm got its own crops and an inventory bar, the harbor two villagers. Ground, houses,
stalls and wells are the kit's in all three; against Space Game 2's painted village (organic ground,
lit tree clusters, dusk light) they look generic. No better than round one on the environment.

## What changed (engine-wide, every view and game)

- **Stepped light** (`environment.pixels.shades`, default 4 for new looks; saved looks keep theirs):
  each light's reach (angle, falloff, cone, shadow) is rounded inside every lit material
  (`world/pixel-light.ts`). Colors and textures are never rounded, so no texture noise.
- **Clean textures**: textures without mipmaps get them while the pixel look is on
  (`world/pixel-textures.ts`).
- **Painted texture** (`pixels.texture`, Look › Pixel art › More › Painted texture): clusters of a
  cooler darker and a warmer lighter tone at the art-pixel size, full on what faces up, a third on
  walls, less on textured models.
- **Background unchanged** when Pixel art is turned on in a scene without a look (it was tone mapped).
- **Lives**: a lost life pops the HUD's lives readout above the dim (no box over the hero); a fall right
  after coming back warns in the console.
- **Murky pictures** are said in numbers in play_game and capture results (most of the picture
  near-black); the art-direction topic has "dark places are moody, not murky".
- **Placement check**: no false "no ground below" on a map's own tiles while a title card holds the
  game (colliders were not yet in the physics queries).
- **Claude's play tests keep their own saved progress**: the person's first Play of a new game no
  longer says "Continuing where you left off" mid-level.
- Smaller stumbles from the builds: play_game steps up to 15 s, 60 s for a tile-map start, `view.at`
  with two numbers in 2D, quoted kit names placed, `rig.pose` works on a Blender helper Rig.
- Guide: the top-down playbook (start for layout, own ground, buildings, hero) and a top-down own-art
  recipe in `art-direction`; 2.5D values for `shades` and `texture`.

## Cost

12 builds with the owner's Claude Code (default model, Opus 5.5): before 3 ($21.98: fox $12.07, wizard
$5.63, town $4.28), after 9 ($73.30: knight $5.35, farm $7.57, harbor $10.28, fox $10.18, diver
$11.17, wizard $10.49, town $3.42, mine $8.53, forest $6.31). About **$95** API-equivalent on the
subscription, 7-28 minutes a build. One after-run was stopped seconds after starting (no build).
Re-rendering projects with both engines cost nothing.

## What remains

- **Top-down environment art** is the biggest gap. Two engine routes, both bigger than this pass:
  1. A map palette: per-material base colors on a tile map that repaint the built-in tiles and the
     kit's props in the game's own hue-shifted ramps (the painter already draws from ramps; it needs
     per-map atlases and kit sprites that follow them). One call would make a start this game's.
  2. A one-call "own terrain" for top-down: grass, path, sand and water-with-foam autotiles generated
     together in one palette and swapped into the map.
  Also lift the kit's own buildings (more tones, wear, light from one side).
- **2.5D detail**: flat-shaded crowns still show facets under the texture; rounded shading for
  foliage, and crafted props, would bring it to Space Game 2's level. Camera framing (hero size) is
  Claude's choice and often too close.
- Side view: Claude's own ground tiles repeat in a grid (variants are in the recipe; not used).
- The bench game view is portrait; landscape would judge top-down and 2.5D framing better.
- The export and builder tests fail in a worktree whose `node_modules` is a junction (esbuild
  resolves engine packages outside it); identical on the starting commit, not caused by this work.

# Effects that are yours (particle effects plan)

Decided 2026-12-08. The owner approved the whole plan and asked for all of it to be built.

## Why

The owner wants plenty of good built-in effects. They also want people, and Claude working
for them, to be able to make their own effects or adjust the built-ins. Their words: "we could have a thousand particle
effects built in and none of them satisfy the user. Maybe users want their own that they
crafted with Claude so that it stands out more." Making effects in Foliage must fuel that:
a game's effects should look like *that* game, made in its style, and every one of them
stays editable by hand.

Three Opus agents looked at the effects system from three angles: hand control, Claude as
the effect artist, and library breadth with engine capability. A fourth agent then reviewed
the draft and tried to break it. Their findings, checked against the code:

- The particle engine is strong: emitters, curves, forces, ground collision, chained parts,
  ribbons, pixel-art snapping and a code API (`src/runtime/effects/`, `src/shared/effects/format.ts`).
- Particle pictures are only 18 engine-drawn shapes in a full 32-slot atlas
  (`format.ts:46`, `runtime/effects/shapes.ts`). No skulls, coins or hand-drawn puffs.
  This is the biggest barrier to unique effects.
- Hand-set values are remembered only in memory (`renderer/src/effects/effect-files.ts:76`,
  cleared when a project opens). After a restart, Claude's `view_effect set` can overwrite them.
  UI documents and sequences already save a `hand` record and guard writes
  (`shared/ui-doc/format.ts:298`, `shared/file-check.ts`).
- About a third of the format has no hand control. This includes chained parts (sub-emitters), trails,
  `palette`, the `pixel` section, bursts after the first, and renaming, adding or reordering parts.
- There is no way to look at one effect on its own: no pause, scrub, slow motion or before/after.
- Behaviors choose effects with a plain text field (`runtime/builtin/Pickup.ts:29`, and also
  Health, Projectile, Chest, Checkpoint, Teleport and Breakable). There is no picker and no "make my own".
- Claude reaches for presets because the guide leads with built-ins. `view_effect` runs the
  emitter standing still, so trails per meter are invisible. It also shows no bloom and uses a fixed 16 pixels per
  unit.
- Pixel-art gaps: rotation is continuous, ribbons aren't pixelated, there is no stepped
  low-fps animation and no palette lock.
- In 2D, particles have no ground (`runtime/effects/host.ts:227`).
- There are no beams or lightning, no object trails, and no shake, flash or hit-stop from effects.
- The library has 26 built-ins. It has no coin pickup, level-up or dash.
- Performance is fine: the CPU sim costs about 80 ns per particle and weather already runs on the GPU.
  WebGPU is not needed.

## Rules for every stage

- Every new field is **optional in format version 1**: old files open unchanged, and no
  renames. The project-file upgrade hook isn't built yet.
- One format for 2D and 3D. Anything new must look right in 2D pixel art and in smooth 3D.
- Hand control and AI path for everything (CLAUDE.md principle 1). Claude's writes keep
  hand-set values.
- The inspector stays simple: about 6 rows, then More, then "Open in workbench". Full depth
  lives in the workbench.
- UI follows `src/renderer/src/components/ui/README.md`. Use sentence case and plain words ("part", not "emitter",
  in the UI).
- Verify each stage on a 2D platformer, a top-down 2D game and a 3D scene, never only one
  demo.

## Stages

### Step 0: protect and connect (part of 4g)

- **E0.1 Hand edits saved in the file.** Add an optional `hand` record to `*.effect.json`
  (field keys per part, like ui-doc). The editor writes it on every hand change and loads
  it on open. `view_effect set` keeps those values. Whole-file writes that drop them get the
  same file-check warning as UI documents. The guide says so.
- **E0.2 Click a particle in the paused game.** Clicking particles selects the object playing
  them. For effects started by code, it shows the effect file and offers "Ask AI about this".
- **E0.3 Effect setting type for behaviors.** Add an `effect` param type in `shared/behavior.ts`
  that shows the effect picker (moving thumbnail, built-ins and the project's own, and "Make my
  own from this"). Pickup, Health, Projectile, Chest, Checkpoint, Teleport, Breakable and others
  use it. Stored values stay plain strings, so old scenes still work.
- **E0.4 Small fixes.** Picker thumbnails refresh when an effect file changes. The "once" badge
  is shown for project effects. Copying or removing a part works on built-ins (copy on first
  use). The two copy routes (`actions.ts makeOwnEffect`, `effect-files.ts ownCopy`) become one.

### Step 1: effects that are yours

1. **Effect workbench.** Open any effect on its own, from Assets, the picker or "Open in
   workbench" in the inspector. It offers:
   - backgrounds (dark, light, the scene's look) and a 2D pixel / 3D switch
   - play, pause and a scrub bar (fixed seed), slow motion, a "play again" trigger for one-shots
   - "Move it" along a path to test trails, and hold a key to see the effect before your edits
   - the parts list on the left and the settings on the right

   **The same renderer serves `view_effect`**, so Claude sees exactly what the person sees: the
   scene's pixels per unit, bloom, and a cell at real game size.
2. **Your own particle pictures, and pixel art done right.**
   - `render.picture`: a `*.pixel.json` document or a PNG (single image or sprite sheet), with
     frames over life, a random frame, or frames at a fixed fps.
   - Each picture gets its own texture; the shared atlas does not grow. In 2D pixel mode, one
     picture pixel equals one art pixel, and the picture's size sets the particle size.
   - In 3D, pictures use smooth filtering.
   - People draw pictures in Pixel Studio ("Draw your own…" in the picture list), and Claude draws
     them with the pixel tools. `pixel_generate` effect clips (`shared/pixel/fx.ts`) are usable as
     pictures.
   - Pixel correctness: `pixel.fps` (stepped animation), rotation snapping, pixel-art ribbons, and
     `pixel.palette` (a retro palette, or the project's) with a "Palette" row that moves the whole
     effect onto that palette.
3. **Project effect style and going custom.**
   - The project has an effect style (palette, pixel size, soft or chunky). Claude's effects and
     the Palette row use it.
   - The guide rule: built-ins for background things (torches, fireflies). The game's signature
     moments (player attack, pickups, level-ups, bosses) get the project's own effects, made in
     its style and with custom pictures where they help.
4. **Full hand controls, in the workbench.**
   - Parts list: add a blank part or one from a built-in, rename, duplicate, remove, hide and solo.
   - "When a particle ends / hits the ground / starts → start part" rows (chains).
   - A list of bursts (time, count, repeats, chance), plus trail, palette and color variation,
     pixel art, attract, acceleration, turbulence scale and speed, collide die and friction, light
     followBursts and fade.
   - The inspector's simple layer is reordered: Swirl moves up, physics moves under More.
5. **Claude's eyes.**
   - `view_effect` gains `motion` (a moving emitter for trails and projectiles), bloom, the scene's
     pixels per unit, a real-size cell and denser frames around bursts.
   - Its numbers: colors off the palette, particles that linger, particle count against a project
     budget, and particles smaller than one pixel. A `check` mode lists findings, each with a fix.
   - The guide gains VFX craft rules: anticipation, impact, dissipation; hot core to cool edge;
     value contrast; silhouette first; in pixel art, few big particles that break up; uneven timing.
   - A project-wide particle budget, with a warning.
6. **Impact feel.** An optional `impact` block: shake, flash and hit-stop (ms), played at start or
   on bursts. It uses the existing camera-shake event and `time.scale`. It appears as sliders on the
   effect, and there is a game-wide "less shaking and flashing" setting.
7. **Starter kit (about 12).** Coin pickup, hit, hurt, defeat puff, level-up, dash, heal, power-up,
   jump dust, land dust, menu sparkle and gem shine. Each is made with the stage 1–6 tools and
   verified in a 2D platformer, top-down 2D and 3D. Behaviors use them as defaults where they fit
   better than today's choice.
8. **Takes.** A strip of variations in the workbench:
   - made by the engine, within the effect's style, instantly and without AI
   - pinned and hand-set fields never change
   - click one to keep it (one undo step), with the effect's sound playing
   - "Ask Claude for takes" fills the same strip through `view_effect` `variants`

### Step 2: game feel and range

- **2D ground.** Particles land on physics colliders and solid tiles. Top-down 2D gets a fake
  height axis.
- **Beams.** A beam part from the object to a target (a point or an object), with segments,
  jaggedness, re-jag rate, branches and width over its length. This covers lasers, lightning,
  loot beams and tethers. Game code calls `spawn(id, { from, to })`.
- **Object trails.** A ribbon that records the object's own path, with a minimum speed: sword
  swings, dashes and comets.
- **Tags, search and thumbnail cache.** An optional `tags` field next to `category` (no
  rename). Search covers name, tags and category. Thumbnails are cached to disk and drawn only
  when scrolled into view.

### Step 3: library and sharing

- **Library to about 70** with variants (sizes and palettes in one card). It covers combat,
  explosions, fire and smoke, magic, water and weather, movement, rewards and ambient. Quality
  gate:
  - a script renders contact sheets for every built-in in 3D and in 2D pixel art;
  - unit checks: it emits, one-shots finish, it stays in its size, and it keeps its color limit;
  - a review on a platformer, top-down and 3D.
- **My effects.** "Save to my effects" keeps an effect and its pictures in the user's app data,
  and it shows in every project's picker. Import and export an effect with its pictures as one file.

## Not doing

WebGPU or GPU-compute simulation, node graphs, shader editors, intensity/chaos mega-sliders,
AI image generation for particle art, or racing to a huge catalog. Later, maybe: decals from
effects, distortion (heat haze, shockwaves), 3D model particles, speed and spin over life.

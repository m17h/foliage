# 3D models (`render/models`)

glTF 2.0 models (`.glb`, or `.gltf` with its `.bin` and textures), shared by
the game runtime, the editor viewport, Assets thumbnails and the off-screen
renderer. The module depends on three.js and the shared look (`../look`),
nothing else of the runtime.

| File | What it does |
| --- | --- |
| `gltf-info.ts` | Reads a file's description without three.js: clips and durations, bones, triangles, external files, extensions; plain messages for unsupported files. Used by the loader, Assets and the agent tool. |
| `assets.ts` | `ModelAssets` / `ModelAsset`: loader and cache keyed by project path, reload on `invalidate(path)` (the model or any buffer or texture a `.gltf` uses), plain errors. |
| `decoders.ts` | meshopt (bundled module), Draco and KTX2 (decoder files served from the engine at `age-game://game/engine/decoders/`). |
| `template.ts` | `ModelTemplate`: one loaded file. `instantiate()` clones with own skeletons and shared geometry/materials; rest-pose bounds (skinning applied), collision triangles, bounds over animations, in-place clips. |
| `view.ts` | `ModelView`: the objects of one `model` component (placement, tint, shadows, placeholder) and its animation player (mixer, crossfades, loop/once, finish events, bones). |
| `fit.ts` | Pure placement math: the 180° turn (front +Z faces the entity's -Z), `height`, `anchor`. |
| `animation.ts` | Clip lookup by name, in-place (root motion removal), root travel. |
| `bake-camera.ts` | Pure camera math of the off-screen renderer: views, presets, directions, canvas fitting. |
| `bake.ts` | `ModelBaker`: renders any pose from any view into raw buffers. |
| `resolve.ts` | CPU side: mode-per-cell downsample of the buffers, visualizations, contact sheets, hashes. |
| `bench.ts` | Test bench: every clip from N directions as contact sheets, plus timings. |

## Off-screen rendering (the pixel-art baker's GPU side)

```ts
import { BAKE_PRESETS, directionFacings, fitCanvas, ModelBaker, resolveModelBuffers } from '@runtime/render/models'

const baker = new ModelBaker()                       // owns one WebGL context (or pass { renderer })
const buffers = baker.render(template, {             // template = modelAssets.get(path).data
  clip: 'Walk', time: 0.25, inPlace: true,           // null clip = rest pose
  view: { facing: 45, pitch: 30, pixelsPerUnit: 24, pivot: [32, 60] },
  width: 64, height: 64,                             // OUTPUT pixels
  samples: 4,                                        // buffers are 256 x 256
  placement: { anchor: 'bottom' },                   // as the entity shows it (height, anchor)
  lighting: { direction: [-0.4, 0.45, 0.8], ambient: 0.15, halfLambert: false },
  parts: { by: 'bone', groups: { arm_R: ['UpperArm.R', 'LowerArm.R', 'Hand.R'] }, flags: { arm_R: 0 } },
  points: ['Hand.R', 'Head'],
})
const frame = resolveModelBuffers(buffers)           // 64 x 64, mode per cell
```

**View.** The model turns (`facing`), the camera only tilts (`pitch`), so a
light fixed in camera space lights every direction the same way on screen.
`facing` is where the model's front points on screen: 0 toward the camera,
90 screen-right, 180 away, 270 screen-left. `directionFacings(8)` gives 0, 45,
…, 315 (names: `directionNames(8)`). Orthographic views are set in pixels:
`pixelsPerUnit` output pixels per meter; the `target` (default the origin: the
feet with anchor `bottom`) lands exactly on the `pivot`, a pixel corner from
the top-left. All frames and directions of a sheet share one canvas and pivot
(`fitCanvas(bounds, facings, pitch, ppu, pad)` sizes it, even sizes, pivot
column centered, so mirrored directions line up). Presets (`BAKE_PRESETS`):
`side` (0°), `topDown` (30°), `isometric` (30° elevation, facing offset 45°:
exact 2:1 ground lines), `overhead` (90°). `ISOMETRIC_Y_SCALE` (√(2/3)) gives
the 32 x 16 tile with 16 px walls; `TRUE_ISOMETRIC_PITCH` (35.264°) is there
to avoid. Perspective is supported (`projection: 'perspective'`, `fov`).

**Buffers** (`ModelBuffers`, rows top to bottom, `width` x `height` are
sample pixels = output x `samples`; no anti-aliasing anywhere):

| Buffer | Type | Contents |
| --- | --- | --- |
| `ids` | Uint8 RGBA | R material id (1-based, `materials[id-1]`), G part id (1-based, `parts[id-1]`: bones, or meshes; skinned vertices take their strongest bone), B part flags (from `parts.flags`), A 255 where covered |
| `normalDepth` | Float32 RGBA | view-space normal (x right, y up, z toward the camera), linear depth in meters from the camera plane (0 = empty) |
| `lightRest` | Float32 RGBA | R continuous light L in 0..1, `saturate(shade * strength + ambient)`, light fixed in camera space, NOT banded; GBA the rest-pose (bind-pose) model-space position of the surface point (frame-to-frame correspondence) |
| `albedo` | Uint8 RGBA sRGB | unlit base color: color factor x texture x vertex colors |
| `lit` | Uint8 RGBA sRGB | the engine's own look (PBR, studio reflections, neutral tone mapping) for previews and thumbnails |

Also: `points` (requested bones projected to output pixels, with depth),
`rootMotion` (where the skeleton root would be as authored, relative to the
clip's first frame, in meters) and `rootMotionPixels` (that offset in output
pixels for this view: the stride), `camera` (the frustum used), `ms`.
`passes: ['ids', 'normalDepth']` renders only what is needed.

**Resolve** (`resolveModelBuffers`, pure, unit tested): `mode` (default)
covers a cell when at least half its samples are covered (one is enough
for parts flagged `PART_FLAG_THIN`), picks the most common (material, part)
among them (ties: thin, then nearer, then nearer the cell center), takes
albedo/lit from the winning sample nearest the center (colors are never
averaged), the median light, the minimum depth and the renormalized mean
normal (also as an OpenGL-style normal map). `average` is a box filter for
thumbnails. `visualize(frame, 'depth' | 'parts' | 'materials' | 'light')`
and `contactSheet(rows)` make pictures; `hashBytes` checks determinism.

**Determinism.** Same request, same pixels (shadows are off, nothing
depends on time or earlier calls); `__foliageModels.determinism(...)` in dev
builds renders twice with another render between and compares hashes.

**Speed** (measured on the development machine, all five passes, 4x4 supersampling): ~4.6 ms per
frame at 58 x 84 output (232 x 336 samples), ~1.8 ms at 18 x 46, render plus
CPU resolve. 8 directions x 12 clips x 12 frames (1,152 frames) ≈ 5.3 s.

**Test bench.** `benchModel(baker, template, { directions, frames, height, preset, yScale, show })`
returns contact sheets (rows = directions, columns = frames) per clip, a
sheet of every buffer for one pose, and timings. In dev builds:
`await __foliageModels.bench('assets/hero.glb', { directions: 8, frames: 12 })`
(PNG data URLs).

## Shared motion (`motion.ts`, `@shared/motion`)

A model also plays the clips of the animation libraries listed in its
sidecar, `hero.glb` → `hero.motion.json`:

```json
{ "libraries": ["assets/motion/ual1-standard.glb"], "map": { "hand_l": "Wrist_L" }, "retarget": { "feet": "ik", "hands": "fk" } }
```

- `ModelAssets` reads the sidecar with the model and loads each library once
  for every model that lists it (`assets.libraries`, a `MotionLibraries`). A
  library is any glTF with animations; only its JSON (skeleton, clip names
  and lengths) is read up front, a clip is decoded when first used.
- `template.clipInfo` lists the file's own clips, then library clips (with
  `source`); own names win, then earlier libraries. `template.clip(name)`,
  `hasClip`, `ModelView.play`, `entity.model.play` and the baker all see
  library clips: they are retargeted onto the model's skeleton on first use
  and cached (`template.motion`, a `ModelMotion`: `report()`, `mapping`).
- The engine's humanoid convention, name mapping (Mixamo, Rigify, metarig,
  Unreal, VRM, `.L/.R`, shape), retargeting (rest-pose correction, hip
  scaling, two-bone foot / hand IK), clip facts and search live in
  `src/shared/motion` (pure, also used by the main process).
- Files that change (the sidecar, a library, its sidecar) reload the models
  that use them. Missing libraries and broken sidecars are reported as
  problems, never thrown.
- Installed motion packs (`pack:<id>/<file>`) load in the editor only, for
  previews (`registerPreviewLibrary`, names like `pack:id/file.glb#Walk`);
  a game uses the clips copied into the project (src/main/motion).

## Animation notes

- Clips bind to bones by name (three's PropertyBinding), so a clip made for
  one skeleton plays as is on any model whose bones have the same names and
  rest pose; other skeletons go through the retargeter (above).
- Root motion: `inPlace` (default) keeps the skeleton root's X and Z at the
  clip's first frame; Y still bobs. The entity never follows root motion.
- The editor shows a clip's first frame; previews advance it without
  touching the document.

## Character animation (`anim/`)

`view.stack` (an `AnimationStack`) takes over from the single-clip mixer the
first time it is used; `view.play()` then plays on its base layer and
`view.rest()` / `releaseStack()` hand the bones back. The baker never uses it
(a bake request may pass `pose` to pose its copy itself).

| File | What it does |
| --- | --- |
| `rig.ts` | `AnimRig`: the driven bones as flat rest arrays; body-part masks (`upperBody`, `lowerBody`, `arms`, `leftArm`, `rightArm`, `head`, `spine`) from the humanoid slots through the bone mapping; unmapped bones inherit their parent's weight. |
| `sampler.ts` | `ClipSampler`: a clip sampled into a `Pose` with three's interpolants (no allocation). |
| `analysis.ts` | `analyzeClip`: ground speed from the planted foot (feet don't slide at it), travel direction, footsteps, take-off and touchdown of jumps, the strike of an attack. Cached per clip. |
| `blendspace.ts` | `weights1D` (by speed), `BlendSpace2D` (direction and speed, still clips shared, nearest direction when one is missing). |
| `stack.ts` | Layers (override / additive, mask, weight with fades, `lowerBody`), motions (a clip, or a weighted blend synchronized on the left foot's plant), crossfades with curves, one-shots that hold or return, events (`footstep`, `hit`, your own), root motion (`rootDelta`). Pose buffers and motions are reused: nothing is allocated per frame. |
| `character.ts` | `CharacterAnimator`: intent (`move`, `grounded`, `verticalSpeed`, `crouching`, `swimming`, `jump()`, `do()`, `hit()`, `die()`) to blends and layers, with clips from `@shared/animator`'s automatic assignment and `<model>.animator.json`. |

Measured on the development machine (Node, UAL clips on the 23-bone test
character, locomotion blend + upper-body attacks + flinches, `anim/bench.test.ts`):
about 0.03 ms per frame for 1 character, 0.15 ms for 20, 0.8 ms for 100
(CPU; skinning is on the GPU). First use of a model's clips (retarget and
analysis) about 75 ms once per model file.

Characters (models with a skeleton) also have `template.standingBounds()`:
the trunk (no arms, no striding legs) in the Standing clip's first frame (or
the rest pose), plus the shoulders; `auto` colliders fit it, so a T-posed
file gets a shoulder-wide capsule. In the editor `view.setStanding(true)`
(characters: a character behavior or an animator file) shows the Standing
clip's first pose instead of the rest pose when the component plays nothing.
Gaits blend with `gaitBlend`: one gait at a time played 0.6–1.5× so its feet
keep up, two only in a narrow band where they meet, standing below the
slowest step.

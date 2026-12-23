# What held agents back, and what was done about it

2026-12-22, plan item M9 (BUILD-PLAN 4m). Every failed call, refusal, retry and workaround in the six games of
`2026-12-22-new-instructions.md` was read, then every maximum, fixed list, name rule, time limit and file type an
agent can meet in the code. Then unusual games were tried with real calls. For each limit one question: what does
it protect? If the answer was nothing, it went.

## Walls the six builds ran into

| What happened | Why | Now |
| --- | --- | --- |
| A game aimed with the mouse could not be tested | `play_game` only had keys and look | Steps move, click, drag and scroll the mouse, by point or by an object's or button's name; turn the player's view toward something; `until` waits for a condition; `run` runs code; a picture can be taken mid-step |
| `keys` required when only `look` was given | schema | Every field of a step is optional |
| "The paused camera did not reach the requested view" (seven looks) | the picture waited for a camera that game code kept moving | Any view, `at` and `from` as points or names, of a running or paused game |
| "The clips were copied, but the model did not pick them up in time" (3 or 4 tries) | a fixed wait on the import | The clips are loaded by the call itself |
| "Moved by the user" when nobody did; the agent apologized | an agent's file write was taken for a hand edit | Only real hand edits are reported |
| `place_objects` split refused | it wanted an object whose own model shows | Finds the model below what is given |
| `textSize` above 5, anchors, `create_entity` fields refused with vague words | tight schemas, all or nothing | Read as meant (next section) |
| Agents searched the engine's type files by hand | `engine_reference` knew topics only | Any name (`Mover`, `NavAgent`, `game.transition`) is answered from the types and behaviors themselves |
| Blender: a material "has been removed", a Rig that is no object | stale references in our helpers | Helpers find their things again; a Rig is a real Blender object |
| Paths and ponds from an agent's own tile art turn in steps | only our own drawing had diagonals | Own tile sets get straight diagonal edges, and their edge variants are used |
| A new tile set drew nothing, without a word | the reason stayed in the code | Console, `tilemap_edit` and `tilemap_view` say what is wrong with it |
| Sound programs could not import npm packages | the bundler refused them | Pure JavaScript packages of the project are bundled into the sandbox; their licence is added to the credits |
| Play started without a file written a moment before | the file watcher was behind | Play waits for writes to land |
| Agents wrote their own PNG encoder (5 of 6 builds) | no way to paint a full-color picture | `paint_pictures` |

## Read as meant

Tool input, scenes, effects and UI documents are repaired where only one reading is possible, and the answer says
what was read differently: `"2"` for `2`, one item where a list is wanted, a value a little outside its range, a
known field under a wrong name, a part (`mesh`, `path`, a behavior) given beside `components` instead of in it. An
unknown field is left out and named. What could mean two things is still refused, with the choices.

## Fixed lists that now take the agent's own

| List | Its own | Where a person finds it |
| --- | --- | --- |
| Particle shapes | a picture, or a shader (`glsl`) | effect workbench |
| UI parts and title styles | own CSS on any node and document, own fonts | the document and its settings, still clicked and sized in the paused game |
| Weather | a picture or sheet, with tint, size and fall speed | Look, More |
| Scene changes | a gray picture (dark parts covered first), or a drawing: `game.transition.add(name, draw)` | the transition cards: "My picture", own names kept |
| Sequence screen fades | the same | the track's settings |
| Material, sky, post effects | already took own shaders and passes | unchanged |
| Moods, character parts | presets over fields that were free already | unchanged |

## Every limit found

**Lifted or loosened**

| Limit | Before | Now | What it protected |
| --- | --- | --- | --- |
| Play test steps; one step; all together | 50; 15 s; 15 s | 500; 60 s; 5 min | the wait for an answer |
| Keys in a step, look distance, watched values | 8, 5,000 px, 12 | 32, 100,000 px, 100 | nothing |
| Play check steps, one step | 50, 15 s | 500, 60 s | nothing |
| Answer from the editor | 15 s | 45 s, up to 600 s for long work | an agent not left waiting forever |
| Blender run; script; imports | 600 s; 200 KB; 8 | 1,800 s; 1 MB; 64 | the machine (time limit stays) |
| Pixel script time; size; shared modules | 20 s; 100 KB; 16 | 60 s; 500 KB; 64 | the machine (time limit stays) |
| Pixel operations in a call; points; polygon points | 500; 4,096; 1,024 | 5,000; 65,536; 8,192 | nothing |
| UI text size; own size; position | 0.3 to 5; 0.2 to 5; 50 | 0.05 to 40; 0.05 to 20; 200 | nothing |
| UI children, columns, text, options, actions on a button | 100, 12, 2,000, 40, 8 | 1,000, 200, 50,000, 500, 100 | nothing |
| Effect parts, bursts, chains, colors, curve points | 12, 16, 6, 16, 32 | 64, 500, 64, 256, 500 | nothing; the workbench takes as many by hand |
| Particles of a part | 20,000 | 100,000 | frame rate; the check still says what is heavy |
| Effect sizes, lights, beams, trails | tight ranges | wide ranges | nothing |
| Pixels tall (2.5D look) | 90 to 1,080 | 16 to 2,160 | nothing |
| Behavior choices; events and actions; needed behaviors | 100; 24; 8 | 1,000; 200; 40 | nothing |
| Parameter list rows; fields | 200; 12 | 2,000; 40 | nothing |
| Links of an object | 64 | 500 | nothing |
| 2D background layers; pictures stacked in one | 32; 8 | 200; 64 | nothing |
| Tile map layers | 8 | 32 | nothing |
| Path points | 500 | 5,000 | nothing |
| Sequence tracks; keys | 100; 500 | 500; 5,000 | nothing |
| Input actions | 200 | 1,000 | nothing |
| Sliders; their targets; choices | 64; 24; 12 | 300; 200; 60 | nothing |
| Animator clips of a state; motions in one call; searches | 12; 40; 16 | 64; 200; 200 | nothing |
| Baked clips; touch-up pixels | 64; 4,096 | 200; 65,536 | nothing |
| Rig parts in a call | 100 | 500 | nothing |
| Placed objects: sources, points, areas to avoid, repeats | 20, 500, 300, 500 | 200, 5,000, 3,000, 5,000 | nothing |
| Rows a UI list shows; saved items and inventories | 100; 500 and 200, the rest dropped without a word | 2,000; 5,000 each | nothing |
| Particles of one burst from code | 5,000 | 100,000 | nothing |
| npm packages in a call | 20 | 100 | nothing |
| Message to another conversation; plan | 1,500; 300 | 20,000; 2,000 | nothing |
| Codex: edits of a file; a sub-agent's task; its report | 50; 8,000; 8,000 | 500; 100,000; 40,000 | nothing |
| Board links | 50 | 500 | nothing |

**Kept**

| Limit | Why |
| --- | --- |
| Locks, hand-set fields, permission questions, writes outside the project | the person's work and computer |
| Scripts (pixel, picture, sound) have no network and no disk; they get only project files they name | security |
| Every script has a time and memory limit | an endless loop must end |
| A picture script: 8,192 px a side, 64 pictures, 180 s, 2 GB | graphics cards; memory |
| Packages with native code or install scripts are not run | security; they would not work in a browser either |
| Pixel document: 1,024 px, 256 frames, 64 layers, 255 colors | undo memory, file format. A bigger picture: `paint_pictures` |
| Terrain and material layers 8, color cycles 8 | textures one shader can read |
| Tile map 4,096 cells a side, 255 terrains, 3,840 tiles | file format |
| Colors a particle palette can snap to: 64 | one shader loop per pixel |
| Flash strength and rate | players with photosensitive epilepsy |
| Games run no text as code (`eval`, `new Function`) | the page's security rule, the same in exported games. Code can still be loaded from a file or a blob, so it protects little; packages that need `eval` do not run. **Worth a decision by the owner** |
| Shell commands 8,000 characters (Codex) | Windows' own limit; longer things go in a file |
| Six (Codex) and eight sub-agents at a time | memory of the computer |
| One reference answer 48,000 characters | longer ones were moved to a file and read again in pieces |
| A saved play check 60 s in all | checks run one after another |

## Stepping outside

Tried in scratch projects with real calls, each looked at in pictures. All work.

| Tried | What was missing |
| --- | --- |
| A raymarched world in its own shader | nothing |
| three.js add-ons as own post effects; STL loader from three/addons | nothing |
| A room bigger inside than outside (portal) and verlet cloth | nothing |
| A game drawn on a 2D canvas; work in a web worker | nothing |
| Two players on a split screen, a picture in picture, own render pass | no way in: **`game.onDraw`** |
| A card game that is all UI | own CSS and fonts |
| A hex map | nothing (instanced hexes picked with the mouse) |
| Own particles in GLSL | the shader field |
| A voxel world dug with the mouse | the mouse in play tests; an app test now |
| A rhythm game on its own audio clock | nothing |
| Own physics (cannon-es) on noise terrain (simplex-noise) | nothing |
| Three copies of one scene in another | **`game.addScene`** |
| Petals as weather, an inked picture as scene change | own pictures |

## Tools added

1. **Mouse, view, wait and code steps in `play_game`**, and pictures from anywhere, by name.
2. **`paint_pictures`**: a canvas script paints full-color pictures, many at once, and shows them. The script stays
   beside them. Running it again never replaces a picture the person changed.
3. **`engine_reference` answers any name in the API**, with its types.
4. **`game.preload(names)`** makes effects, objects, pictures and sounds that code will use later ready before they
   are first seen. The lighthouse's agent spent its last half hour on stalls of 0.3 to 2.4 s at first use, and built
   a behavior of its own that keeps one speck of everything on screen.
5. **`game.onDraw`** and **`game.addScene`**. In the paused game an added scene's objects say which scene they are
   from and open it.
6. **Repair with a word about it**, instead of a refused call.

Both providers get the same tools and the tool budget test still passes.

## Two games by fresh agents afterwards

One message each, nothing said afterwards. Kept in `%LOCALAPPDATA%\Foliage\benchmarks\2026-12-22-free-agents\`
("Look here.html" shows the pictures).

| | Six games before | Skerrylight (2D, aimed with the mouse) | Small Enough to Post (fold a paper world) |
| --- | --- | --- | --- |
| Tool calls | 153 to 373, together 1,492 | 258 | 142 |
| Failed | 0 to 14, together 44 | 11 | 12 |
| of these Foliage's fault | 20 (13 in 1,000 calls) | 9 | 3 (together 30 in 1,000) |
| Reference read, characters | 220,000 to 380,000 | 318,000 | 121,000, the least so far |
| Pictures made; stock art | | 106; none | 126; none |
| Time | | 79 min | 50 min |
| Web copy, errors in the browser | | 0 | 0 |

**The number of failures did not go down.** None of the old walls came back, but the new tools brought their own,
and both agents used them a lot. Two games are also too few to compare rates. What failed because of Foliage:

| Failure | Times | Now |
| --- | --- | --- |
| `paint_pictures` could not find pictures whose names the code puts together | 3 | finds them, seen from the project or from the script |
| It refused `../ui/title.png` as a place to save | 1 | saves it, relative to the script |
| `game.state` refused 300 console lines | 1 | up to 1,000 |
| Play test code: the game did not answer, or its code did not load | 3 | loads again when the game is busy; a wait always answers, and says when no frame was drawn |
| `eval` in play test code | 1 | still refused; the message says what to do instead |
| `timeSignature: "3/4"` refused | 2 | **open**: `src/shared/music/format.ts` is the sound work's file |
| A picture of the game could not be captured | 1 | asked for again after a moment |

These fixes came after both games and were tried with real calls, not by another fresh agent. The other 11 failures
were the agents' own: scripts with mistakes, a sound that is not in the library, buttons not on screen yet
(5 times; the answer now lists the buttons that are there).

**How they look.** Both are well above what stock parts would give. Skerrylight: a painted night sea lit by the beam,
its own lettering, a moon that crosses the sky as a clock. Small Enough to Post: a letter on a wooden desk that bends
and folds like paper, the grandchild's crayon drawings on the back completing the grandfather's roads. Only the first
hour of the one and the first two letters of the other were played by script; later waves, upgrades and letters are
known from the agents' own tests. Nobody has heard their sound.

## Still left

1. `timeSignature` as `"3/4"` (sound work's file).
2. `eval` in games: a decision for the owner.
3. Lights that come and go in a 2D scene make sprites rebuild their shader in the middle of the game, a visible
   stall. Skerrylight's agent kept 12 dark lights in reserve instead. `game.preload` does not cover this.
4. A code mistake in one behavior keeps every scene from playing, also scenes that don't use it.
5. Own tile sets drawn with corner pieces (corner16) get no diagonals, and what blocks the player stays square.
6. A saved play check is limited to 60 s in all.
7. Reading: 318,000 characters for Skerrylight is no better than before.

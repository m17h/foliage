# What can't be changed by hand yet

Build plan 4m, M3. A game can look great and still be almost untouchable: a whole level in one
model, enemies built from three.js groups in a behavior, a HUD painted on a canvas, spawn points as
a list of numbers. Agents stay free to build that way. Foliage notices what a person can't reach,
says so in plain words, and makes the fix cheap.

## Rules

- **Evidence, not style.** A finding needs something seen in the running game or measured in the
  scene. How the code is written never counts on its own.
- **A false alarm is worse than a miss.** A game that is fine gets silence. When unsure, say nothing.
- **No genres.** The checks know shapes, movement, texts and places, not shooters or platformers.
- **Never in the way.** Agents get it once, after a test that passed. People get one quiet line.

## What is looked at

| Finding | Evidence | Left alone |
| --- | --- | --- |
| A level in one model | A still model covers half the scene or more and holds at least 6 things that stand apart, and at least as many as the scene has visible objects | 2D scenes, terrain and tile maps, characters, animated or moving models, flat marks (water glints, painted lines), over 400,000 triangles |
| Moving things made in code | A group or object made by a project behavior, not from a reusable object, that draws 4 parts or more and moves | Particles, projectiles, trails, effects; things that stand still (a generated level); four or more from one place in the code that mostly differ (procedural) |
| What an object or the camera holds | The same, attached to an object that already shows something, or to the camera | A look built under an empty object: that object is the thing, and can be clicked |
| Texts on the screen | A canvas on which 3 or more texts stay in place, 2 of them words; or a full-size page built by code with 3 or more separate pieces | Boards, grids and hands of cards (6 or more pieces of one size); lone letters and numbers; UI files; engine UI |
| Places as numbers | A list of 4 or more positions in the code where things really appeared (3 rows or more, and half the list or 6) | Lists no thing stood on, small shapes around the origin |

`src/runtime/reach.ts` watches the game (only in the editor's Play, never in an exported game or a
replay), `src/main/live-numbers/tables.ts` reads the lists, `src/renderer/src/play/reach.ts` measures
the scene and puts it together, and `src/shared/reach.ts` words it once for people and once for agents.

## Who hears it, and when

- **Agents (Claude and Codex)**: at the end of `play_game`'s report, after a start or input that had
  no errors. Each finding has what the person can't do, the file and line, and the most direct fix.
  The same finding is not told again for 30 minutes.
- **The person**: a line under the Objects panel, "Not changeable by hand yet", only when there is
  something. It opens a short list. A level can be split right there; the others write a request into
  the message box, which the person reads and sends. "Fine as it is" hides one for good in this project,
  for agents too.

It looks 4, 20, 60 and 180 seconds into Play, at a pause, after an agent's test, and when a stopped scene changed.

## Making the fix cheap: Split into pieces

One undo step turns a model into objects. The object stays (id, name, code, children) as a group.

- A file with named parts keeps its file: each new object shows one part of it (`model.part`), so
  nothing is copied. Groups in the file become groups.
- A model joined into one mesh is written again beside the original as `<name>-pieces.glb`. What
  touches stays together; the ground is one piece; things that look the same share a number
  ("Piece 4", "Piece 4 (2)"). Undo removes that file again.
- Place, size, materials, painted surface settings and collision are kept. A model that moves or is
  a trigger keeps one body, as a box around all of it.
- It says no, with the reason, for characters, animated models, marks painted by hand, compressed
  models without named parts, copies of reusable objects, and models with over 1,000 parts.

By hand: the button on a model's card, "Split into pieces" in the object menu, the command palette
and the line above. Agents: `place_objects {"arrange": {"ids": ["relay"], "do": "split"}}`.

Blender keeps names already: every object of the script is a named part of the .glb. The Blender
reference now asks for one named object per thing instead of one joined level.

**Designs made in code** need no rebuild: an object file whose root has a collider and a behavior
that builds the look under `entity.object3D`. `game.spawn` or a `Spawner` places it, a person can
click it and tune its card, and the check is quiet about it (`src/shared/objects/guide.ts`).

## Known limits

- The check only sees what the test reached: enemies that wait behind a title are found once the
  game has begun.
- Pieces that touch stay one piece, so a crate against a wall belongs to the wall.
- Pieces of a joined model have plain names until someone renames them.
- Splitting costs draw calls: the 28-piece shooter level went from 309 to 656 per frame (still over
  200 frames a second on the test machine).

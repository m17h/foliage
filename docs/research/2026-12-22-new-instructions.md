# Agents make each game its own thing: the new instructions, tried on real builds

2026-12-22, plan item M2 (BUILD-PLAN 4m). What agents read was rewritten, and six games were built with it
from one message each, through the app's own chat, to see whether the words do anything.

## What changed

**Before:** the text agents get with every message opened with a table of ready-made starts, told them to use the
kits first, and praised speed ("build fast", "look once", "one round"). So different games got the same houses,
wells, barrels and trees, and work stopped at the first picture that ran.

**Now:**

- What the player sees is made for this game. That is said once. Kits, dressed starts and the built-in hero are
  still there and documented, for a quick test or when the user asks.
- Six steps for any game: decide its look, plan the first screen as a picture already under way, give most care to
  what the player looks at most, screens in its own style, judge the wide picture as a critic and fix the weakest
  thing until it holds up, play it.
- "Leave it where a hand can reach it" says how to leave things (objects, object files, UI documents, parameters),
  not how to build them.
- Tool steps for common jobs moved from every message to the topic `making`. The gameplay and effects topics were
  split, so an agent can take the short half.
- `art-direction` is rewritten to suit any style and camera, not one pixel look.
- Tool descriptions and results no longer offer stock parts as the next step. An agent's `tilemap_create` makes an
  undressed map unless it asks with `dress: true`, lists the empty marked places, and says when an exit still needs
  its Teleport. The New tile map dialog and existing projects are unchanged.
- One reference answer stays under 48,000 characters. Longer ones were moved to a file by Claude Code and read
  again in pieces.

| Characters | Before | After |
| --- | ---: | ---: |
| Guide sent with every message | 24,619 | 19,721 |
| All tool definitions | 75,453 | 75,423 |
| `art-direction` | 12,055 | 9,195 |
| `gameplay` | 35,475 | 9,594 (+ `gameplay-behaviors` 15,699, `game-rules` 10,698) |
| `effects` | 30,202 | 15,924 (+ `effects-fields` 14,603) |
| `making` (new) | | 6,004 |

## The builds

claude-opus-5-6, effort high, connectors off, one at a time, 90 minute limit. `scripts/game-builds.mjs` runs them.
Farm, castle and shooter use the prompts of earlier rounds; submarine and storm are new and unlike any example in
the guide. "Stock" counts references to kit parts, the built-in hero and the one-line model builders in the project.

| Build | Minutes | Tool calls (failed) | Reference read | Pictures looked at | Stock | Objects in the scene |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| farm-1 | 24.8 | 153 (0) | 226,938 | 60 | 0 | 739 |
| castle-1 | 38.6 | 260 (14) | 324,895 | 169 | 0 | 364 |
| shooter-1 | 60.9 | 373 (9) | 381,502 | 151 | 0 | 295 |
| submarine-1 | 40.9 | 210 (5) | 220,350 | 78 | 0 | 287 |
| storm-1 | 37.8 | 189 (8) | 290,595 | 114 | 0 | 61 |
| castle-2 | 51.8 | 307 (8) | 351,658 | 183 | 0 | 351 |

All six finished by themselves, start with their own title, and ran without a browser error. I played each web copy
with real key and mouse events at 1600 x 900 for a minute or two; none was played to its end by me.

**My verdict on each**

- **farm-1, "Persimmon Hollow".** As good as the best earlier farm. Own cottage, tree, title lettering and goal.
  Weak: paths and pond turn in square steps; the meadow in the east is thin.
- **castle-1, "Rustleaf Keep".** A real place, but noisy paving, even light, and a pale knight on pale stone. Built
  again as castle-2.
- **castle-2, "Harvesthold".** Clearly better on exactly those points, and level with the best earlier one. Weak:
  goblins are small and the dark ones get lost in the grass.
- **shooter-1, "Deadline".** The place, guns, hands and robots look like a released game. Weak: the corner map is a
  third of the screen's height and the numbers are too large; dark robots are hard to see far away.
- **submarine-1, "What the Water Kept".** The best of the six. Painted, moody, its own story; aiming and pulling
  things loose with the arm works. Weak: the deep part is dark; a lamp post can stand in front of the submarine.
- **storm-1, "A Slight Chance of Me".** Charming and strange, as asked. One visible bug: near the dish's edge the
  water being drunk is drawn under the dish.

Pictures, web copies, transcripts and projects: `%LOCALAPPDATA%\Foliage\benchmarks\2026-12-22-new-instructions`
("Look here.html" shows them all).

### What was learned and changed along the way

| Seen in | Cause | Change |
| --- | --- | --- |
| castle-1, shooter-1: hero or enemy lost against what is behind it | the advice said "check in grayscale", which no tool does | check a 400 px picture taken in the action; calm the ground |
| shooter-1: HUD too large | "large enough to read", with no upper end | rough sizes: text 2-3% of the height, the main number 5%, a map a fifth |
| castle-1, shooter-1, submarine-1: a long shell command refused, minutes of writing lost | Windows' limit | tool note: long files with the Write tool |
| castle-1: an object with parts but no `preset` refused | needless rule | it is now an empty object |
| shooter-1: a click on a title button hid the mouse, so the menu could not be used | game code behind the title catches the mouse | title, win and game-over cards keep the mouse (engine fix, all games) |

castle-2 is the only build made after all of these, and one rebuild is weak evidence: runs of the same prompt differ
anyway. The HUD sizes and enemy contrast were not tried again on a shooter.

Not every build had the same instructions: farm-1, castle-1 and shooter-1 had the first version, submarine-1 and
storm-1 parts of the later changes.

## Still weaker than it should be

- **Reading did not go down.** 220,000 to 380,000 characters per game, against 133,000 to 284,000 in earlier rounds.
  Agents ask for most topics in the first minutes in spite of the advice. Every one of
  these builds was summarized on the way, one to three times, and topics were read again after it. Saying why helped little. What would help: shorter music and
  effects topics, and answers that give the part needed for the step at hand.
- **Nobody hears the sound.** Agents measure it and say so. All six games have music; its quality is unknown.
- **Some looks are still made in code:** the shooter's map, hit marks and tracers, the storm's rain, puddles and
  speech bubbles. They can't be clicked.
- **Autumn, pumpkins and lanterns** turn up in both castles and the farm. The castle prompt asks for autumn; the farm
  prompt does not. Worth watching for a new house style.

## Engine gaps found, not fixed

1. `play_game` input can't move a mouse pointer, so an agent can't test a game aimed with the mouse. The submarine's
   agent had to say so.
2. After an agent rewrites the scene while the game runs, an object can be reported to it as "moved by the user".
   The submarine's agent spent time on, and apologized for, a move nobody made.
3. "The paused camera did not reach the requested view" failed seven looks across three 3D builds.
4. Copying shared motions reported "did not pick them up in time" for a new character in castle-1 and had to be repeated.
5. Most builds searched the engine's type files by hand to learn what `Mover`, `NavAgent` or the GameRules API
   offer. `engine_reference` could answer from those files.
6. Tile paths and ponds an agent draws itself still turn in steps; soft diagonal edges take art few agents make.

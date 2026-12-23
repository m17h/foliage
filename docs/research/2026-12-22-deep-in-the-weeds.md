# Deep in the weeds: what a developer can change by hand (M10)

2026-12-22, for BUILD-PLAN 4m M10. Design: `docs/design/2026-12-22-deep-edits.md`. Pictures:
`%LOCALAPPDATA%\Foliage\benchmarks\2026-12-22-deep-edits\Look here.html`.

## In short

1. **56 changes** a developer would want while play-testing, in seven games agents made, tried from "pause and click it".
   Before: 19 were easy, 16 clumsy or hidden, 21 not possible. Now: 51, 3 and 2. Eight were changed for real in these games,
   one more in a small test game; for the other 45 the control was found with the right value, not used.
2. **The worst gaps were not missing settings but dead ends.** Clicking the submarine gave a hull with nothing to change;
   its speed was two levels up. Clicking an enemy, a speech bubble or a hint gave "made by the game's code" and no more.
3. **Words were the most wanted and least possible.** In these games most of what a player reads is written in code or
   in an object's settings. All of it can now be clicked and retyped.
4. **Still not possible:** things code builds from raw shapes, when something happens (conditions), and the timing of motion
   that code writes frame by frame as a formula.

## How it was tried

Copies of three of the games fresh agents made on 2026-12-22 were used: a first-person shooter, a 2D pixel farm and a
pixel-look 3D castle. Then all four demos: What the Water Kept (2D painted), A Slight Chance of Me (3D),
Kitepost (2D platformer) and Tidechime (3D). Each was played in the running editor, paused, and clicked with real mouse events.

How far each was checked is in the last column:

- **E** edited: the value was changed in the app and seen in the game.
- **T** the same path is edited by the UI test "Deep edits" on a small game, and the control was seen in this game.
- **R** reached: the control was found and seen with the right value, not changed in this game.

The "before" column was tried in the app for the two new demos and the shooter; for the farm, the castle, Kitepost and Tidechime it
is read from what the same kind of click did there.

"Steps" counts from the paused game: clicks and typing one value. "Newcomer" is a judgment by the agent that did the work, not a test with
people. Nobody who had not seen the code has tried this yet.

## The list

Yes = done from the click. Hard = possible, but hidden or clumsy. No = only by editing code or asking the AI.

### What the Water Kept (2D)

| # | Change | Before | Now | Steps | Newcomer | Checked |
|---|---|---|---|---|---|---|
| 1 | Move or size a house | Yes | Yes | 2 | Yes | R |
| 2 | Make the submarine bigger | Hard: the click took the hull alone | Yes | 2 | Yes | E |
| 3 | Make her faster | Hard: hull, then find the parent in Objects | Yes, first click | 2 | Yes | R |
| 4 | Stronger or slower claw | Hard: the click took a finger | Yes | 2 | Yes | R |
| 5 | Swap or tint the hull picture | Yes | Yes, second click | 3 | Yes | R |
| 6 | Turn the crane | Yes | Yes, second click | 3 | Yes | R |
| 7 | How much she bobs and tilts | Hard: "K", "Sin 2" in one long list | Yes: "Tilt lowest", groups, search | 3 | Mostly | R |
| 8 | Loudness of a bump | Hard | Yes: "Bump sound volume" | 3 | Yes | R |
| 9 | Reword "Steer with WASD." | No | Yes, `{key}` stays | 2 | Yes | E |
| 10 | Reword "At the surface" | No | Yes | 2 | Yes | R |
| 11 | Look and place of the tip panel | Hard: the panel went blank when picked | Yes | 2 | Yes | R |
| 12 | Letters on the keepsakes | Yes | Yes | 2 | Yes | R |
| 13 | Another jellyfish or air bottle | Yes | Yes | 1 | Yes | R |
| 14 | How many fish are in a shoal | Hard: the fish led to its code only | Yes: "Select Shoal of fish" | 3 | Mostly | R |
| 15 | How long the dawn takes | Hard | Hard: "Dawn quickness", under the rules object | 4 | No | R |
| 16 | When the deep music starts | No | No: a condition in code | – | – | – |

### A Slight Chance of Me (3D)

| # | Change | Before | Now | Steps | Newcomer | Checked |
|---|---|---|---|---|---|---|
| 17 | Speed and size of the storm | Yes | Yes | 2 | Yes | R |
| 18 | Color of the cloud and the rain | Yes | Yes | 2 | Yes | R |
| 19 | What a villager says, from its bubble | No: the click took a layer as big as the view | Yes | 2 | Yes | E |
| 20 | Retype in the bubble itself | No | Yes, double-click | 2 | Yes | E |
| 21 | Colors of all speech bubbles | No | Yes | 2 | Yes | E |
| 22 | A wish on the yellow note | No | Yes: a setting of The Great Battery | 2 | Yes | R |
| 23 | Look of the yellow note | Hard: blank when picked | Yes | 2 | Yes | R |
| 24 | Click a small villager without aiming | No: a few pixels off picked nothing | Yes | 1 | Yes | E |
| 25 | The cat and the fan | No: the click picked nothing | Yes | 2 | Yes | R |
| 26 | Lamp flicker | Hard: unnamed numbers | Yes: "F sway speed" and others, with a search | 3 | No | R |
| 27 | Move or copy a house | Yes | Yes | 2 | Yes | R |
| 28 | Shape of the bubble (corners, padding) | No | No: only its colors | – | – | – |

### Shooter (3D, first person)

| # | Change | Before | Now | Steps | Newcomer | Checked |
|---|---|---|---|---|---|---|
| 29 | Health and speed of an enemy in view | No: "made by the game's code" | Yes, all of that kind | 2 | Yes | E |
| 30 | Color or size of that enemy | No | Yes | 2 | Yes | T |
| 31 | Recoil and fire rate of the gun in hand | No: the gun could not be clicked | Yes | 2 | Yes | R |
| 32 | An oil drum behind the dark edge of the screen | No: the shade took the click | Yes | 1 | Yes | R |
| 33 | Numbers of a difficulty | No: in a file the behavior uses | Yes: "Presets", 24 values | 4 | Mostly | R |
| 34 | Medal words and the announcer's call | No | Yes | 2 | Yes | R |
| 35 | Look and place of the ammo counter | Hard: blank when picked | Yes | 2 | Yes | R |
| 36 | Look of the crosshair | Yes | Yes | 2 | Yes | R |
| 37 | Where enemies come in | Yes | Yes | 2 | Yes | R |
| 38 | Muzzle flash | Yes | Yes, in the effect | 3 | Mostly | R |

### Farm (2D pixel art)

| # | Change | Before | Now | Steps | Newcomer | Checked |
|---|---|---|---|---|---|---|
| 39 | Walking speed | Yes | Yes | 2 | Yes | R |
| 40 | How fast a crop grows | Yes | Yes, for all of its kind | 2 | Yes | R |
| 41 | The hint at the top | No | Yes, first click | 2 | Yes | R |
| 42 | "Not enough coins" and other messages | Hard: only in the code list | Yes: click it, or search | 2 | Yes | R |
| 43 | How the watering animation eases | Hard: type a curve's name | Yes: pick a picture of it | 4 | Mostly | R |
| 44 | Paint the path | Hard | Hard: the ground is picked in Objects | 3 | No | R |

### Castle (3D, pixel look)

| # | Change | Before | Now | Steps | Newcomer | Checked |
|---|---|---|---|---|---|---|
| 45 | The knight's speed and jump | Yes | Yes | 2 | Yes | R |
| 46 | "Goblins at the gate!" | No | Yes: a setting of The siege | 2 | Yes | R |
| 47 | "Wave 1/5" | No | Yes, `{wave}` stays | 2 | Yes | R |
| 48 | Move a pumpkin off the wagon | Yes | Yes | 1 | Yes | R |
| 49 | How long a wave's banner shows | Hard | Hard: "Seconds (line)", four of them | 4 | No | R |
| 50 | A banner's look | Yes | Yes | 2 | Yes | R |

### Kitepost and Tidechime

| # | Change | Before | Now | Steps | Newcomer | Checked |
|---|---|---|---|---|---|---|
| 51 | Pip's jump | Yes | Yes | 2 | Yes | R |
| 52 | Move an island, a stamp or a flag | Yes | Yes | 1 | Yes | R |
| 53 | "Stamps 0 / 11" | No | Yes, the word (one word that code adds a number to) | 2 | Yes | R |
| 54 | "Sun bell ↑ then ←" | No | Yes | 2 | Yes | R |
| 55 | Look of the drums | Yes | Yes | 2 | Yes | R |

### Anywhere

| # | Change | Before | Now | Steps | Newcomer | Checked |
|---|---|---|---|---|---|---|
| 56 | See the change against how it was | Hard: undo and redo | Yes: hold Compare | 1 | Yes | E |


## Does it stay?

- **Stop and Play again, reload, reopen the project:** yes. Tried with a bubble color: Stop, window reloaded, project opened again,
  played, still there. The UI test checks words after Stop. Everything is written to the project's own files.
- **An agent edits the same file later:** the change is in the code like any other line, and the agent is told what the person changed.
  A write by hand never overwrites newer code: the value is found again by its place and its old value, or refused with a reason
  (unit tests). Whether agents really leave such values alone was not tried with a live agent in this round.
- **Undo:** one step per change, in the same Ctrl+Z as the scene.

## What was fixed

1. The first click means the whole thing, the next one the part; a path up and a list of parts in the inspector.
2. Things the game made show the settings of their original, and those already made follow.
3. Words on the screen, from code or from settings, are found by clicking and retyped in place.
4. Values in code: plain names, groups, search, the author's comments as help, easing curves as pictures, and the files a behavior uses.
5. Colors in the CSS of game code, next to the thing they color.
6. Compare: hold to see it as it was at Play.
7. Clicks: shades over the view let clicks through, small and thin things are caught a few pixels off, a gun held by the camera can be
   clicked, the handles no longer hide the part under them, a wrapper with no size is outlined around what is in it.
8. HUD parts drawn by code no longer go blank when picked. The Undo buttons also cover values in code and UI files.

**Found on the way:** in A Slight Chance of Me nobody spoke any more once the game had started over (Try again, or Play with a saved game).
Fixed in the demo.

## Still not possible, and why

- **When something happens.** "The deep music starts below 40 m" is a condition. A number in it can be changed; the rule can't.
- **Look of code-made UI beyond colors**: corners, sizes and spacing are lengths in CSS. Same method as colors, not built.
- **Things built from raw shapes in code** have no original to open. The maker and its code values are offered.
- **Motion written as a formula** ("sin of time"): its speed and amount are values, but there is no timeline for it. Clips, sequences and tweens
  do have one.
- **Compare** leaves out terrain and tile strokes, sliders, and originals of reusable objects.
- **Names are only as good as the code.** "F sway speed 2" is honest, but nobody will guess that it is lamp flicker.

## Next, in order

1. **Let a few people who never saw the code try the list.** Every "newcomer" above is an agent's guess.
2. Lengths in CSS (corners, padding, text size) beside the colors.
3. Show what a value does: hover a value in code and the thing it moves lights up. This answers bad names better than more naming rules.
4. All words of a game in one searchable list, for proofreading and translation.
5. Turn a thing built in code into a reusable object with one click, through the AI.
6. Paint the ground straight from the paused game: clicking a tile map should offer its brush.

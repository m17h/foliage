# Deep edits: change what an agent built, by hand (M10)

2026-12-22. The owner: agents "can create amazing assets and levels and games now"; a developer should be able
to "make manual changes and get deep in the weeds of the creative process". The rule kept throughout: **never limit what
an agent may build so that it stays editable; make the editor understand what agents build.**

What was tried, before and after: `docs/research/2026-12-22-deep-in-the-weeds.md`. Builds on
`2026-12-08-pause-edit.md` and `2026-12-08-live-numbers.md`.

## What a person does

1. **Clicks a thing and gets the whole of it.** A submarine is fourteen sprites under one object, and its speed is on that
   object. The first click selects the whole, the second goes to the part under the pointer. "The Dunnock › Body" in the
   inspector goes back up, "14 parts" goes down.
2. **Clicks something the game made** (an enemy, a bullet) and gets the settings of the reusable object it is made from.
   A change is for every one of them, those already in the game too.
3. **Clicks words on the screen** and retypes them, wherever they are written: a UI file, game code, or a setting of an
   object ("Line 4 of Bean"). What the game fills in shows as `{lamps}` and can be moved or left out.
4. **Clicks a speech bubble** and changes its colors, which are CSS in the code.
5. **Looks under More › "Values in its code"**: named groups (Every frame, When it starts, Words, Colors on the screen), a search,
   the comment the author wrote as help, easing curves picked from pictures, and the files the behavior uses.
6. **Holds Compare** to see the game as it was when Play was pressed.

All of it writes to the project's own files, one undo step each. "View in code" opens the right line.

## How it works

- **Whole first** (`src/renderer/src/world/structure.ts`): the whole is the nearest object that game code or physics treats as one
  thing. A folder ("The city"), or a set of things with lives of their own, is never the whole. A quick click on the
  handles counts as a click on what is under them, since they sit exactly where the second click lands.
- **Made while playing**: the runtime knows which `.object.json` a thing came from (`madeBy.template`). The inspector shows that
  file's cards; the running copies follow (`src/runtime/follow-original.ts`), except what the game itself changed on them.
- **Words** (`src/main/live-numbers/words.ts`): a string counts when it reads like language where it stands, never by a list of
  names. Ids, paths, styles, shaders and developer messages are left out. A template becomes one pattern with named holes. The
  game reports the words under the pointer (`UiHit.said`); the editor matches them against code and settings.
- **Colors** (`src/main/live-numbers/styles.ts`): each hex color in CSS inside a string is a value with its property and selector. The game
  reports the classes under the pointer (`UiHit.classes`), so only the rules about that thing are shown. A change is written to
  the code, and the style sheet on the page is changed as well, so it shows in a paused game.
- **Writing back** is the live-numbers way: exactly the literal, found again by its anchor and its old value. A file an agent
  changed meanwhile is never overwritten; when the value is gone, the person is told.
- **Compare** (`src/renderer/src/play/edit/compare.ts`) only talks to the game view: poses, settings, code values and words since Play. No
  file, no undo step. Continue, Stop and a lost pointer all end it.

## Decisions

- **Defaults, not bans.** Agents get one added sentence: words and colors can be clicked, and a comment becomes help.
- **Numbers keep their anchors.** Words, colors and curves have kinds of their own (`@w`, `@s`, `@e`), so sliders people already made on a
  number keep working.
- **A color inside CSS that is already shown as one whole text** is written, but shows at the next start.
- **Agents' route:** the same files. Every change by hand is in the note an agent gets with the next message.

## Known limits

- Only literal colors: `#fff`, not `rgb()`, names or colors that are computed.
- Compare leaves out strokes on terrain and tiles, sliders, and files of reusable objects.
- Things code builds directly from three.js shapes have no original: the editor offers the maker and its code values.

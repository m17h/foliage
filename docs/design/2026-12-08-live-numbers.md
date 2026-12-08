# Live numbers: the values in the code as hand controls

Written 2026-12-08, branch `wt/live-numbers`.

## Owner's idea
"Couldn't the slider actually affect the values in the code itself? So the slider isn't just a
suggestion for Claude to do work but rather an actual controller for users to adjust things in the
code directly." And: "the option to type in values as well … Boolean toggles or whatever else makes
sense." The owner is not a programmer: numbers Claude writes straight into code (`const JUMP_POWER = 7`,
`{ speed: 4.5 }`, `'#ff8800'`, `game.after(1.5, …)`, `new Vector3(0, 2, 0)`) could only be changed by
asking Claude. Now they are controls, live in Play and in the paused game, written back into the file.

## What it is
- **Found by a real parser** (`src/main/live-numbers/scan.ts`, Babel's parser with TypeScript and JSX,
  bundled into the main process; `@babel/parser` and `@babel/types` are now explicit dev dependencies,
  they were already installed). Numbers, colors (`'#rgb'`, `'#rrggbb'`, `'#rrggbbaa'`, `'rgb(…)'`, `0xrrggbb`
  where a color is meant), switches in settings places (a `const`, an object field, a default), short
  visible texts (`title: 'Level 1'`, `.textContent = 'Game over'`, `game.ui.message('…')`) and vectors
  (`new Vector3(0, 2, 0)`, `position.set(…)`, `{ x, y, z }`).
- **Named from context**: the const, property, default, class field or assignment target
  (`JUMP_POWER` → "Jump power", `maxHP` → "Max HP"), known calls (`after` → "Delay (after)", `setTimeout`
  → "Delay (setTimeout)" in ms, `clamp` → "Lowest"/"Highest", `degToRad(50)` → the setting's name in °),
  thresholds (`position.y < -30` → "Position Y limit"). Two of the same name are told apart by what they
  belong to ("Player speed", "Enemy speed"), then by number.
- **Left out**: the behavior's declared `params` (and its `name`, `needs`…), array indexes, 0/1/-1/2 and
  unit conversions in arithmetic, equality comparisons, `case` labels, loop headers, state (`let timer = 0`,
  `collected = true`), formatting calls (`toFixed(2)`), epsilons (`1e-6`), enums, types, imports, strings
  that are ids or keys, comments. Less obvious numbers (a factor in a formula, a threshold, a returned
  value) are `minor`: listed under More.
- **Ranges** from size, decimals and name (`inferRange`): ratios 0–1, angles in °, counts in whole steps,
  milliseconds; vectors share one symmetric range. A number keeps the range it was first shown with for
  the session (the scale never jumps after a write); typing past an end is allowed and widens it.

## Ids and anchors
`<file>#<anchor>`; the anchor is the path of named things around the value (declarations, properties,
methods, calls: `default.defineBehavior().setup.update.wobble`), a kind letter and the order among values of
that kind under that path (`@n0`). Edits elsewhere in the file keep it (tested). Every write checks the
literal still has the value the editor saw; if Claude changed the code and the anchor moved, the value is
found by kind, behavior, value and name (label or the anchor's last part) only when exactly one place
matches. Otherwise nothing is written and the user is told why ("“Jump power” is 12 in the code now (it
was changed meanwhile), so it was left as it is.").

## Live in Play, no restart
- The editor's Play build (`main/game/builder.ts`) adds an esbuild plugin (`main/live-numbers/transform.ts`)
  for project code files: each live literal becomes `__flv(slot, <literal>)`, a read from the game's live
  table (`src/runtime/live.ts`, installed by the Play entry before project code loads). The literal stays as
  the fallback. Lines never move (the helper goes after the last line) and an inline source map points
  every token back at the file, so errors and stack traces show the code as it is on disk (tested with
  esbuild's real output).
- **Exported games are untouched**: `main/export` never adds the plugin and its entry never loads the
  table (tested). Without the table the transformed code reads its literals anyway.
- Module-level names (`const SPEED = 2` → `let   SPEED`, same length; `CONFIG.speed`; a module-level
  `new Vector3(…)`'s x/y/z; `new Color(…)`'s `.set`) are assigned in place, so every reader (other modules'
  imports too) follows at once ("binding").
- Values read inside functions follow for future reads. The table notes when each value was last read
  (`livePhase`: during a behavior's `setup`/`start` or before the first frame is "start", in a frame is
  "live"). After a change the game answers `live-value-applied`; a value used only when things start shows
  "Used when Hero starts · Start it again" (`restart-behaviors`, the same restart the paused game uses,
  `SceneWorld.restartBehaviors`) or "Used when the game starts · Restart game".
- **No restart after the write**: the build that follows a write differs only in that literal. Each Play
  build carries `live` (`LiveBuildInfo`: a hash of the bundle with every live value blanked, each file's
  hash, the values). When the new build has the running one's shape and every changed value is one the
  editor already gave the game, the controller keeps the game running (also paused, with no "Game code
  changed") and skips re-reading behaviors. Any other change (Claude's) restarts as before.
- The editor sends a value only when the running game has that file's code as the editor sees it (the
  file's hash, or a hash the editor's own writes made since); otherwise the row says "The game runs older
  code of this file · Restart game".

## Written back, undoable, told to Claude
- Release of a drag, a typed value, a switch, a color: `live:write` in the main process changes exactly
  that literal (quotes, hex case, short hex, `0x`, `rgb()` and line endings kept; float noise rounded;
  `a-(-2)` where a minus would join), reads the result again (it must parse and have the new value at the
  same place), and writes through the project's write path, so it is an editor write (tracked for "Undo
  Claude's changes" and the lock guards). Writes to a file wait for each other.
- One undo step per gesture in the world's Ctrl+Z (`addWorldHistory('live-numbers')`); undo writes the old
  literal back (with the same checks) and gives the game the old value. Steps appear in
  `turn-edits.editorSteps`, so a reply's conflict detection sees the user's file.
- Claude's next message carries `Jump power in behaviors/Hero.ts:4 (a value written in the code, changed
  by hand; keep it): 7 → 9.5` in `changedByUserSinceYourLastReply` (`hand-edits.ts liveLines`), also for
  changes made through a Tuning slider. The core guide (`agent-core.ts`) says values left in code are hand
  controls too, to keep them plain named literals and keep the user's values; declared parameters remain
  the first choice for tunable values.

## Where people see them
- **Behavior card, "Numbers in its code"** (`live-numbers/CodeNumbers.tsx`): the values of the behavior's
  file (its own and the file's top-level ones) after its settings, with the same controls (slider with a
  typeable value, switch, color, text field, x/y/z row), a quiet `</>` mark (hover: file:line and the line
  of code; click: View in code) and "View in code". The first six show; the rest and the minor ones go in
  the card's one More. Right-click: "Make a slider for this".
- **Code view** (`panels/code`, still read only otherwise): live values are tinted with an underline; drag
  one left or right to change it (Shift faster, Alt finer), click it for a small editor (the control, the
  line of code, the note, "Make a slider for this"). Colors show a swatch. Tokens only show where the scan
  matches the text on screen; for the moment after a write, when the scan is newer than the text, the last
  matching scan keeps them in place and an open editor stays open.
- **Tuning**: "Make a slider for this" adds a control whose target is `on: "code:<file>"`, `field:
  "<anchor>"` (numbers: a number slider with the value's range; switches: a switch; colors: a color
  control or hue/brightness sliders). While dragging, the game takes the value; on release the file is
  written (the slider's step is the undo step, so the code value has no step of its own); the game reads
  sliders' code targets through the editor only.

## Messages and formats (for merging)
- Editor → game (`LiveHostMessage` in `src/shared/play.ts`): `set-live-value {id, value, report?}`,
  `restart-behaviors {names}`.
- Game → editor (`LiveGameMessage`): `live-value-applied {id, reads: 'binding'|'live'|'start'|'unread',
  behaviors}`, `behaviors-restarted {names, restarted, failed}`; validated in
  `renderer/src/play/protocol.ts`.
- IPC: `live:scan(path) → LiveScan | null`, `live:write(LiveWriteRequest) → LiveWriteResult`.
- Build info: `GameBuildInfo.live?: LiveBuildInfo` (`shape`, `files`, `values`).
- Slider target: `{ "on": "code:<file>", "field": "<anchor>" }` (`parseOn` kind `code`; `TargetKind` `code`;
  `SliderContext.code(file, anchor)`). The anchor as Live numbers names it, e.g.
  `{ "on": "code:behaviors/Hero.ts", "field": "JUMP_POWER@n0" }`. Existing `sliders.json` files are unchanged.

## Limits
- A value captured once in a closure that is not a behavior's setup (a helper module's own state, a
  material made once in `game.ts`) changes for future reads only; the row says so and offers a game
  restart. Derived module-level values (`const JUMP_V = Math.sqrt(2 * G * H)`) are computed once.
- Anchors move when Claude adds a value of the same kind earlier under the same named path (an extra
  number in the same formula); a write then finds the value by name or refuses. A Tuning slider made from
  a code value whose anchor changed says "has no value … (the code changed)"; make it again from the value.
- Text values are not sliders (Tuning has no text kind yet); vectors of four parts show as separate rows.
- Only files the game bundles are live in Play (a file the game does not import still writes back).
- Values in files Claude has open in its own editor outside Foliage are written like any editor write.

## Tests
`src/main/live-numbers/live-numbers.test.ts` (finding and naming on realistic code, tricky cases, anchors
surviving edits, write-back formatting and refusals, the transform bundled by esbuild, source maps,
shapes, exports untouched), `src/renderer/src/live-numbers/store.test.ts` (drag → game → file → undo,
stale games, values-only rebuilds, the code slider target, protocol validation), `src/runtime/live.test.ts`
(start-time vs play-time reads, restart picks up the value, bindings), UI scenario "Live numbers" in
`scripts/ui-tests/scenarios.mjs` (a real drag in the inspector while playing, the game changes, the file
changes, the game is not restarted, Ctrl+Z restores both).

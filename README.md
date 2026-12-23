# Foliage

An AI-first game engine and editor. You describe what you want to a coding
agent; it builds the game in your project folder while you watch and adjust
the world in a live viewport (3D or 2D), press Play to run it right there,
and tune its mechanics with sliders instead of code.

Choose **Claude** or **Codex** beside the model in chat. You only need the one
you want to use. Claude uses your installed, signed-in Claude Code. Codex support
is experimental and works through Foliage’s own tools. Both can build scenes, write
game code, play-test, search the web, run commands, add packages, use connected
services and start sub-agents, with the same approvals and Undo.

To connect Codex, install the [Codex CLI](https://developers.openai.com/codex/cli/).
Open **Settings → AI accounts**, choose **Check accounts**, then **Sign in with ChatGPT**.
Complete sign-in in your browser. Codex keeps a separate profile for Foliage so your
terminal sign-in and custom instructions stay separate. Use **Check editor tools** to
test compatibility without sending a prompt or game files. Foliage never falls back
to API key billing.

Switch between replies once the queue is empty. You can preview and include recent
messages or start fresh. Your conversation stays visible either way. Switching sends
nothing. The next message includes the editor context and any history you chose to
share. Foliage remembers each provider’s model and reasoning settings.
Developers can [check sign-in and run a disposable switching test](src/main/agent/README.md#live-subscription-checks).

## Installing

Get the Windows installer from the [latest release](https://github.com/m17h/foliage/releases/latest)
and follow [Installing Foliage](docs/INSTALL.md). Foliage looks for a new version each time it
opens; download and install it in **Settings → Updates**. There is no Mac download yet.

## Running from the source

```sh
npm install
npm run dev        # start the editor with hot reload
```

### Deliver the mail in Kitepost

Choose **Kitepost** on Welcome or in **File → Open demo**. Foliage opens your own
editable copy. Press **Play**, then **Start**. Head right with the arrows or A and D. Press
**Space** to jump, then press it again in the air for a longer crossing. Land
beside the red mailboxes to deliver the three letters. Each delivery on the
way to the lighthouse sets a checkpoint. The eleven gold stamps are optional.
Open Play checks for an editable trip to the orchard.

### Call the ferry in Tidechime

Choose **Tidechime** on Welcome. Walk the bridges with **WASD** or the arrow
keys and press **E** at each island bell. The order you visit the islands
becomes your song. Back at the harbor, play the three drums in the same order
to bring the ferry home. Each new bell saves your progress. Try the west
bridge route in Play checks.

### Set the art direction

Choose **View → Art direction**. Give the game a pixel style and describe its
proportions, lighting, architecture, outlines, textures, environment, interface
and animation. Use **Changes** to review your edits before saving. Both chat
providers receive the saved guide for the project or experiment they work in.
The notes guide future work. They do not automatically repaint existing assets.

**Check art** compares a pixel document against measurable style choices. You
can override the default for a particular picture. Open **View → Game palette**
to adjust colors. Foliage keeps your guide in `art/game.artdirection.json`
and leaves it out of exported games.

For an angled 3D view, select the camera's **AngleCamera** settings. Under **Level edges**, turn on
**Favor the level interior** and set the world's X and Z edges to keep more of the level on screen.
Check a corner at two window sizes. The camera favors keeping the character
visible when the level is smaller than the view. Perspective bounds are approximate.

### Make progress easy to read

Select the object with **Hud**. Turn on **Show names** to distinguish counters
like Letters and Delivered. Turn off **Show totals** if the player spends or
hands over items. Both settings carry across when you make the HUD your own.
The Counters widget lets you change them again. On **GameRules**, set **Lives
picture** to a small image in your project or a built-in icon like `gem`.
Leave it blank to keep the original character.

### Add a package

Game code can use npm packages that run in a browser. Ask the AI for one, or choose
**File → Packages…**, type its name and press **Add**. You don't need Node or npm.
Packages come from the public npm library and land in the game's own `package.json` and
`node_modules`, so `npm install` works on the same folder. Their install scripts never
run. Foliage downloads only what you agreed to on this computer: for a game from someone
else, choose **Download missing** in the same window.

### Review an AI reply

Choose **Review changes** under a completed Claude or Codex reply that changed files.
Select a scene to see which objects were added, removed or edited. **Before** and
**After** show what happened during the reply. If you changed the same property
afterward, **Current** shows its value now. **Refresh** checks again. A warning
identifies files that may also include other edits made during the reply.

With Play stopped and the scene open in the main project, choose **Show in World**
to select an object or **Show former location** to see where a removed object was.
Follow **Related changes** from a scene to a changed sprite sheet and its PNG.
Small PNGs and short code excerpts appear right in the review.

Open **World views** when available to compare pictures of the scene. Check
**Reject** for the properties you want to put back. Choose **Preview changes**
and confirm. Unchecked changes stay in place. Editor Undo restores the selected
properties together. This is available for independent values on existing
objects in the open, stopped scene. Later edits, mixed ownership, hierarchy,
file references and object creation or removal can prevent selection. Refresh
after a new edit. The separate **Undo** button under the reply restores whole
files and can replace later edits.

For a reply with clear ownership and no later edits to its files, **Choose
objects and files in a copy** prepares an experiment with that reply backed
out. Your game stays open. Check the specific changes to bring back into it.
Review removals carefully. Run the part of the game that uses the changed files
first. The review and removal screens flag files loaded in the last Play session,
even when code chose the path at runtime. This list is temporary and limited.
An unmarked file can still be needed on another route or after a different choice.
The optional AI follow-up is off by default. You can undo the selection as a group.

Expand the small usage line under a reply to check the model, tool attempts,
failed calls and provider-reported token counts. When available, the cache read
and write counts are part of the input total. A repeated call to a failed tool
may be trying a different operation. Cost estimates are not subscription charges.

### Open an earlier version

From the main game choose **File → Project history**. **Save version** records
the current files. If nothing changed, Foliage reuses the most recent version.
Select a version to see its time, changes and a World thumbnail when available.
**Open as experiment** makes a separate copy from the saved files. Try it,
then open the **Experiments** menu beside the copy’s name. Choose **Bring
into my game** to compare the two versions and uncheck anything you want
to leave alone. **Include related changes** can bring a parent, sprite sheet
or image along with an object. It also follows named behaviors, local imports
and direct file calls such as `game.url('art/coin.png')`. Resolve conflicts
individually. Check computed paths and script aliases in Play. The optional AI check is off by default for
copies made from history. You can always return to the current game.

If either version changes after the comparison, open the comparison again.
Undo restores the group. If you edited the same file after bringing it in,
recover from history again to keep your later work.

These local versions are tied to the project folder. The default retention
is 40 recent versions with a 2 GB content budget, subject to experiment pins
and minimum retention. A version with missing or oversized files cannot make
a complete experiment. Keep a separate project backup.

### Find a slow frame

During Play, click the frame rate and read the advice. **Compare quality**
shows the same camera at two quality levels when a lower level is available.
The samples measure redraw cost, including readback. They cannot predict the
speed of game logic or HTML. Cancel to leave the setting alone, or choose the
new quality for next Play. You can undo it. **Ask AI** adds the measurements
to a draft you can edit before sending.

### Inspect a gameplay recording

Choose **Play → Gameplay replay → Record gameplay**. Use the keyboard for up
to a minute, then finish recording. Scrub the last 15 seconds of pictures,
events and contacts. **Ask AI** prepares an editable draft about the selected
moment. It can include a picture and short excerpts from relevant game code.
Check the draft before sending.

**Replay** starts again from a private save, replays the inputs and compares
what happened. Select an earlier moment and choose **Replay to here** to compare
just the lead-up to it. The full recording stays available for another pass. Look for differences in the events, score, contacts and tracked
positions. **Save as check** keeps an editable test, including the end
scene and score when available. The pictures are temporary.

To try a different move, select a sample and choose **Play from here**. Foliage
replays the keys from the beginning in a private game. It checks the scene
revision, code, events and sampled game state before handing you control.
If they differ, keep the recording and use **Replay to here** to investigate.
Your original recording and regular save stay intact.

Recording and playback advance at 60 simulation steps per second. Scrubbing
only moves through pictures. A match cannot guarantee that hidden script state,
independent timers or custom random sources will behave identically.

### Repeat a gameplay test

Open a fresh copy of **What the Water Kept** and choose **Play → Play checks… → Run check**.
The example steers the submarine to the gramophone, grips it, brings it aboard, and checks
that Continue still has it. Change the step that waits for `keepsake-aboard` to another event
name and run it again to see the failure report. Set it back when you're done. **Run check** saves your edits.

To make your own check, open the scene, choose **Play → Play checks…**, then
**New check** if one is already open. Give it a name and choose **Record keys**.
Play using the keyboard. **Finish recording** adds editable key presses and waits.
**Esc** cancels. Each recording starts at the beginning of the open scene, even
when you're appending steps to a check. The link button between consecutive
key presses keeps shared keys held, so you can keep running while you jump.

Use **Add step** to test the scene, an object's enabled state, health, score or an
event. **Counter** checks a simple inventory count by name. **Data item** checks
an item in a particular inventory, including stacked and equipped items. Choose
the inventory, its owner (usually `player`) and the item, then set the expected count.

For a save test, open a fresh **Kitepost** and run **Post the first letter and
keep a stamp**. **Save state** checks whether a save exists at that step. **Reopen** quits,
waits for the game's final save and restarts with that progress. Include the key
press for Continue if the game has a title screen. Events count from the start
or the last Reopen. Progress stays in memory for this check only. Each new run
starts with empty progress and default settings. Your Play save and the AI's save
stay separate.

Checks allow 50 steps, a minute of input and waits, and 90 seconds overall.
Recording runs at normal speed. Try **1.5×** or **2×** playback to shorten longer
checks. This speeds up the game clock and the input sequence. Loads, sound and
custom wall-clock timers can still take real time. Recheck timing-sensitive
failures at **1×**. If another edit changes the file, **Save as copy** keeps your
version alongside it.

A failure highlights the first step that went wrong. **Fix with AI** puts the
details in a draft for you to review and send. The AI can rerun the same check
with `play_game({check: "tests/first-ring.playcheck.json"})`. Checks live in the
project's `tests` folder and stay out of exported games.

### Share a game

Choose **File → Export game**. Pick your desktop platform, **Web only**, or **Both**.
Web only writes to a separate folder by default. Select **Preview web game** to try the
exported files locally. Reloading keeps your progress until you close the preview.

For itch.io, upload the **(Web).zip** as an HTML game. For a static site, copy the contents
of **web** together, including `index.html`. Opening the HTML file directly from disk
won’t load the game. Foliage leaves publishing to you. See [web export checks](docs/WEB-EXPORT.md)
for size and file limits, embedding and browser tests.

### Other scripts

| Script | What it does |
| --- | --- |
| `npm run typecheck` | Type-checks the main process and the renderer |
| `npm test` | Runs the unit tests |
| `npm run bench:perf` | Measures opening, Play, restart, a code edit and live Tuning in three benchmark games. Add `-- --stress` for sprites, tilemaps, meshes, terrain, effects, chat and simultaneous experiments |
| `npm run bench:smooth` | Plays games and lists every long frame with what it waited for (see Measuring performance) |
| `npm run demo-music` | Prepares the demos' songs again after one changed, so their first Play has music (a test says when it is needed) |
| `npm run build` | Production build into `out/` |
| `npm start` | Runs the production build |
| `npm run verify` | Typecheck, tests and build |
| `npm run clean` | Removes build and tool outputs (`.shots`, `out`, `release`, `dist`, `coverage`, caches) and old Foliage temp folders, and prints the space freed. `-- --dry-run` only lists them; `-- --all` also removes `node_modules`. Run it at the end of a work session |

Development requires Node.js 22.12+. For chat, install Claude Code or the Codex CLI.

## How it fits together

```
src/shared     Contracts used by every process: scene format, pure scene
               operations, behaviors, play protocol, IPC channels, agent
               events, engine RPC
src/main       Electron main process: window, project files and watching,
               building and serving the game, the agent host (Claude Agent SDK
               and Codex app-server)
src/preload    Sandboxed bridge exposing the typed IPC surface
src/renderer   The editor UI: shell, viewport (three.js), panels, stores,
               the play controller that hosts the running game
src/runtime    The game runtime (three.js + Rapier physics): what a game is
               made of when it runs. Project code imports it as "engine"
src/templates  The bare project templates (3D game, 2D game): a main scene
               with a camera and a light, nothing else
src/demos      Finished demo games, opened as copies: What the Water Kept (a
               submarine in a drowned town), A Slight Chance of Me (a tiny
               3D thunderstorm), Kitepost (a sky-island platformer),
               Tidechime (a 3D musical island walk). Each folder is a
               project plus its card picture. They ship as files beside the
               app's code and are read only when opened
src/test-projects  Small projects only the tests open; never shipped
```

- **Projects are plain folders.** A project is identified by
  `foliage.project.json`; scenes are `*.scene.json` files, input actions
  live in `controls.json` and plans in `boards/*.board.json`. Game code is
  TypeScript running on the built-in runtime. New projects start from a
  bare template, 3D game or 2D game: set up for that kind of game, with no
  content, code or plan yet. Demos are finished games to play and take
  apart: opening one copies it to `Foliage Projects/Demos/<name>` in
  Documents (a new folder each time; when a copy exists the user chooses
  between opening it and a fresh copy), after which it is an ordinary
  project. Inside the editor the agent's system prompt holds only the core of
  the engine reference (how to work in the editor, how to make a game that is its
  own and finished, tool notes, what the engine already does, project layout,
  scenes, game code: under 20,000 characters, `src/shared/agent-core.ts`; the tool
  steps of whole jobs are the topic `making`); every engine tool is loaded
  from the first turn, and the session leaves out the user's own connectors,
  MCP servers and plugins (`src/main/agent/session-options.ts`); the
  complete reference is `.foliage/ENGINE_GUIDE.md` (rewritten on open when
  the engine changed). The agent reads a section when it needs physics,
  sprites, models, boards or art details with the `engine_reference` tool,
  which also gives the exact fields of tools with large inputs (pixel ops,
  character edits, bake settings...): tool definitions stay small (under
  60,000 characters for all of them, checked by a test), and a wrong field
  is answered with what is allowed there. Projects also carry a short
  `AGENTS.md` for agents working outside the editor.
- **Experiments ("Try separately").** A conversation can work in a copy of
  the game kept in the app's user data (never in the project), started from
  the message box, a conversation's menu, or Claude's "Try separately?". The
  switch beside the menus goes between My game and its experiments; Bring
  into my game lists what changed in plain words and puts in only the parts
  chosen, three-way against the game as it was when the experiment began,
  as one undo. Every conversation still runs in this app; one whose folder
  the window does not show has its engine calls answered by a hidden second
  Foliage (an editor host process) that has that folder open
  (`src/main/experiments`, `docs/design/2026-12-10-experiments.md`).
- **One window, several screens.** The title-bar switcher moves between the
  World (the scene editor and the game), the Plan (Mod+B), the Controls
  (Mod+6) and the Data (Mod+8). Screens cover the scene editor but leave the agent panel beside
  them; the sprite sheet editor opens the same way for one image or sheet.
  The world gets the room by default: the bottom dock (Assets, Console)
  starts closed, the AI panel stays narrow until a conversation starts (or
  the user drags it), and View › Hide all panels (F11, or Mod+Shift+F) hides
  every panel and brings the same layout back when pressed again
  (`shell/layout-store.ts`). Find anything (Mod+K, the search button in the title bar) lists every
  command, everything the Add menus make and every screen, with its shortcut
  and where else it lives. Panels show the common settings first and the rest
  under one "More" per section (`components/ui/More.tsx`); the interface says
  "object" for an entity and "Objects" for the hierarchy (the UI kit's README
  lists the words and rules). Mod+K is caught by the main process
  (`app:shortcut`), so it works from every state, the running game included.
  Add > Playable character (3D) makes the built-in hero (`builtin:hero`: a
  rigged, animated character made by the engine's code in `src/shared/hero3d`,
  served to the model loader as if it were a .glb; it moves with the bundled
  motion packs' clips read in place (sword combo, block, roll, hurt, death...;
  its own simpler clips when the packs are missing), a cloak that swings with
  its movement (`src/runtime/render/models/cloak.ts`); colors and gear on its
  Model card, "Use my own model…" swaps in a project model) with Third
  Person Character, a ground unless something solid is under where it stands
  (`shell/ground-under.ts`), and a following camera (which steers
  around terrain tree crowns through `terrain.objectsNear`), in one undo step;
  in a 2D scene it is the built-in character (see 2D characters below; on a
  tile map the 2D kit knight in the map's look), a
  platformer or top-down by the scene's gravity; shapes added by hand come
  with Collision, and so do dropped models and solid-looking images in 2D
  platformer scenes (`world/placed-art.ts`; Tool options "Dropped art is
  solid"). In a scene with a pixel-perfect camera a dropped image becomes a
  sprite sheet at the scene's pixels per unit with pixel filtering, a sheet
  beside an image is used instead of the raw strip, and pixel art scales in
  whole steps. Behaviors declare the built-in
  parts they need (`needs: { body, collider }`), which come with them when
  added in the editor, and entity parameters can say what empty means
  (`auto`), shown as "Automatic". The character editor and Pixel Studio have
  "Place in scene".
- **Mechanics are behaviors.** A behavior is a module under the project's
  `behaviors/` folder, written by the agent and attached to entities. It
  declares its tunable parameters, and the inspector shows it as a card with
  plain controls. Parameter edits reach a running game immediately.
  A `list` parameter holds several values or a table of small records (wave
  lists, loot tables, dialogue lines): the card adds, removes, duplicates
  and drag-reorders rows and edits each cell with the usual controls
  (`shared/param-list.ts`, `inspector/ListParam.tsx`); `update_entity`
  replaces a list whole and rejects rows with unknown fields.
- **Play runs the game in the editor.** The project's code is bundled with
  the runtime (esbuild) and served to an isolated page (`age-game://`) shown
  over the viewport. The page has its own origin and no access to the editor
  or to engine IPC. Its logs and errors appear in the Console panel, mapped
  back to project files. While a game plays (started by the user or the
  agent) it keeps running at full speed when the window is covered, hidden
  or minimized; normal background throttling returns as soon as play stops.
- **Pictures for the AI show what a player sees.** `game.capture` (`play_game` `capture`,
  `frames`, `view`) lays the game out at 1280x720, the window an exported game
  opens in, whatever the shape of the editor's panel; `size` asks for another
  (`"390x844"`) or `"panel"`, as the user sees it. The game's own page is moved
  for a moment (30 to 60 ms) into room past the right edge of the editor's page,
  which is made bigger than its window through DevTools
  (`src/main/game/picture-layout.ts`, `src/renderer/src/play/picture.ts`), so the
  HUD and custom code lay out as in any window; the panel shows a still and the
  interface keeps its size. In the game, `src/runtime/picture.ts` keeps cameras
  from easing back afterwards. `pick` reads its point in the last picture. A
  window that is not drawn gives the game's canvas at the same size, without HTML.
- **An agent can step outside every system.** Its own shaders, passes, physics, npm
  packages and input always worked in game code; these make the common ways out
  short, and keep what they make changeable by hand. `game.onDraw` draws the
  frame itself (split screen, a pass of its own; `src/runtime/own-draw.ts`),
  `game.addScene` puts another scene's objects beside the running ones
  (`src/runtime/scene-add.ts`; paused, their card opens that scene), `game.preload` makes
  what code will use later ready before it is first seen (`src/runtime/preload.ts`), a UI document
  takes its own CSS and fonts, a particle part its own shader or picture, weather
  a picture, a scene change a gray picture or `game.transition.add(name, draw)`.
  `paint_pictures` runs a canvas script in a sandbox without network
  (`src/main/pictures`) and saves its pictures as ordinary images beside it.
  `play_game` `input` steps move, click and drag the mouse, turn the view, wait for a
  condition and take pictures on the way. Tool input is read as it was meant
  (`src/shared/repair-input.ts`): what was read differently is said, only the
  ambiguous is refused. What each limit protects:
  `docs/research/2026-12-22-what-held-agents-back.md`.
- **Pause and change (BUILD-PLAN 4g).** Pausing is changing: F6 (forwarded
  by the main process, so it works while the game has the keyboard), the
  toolbar's Pause or Claude's `play_game({pause: true})` freezes the game (and
  a `play_game` call without a mode acts on the game as it is, never restarting
  what the user paused) and
  every object in it can be clicked (`src/renderer/src/play/edit/`). The game
  page answers what is under the pointer and draws the hover and selection
  outlines (`src/runtime/edit/`); a transparent canvas over it takes every
  pointer event and draws the editor's own move/rotate/scale handles with
  the game's camera (W, E, R, X, snapping and Ctrl as in the viewport; 2D
  objects drag by their body). Click selects (a copy first, again for the
  part inside), Shift adds, Alt picks what is behind, right-click opens the
  object menu (Duplicate, Delete, Start here, Look at it, View code, Ask AI
  about this); files from Assets drop onto objects with the viewport's rules
  (`world/drop-actions.ts`) or into the world where the pointer meets it.
  "Look around" (C, right-drag, wheel, F on the selection) draws the game
  from the editor's camera; Continue (F6) goes back to the game's. Every
  change goes through the scene store, so it is undoable and saved, and a
  document-diff bridge (`play/entity-changes.ts`, `play/edit/bridge.ts`)
  sends it to the game live, once per frame while dragging: the inspector,
  the Objects panel, Claude, undo and reloads all reach the paused game
  this way, and saving never restarts it. Tile maps too: a map setting
  (water, sway, color cycles, light, look), painting, undo, Claude's
  `tilemap_edit` and a map file changed on disk reach the running or paused
  game at once (`play/tilemap-changes.ts` sends the new description and only
  the cells written since, or the whole map after a resize, as `set-tilemap`;
  `runtime/tilemap/runtime.ts` applies it and redraws the paused frame). Look and settings changes change
  saved values; moving, turning or sizing with the handles makes the new
  pose the start of the channels that changed ("Crate starts here now ·
  Undo"). Undo of such a drag puts the object back where it was in the game.
  The inspector shows "Moved during play · now at …" with Start here,
  "Next play" on what shows only after a restart, and cards for objects the
  game made ("Made while playing": the behavior and file:line that made it)
  and for pieces of the game's own UI. The game's UI is changed by hand the
  same way (`play/edit/ui-handles.tsx`, `ui-docs/ui-edit.ts`): a click on a
  button picks that button; elsewhere a click picks the whole piece (a HUD
  part, a menu card, a UI document's top-level part, UI drawn by code), a
  second click the part inside; drag it to move it (snapping to the view's
  middle and edges, Ctrl free; arrow keys nudge, Shift by 10 px; a part that
  follows a layout drags its whole card), drag its corner to size it from
  where it is anchored, double-click to retype its words. Built-in parts
  write Screen style's place and size. Sizing a button of a built-in card
  makes that screen the project's own on the way ("Make this screen my
  own": a UI document drawn exactly like the card, `own.ts`, checked box by
  box in every look by `pauseEdit.compareOwn`), all in one undo step that
  keeps the same button selected; undo puts the built-in card and its
  button back. Code-made UI gets the owner's `uiPlace`.
  The inspector has each piece's settings ("Screen part" for documents). A code
  change while paused never throws the moment away: the game keeps its code
  and offers "Game code changed · Restart". "Ask AI about this" (edit bar,
  menu, cards) tags exactly what was clicked in the message; Claude also gets
  `pausedGame` in its editor context, `play_game` `pick`/`view` and
  `update_entity` `fromGame` (`engine_reference("pause")`). Editor chrome
  never covers the game's picture: the edit bar sits in the viewport
  toolbar's row (`PausedToolbar`), the transport's pause button reads
  "Continue", and the notes (Saved with Undo, hints, the first-pause tip,
  "Press F6" while the game's own pause menu is up, Restart) sit right of
  it (`PlayToolbarNotes`). Clicks go through backdrops (strongest signal
  first: the `backdrop` component, `false` included; terrains and tile maps;
  2D scenery layers and layers other than the player's; most of the view
  covered; `runtime/edit/pick.ts backdropWhy`), and the note says so with
  one click to change it ("Ground is background, so clicks pass through ·
  Make it clickable", `play/edit/backdrop-note.ts`); Alt+click still
  selects them. Art dropped in the paused game or the viewport says what was
  guessed, and why in its tooltip ("Ledge is solid · Make it scenery",
  `world/art-guess.ts`, rules in `world/placed-art.ts guessSpriteSolid`); the
  choice is remembered per file in `.foliage/art.json` and wins the next
  drop. A hand move of something that moves by
  itself carries on from the new place: behaviors hear `edited`, and ones
  without it that read their start in setup are restarted in place
  (`SceneWorld.restartInstance`); for a moment after Continue the world
  also watches each behavior's own writes to a hand-moved object
  (`runtime/hand-moves.ts`), and one that pulls it back to the old place
  and keeps it there is restarted where it was put, once, with a quiet note
  and a line in Claude's hand-edit notes ("<Behavior> ignored a hand move";
  `check_game_code` warns about behaviors that keep their start without
  `edited`, `main/game/kept-start.ts`). Duplicate while paused puts the copy beside
  the original's place in the game; 2D drags move by whole art pixels and
  snap edges to grid lines only near them, with a guide; arrows nudge.
- **You can always see the code.** The code view (`panels/code`, a Code tab
  in the bottom dock while a file is open, so the world stays in view) shows
  any code or text file read only: colors (sugar-high), line numbers, find
  (":42" goes to a line), copy, word wrap. It follows the file on disk and
  lights up the lines that just changed while the AI edits. It opens from
  Assets (double-click, "View code"), a behavior card's "View code" (engine
  behaviors show their built-in code), Console errors and stack traces
  (file:line links) and Find. "Ask AI about this" tags the file or the
  selected lines in the message; "Open in my editor" (`project:openInEditor`) hands
  a project file to VS Code, Cursor or VSCodium at the line, else to a safe
  app (scripts never go to the default app, which could run them).
- **Tags: point at a thing instead of describing it.** "Point at something" by
  the message box (F8, also from the running game, which pauses at once) puts
  what one clicks into the message by name: "make [Crate 3] look like
  [Red ball]". Also right-click › Tag for AI, a drag from Objects or Assets,
  "@" and a name, the chip of what is selected, and every "Ask AI about this".
  A tag can be an object, something the game made, a piece of its UI, a file,
  lines of code, a spot, a problem from the Console. It stays with the message
  through selection changes, Stop, the queue, steering and a restart, outlines
  its thing while pointed at, goes to it on a click, and says when the thing
  was renamed or deleted. Claude and Codex both get exact ids, files, places
  and values per tag and a small picture with the thing outlined
  (`src/shared/agent-tags.ts`, `taggedThings` in `src/main/agent/mapping.ts`),
  and can point back with links in a reply. A new kind of thing registers once
  (`src/renderer/src/tags/registry.ts`). Design: `docs/design/2026-12-21-tags.md`.
- **Live numbers: the values in the code are hand controls.** Numbers,
  colors, on/off settings, short texts and vectors Claude writes straight into
  game code (`const JUMP_POWER = 7`, `{ speed: 4.5 }`, `'#ff8800'`,
  `game.after(1.5, …)`, `new Vector3(0, 2, 0)`) are found by a real parser
  and named from their context ("Jump power", "Delay (after)"); declared
  behavior parameters, indexes, loop and equality numbers, state and types are
  left out (`src/main/live-numbers/scan.ts`). A behavior card lists its file's
  under "Values in its code" with the usual controls (the rest in its More, in named groups
  with a search, and the values and words of the project files it uses),
  and the code view highlights them: drag one left or right, or click it to
  type a value. A change shows in the running or paused game at once: the
  editor's Play build reads each value from a small table (`__flv(slot, 7)`,
  an esbuild plugin with an inline source map, never in exported games;
  module-level names are assigned in place), and the game says when a value is
  only read when things start ("Used when Hero starts · Start it again"). On
  release exactly that literal is rewritten in the file (an editor write, one
  undo step; found again by its anchor, refused with a reason when Claude
  changed it meanwhile), the rebuild that follows does not restart the game,
  and Claude is told with its next message. "Make a slider for this" puts one
  in Tuning (target `code:<file>`, field: the anchor). See
  `docs/design/2026-12-08-live-numbers.md`, `src/renderer/src/live-numbers`,
  `src/runtime/live.ts`.
- **Deep edits: what an agent built, changed by hand.** In the paused game a
  click selects the whole thing first (where its settings are) and the part
  inside next. Words the game shows are retyped where they are written: a UI
  file, game code (`src/main/live-numbers/words.ts`) or a setting of an object;
  colors in the CSS of game code are fields (`styles.ts`). Something the game
  made shows the settings of the reusable object it is made from, and those
  already made follow. Compare (hold) shows the game as it was at Play. See
  `docs/design/2026-12-22-deep-edits.md`.
- **What can't be changed by hand yet.** Agents build however they like;
  Foliage notices what a person can't reach afterwards: a level in one model,
  moving things or a held gun built in code, texts painted on a canvas, places
  written as a list of numbers. It goes by what the running game shows
  (`src/runtime/reach.ts`) and the scene (`src/renderer/src/play/reach.ts`),
  never by code style, and leaves effects, projectiles, boards and generated
  worlds alone. `play_game` ends with it, once per finding, with file:line and
  the direct fix (Claude and Codex); the person gets a quiet line under the
  Objects panel, "Not changeable by hand yet", which splits a level right there
  or drafts the request to the AI, and "Fine as it is" hides one for good.
- **Split into pieces.** One undo step turns an object's model into objects:
  on the model's card, in the object menu, or `place_objects` arrange "split".
  Every named part of the .glb becomes an object showing that part of the same
  file (`model.part`), in place, with its materials and collision; a model
  joined into one mesh is written again as `<name>-pieces.glb`, taken apart
  where things don't touch (`src/shared/model-split`). See
  `docs/design/2026-12-21-editability.md`.
- **Game code is type-checked against the engine's API.** When a project
  opens, the engine's declarations (emitted from `src/runtime` once per engine
  version, plus three.js, zod and Rapier types) are written into
  `.foliage/types/` with a `tsconfig.json` there; the project's own
  `tsconfig.json` extends it, so VS Code and agents outside the editor see
  the same types. `check_game_code`, the check after Claude writes code
  (or a command changes it) and a line in `play_game` report type errors
  (`params.jumpHieght`, `sprite.plya()`) with file:line, most useful first,
  capped. They never block Play. The user sees them too: after each
  successful build the project is checked once more and the Console lists
  up to 50 as warnings, "Possible mistake in the code", with a clickable
  file:line (`src/main/game/type-console.ts`, the `game:types` event; Claude's
  console lines leave them out, it has its own). Settings: strict, but no strict null checks
  or implicit-any errors (`src/main/game/type-check.ts`). The checker is
  TypeScript 7's native compiler run once per check (about 0.1 s on a demo;
  `engine-types.ts`).
- **2D is a scene mode.** A 2D scene is laid out on the XY plane and edited
  in a flat view with pixel-grid snapping; physics runs on the z = 0 plane
  and Z is only draw order. Sprites are images or sprite sheets
  (`*.sprite.json`: frames, animations, pivot, optional normal map for
  lit pixel art), cut and animated in the sprite sheet editor. Art drawn in
  several directions turns with `entity.sprite.face(x, y)`, and
  `entity.sprite.speedOf('walk')` gives the ground speed (world units per
  second) at which a walk's feet don't slide, for baked sheets and layered
  characters alike.
- **2D characters come ready-made.** Engine behaviors (`src/runtime/builtin`):
  PlatformerCharacter (run, variable jump, ledge grace and early jump,
  optional air jumps, wall slides and jumps, dash; climbs Ladder, lands on
  OneWayPlatform, rides MovingPlatform; respawns below the world; hurt,
  bounce, events), TopDownCharacter (8 or 4 directions or tile by tile,
  run, interact), Patroller (a 2D enemy that turns at walls and ledges,
  chases, hurts, can be stomped) and FollowCamera2D (look-ahead, dead zone,
  level edges, whole-pixel moves that step with the followed sprite so it
  holds still on screen, `camera-shake`; a pixel-perfect camera's
  `pixelArtMotion` makes pixel sprites step in whole art pixels instead,
  `src/runtime/render/sprites/art-motion.ts`). They pick the sprite's
  animations by name (`src/shared/character2d/animations.ts`; overridden
  on the card's "Which animation plays when"), keep walks in step with
  `speedOf` and turn the art to face where they go. `builtin:sprout` (with
  `builtin:ground` and `builtin:meadow`) is a character drawn by the
  engine's code, so Add > Playable character in a 2D scene runs on Play
  with no art; "Use my own art…" on its card swaps in a sheet, a layered
  character or a redrawn copy and refits Collision. The AI uses
  `set_up_character` on a sprite and `engine_reference("characters")`;
  game code can reuse the parts (`PlatformerMotor`, `SpriteAnimator2D`...
  from `engine`). See `src/runtime/character2d`, `src/renderer/src/characters2d`.
- **Gameplay comes ready-made too (the gameplay kit).** Engine behaviors for
  what almost every game has, 2D and 3D: fighting on the characters (a sword
  combo with a hit area that follows the facing, shots, a guard, a dodge roll
  or dash that can't be hit at its start; on `primary`, `secondary`, `dodge`),
  Health (teams, a moment of safety, knockback, flash, defeat, drops, coming
  back at the Checkpoint), Enemy (one brain: guard, patrol, wander, sees and
  hears, chases around walls (3D: a navmesh, below; 2D: grid search or the
  tile map's own), melee or ranged, flees,
  goes home, boss bar; the same physics character as the player), Companion,
  Projectile, Hazard, Pickup (counters in `game.inventory`), Door, Switch,
  Chest, Breakable, TriggerArea, Talk and Sign (a dialog box with pages and
  choices), Teleport, CameraZone, Timer, DayNightClock and Hud (hearts or a
  bar, counters, prompts, messages, boss bar; pixel, clean or storybook,
  drawn in the game's UI layer). ScreenStyle sets the look and layout of
  these and of GameRules' screens by hand: a font (system stacks or a
  project font file), text size, own colors, corners, panel see-through,
  border and shadow over the look, and for each part (hearts and counters,
  lives and time, prompts, messages, dialog box, boss bar, how to play,
  title and menu cards) an anchor, a shift in % of the view and a size
  (whole pixels in the pixel look); GameRules adds a subtitle, a title
  picture and its button labels. "Preview screens" on those cards draws
  each screen and the HUD over the viewport with the runtime's own UI code
  (`gameplay/ui-preview.ts`) without playing: click a part, drag it, drag
  its corner; the panel holds the same settings. They are behavior
  settings, so they undo, merge with the AI's edits per setting and ship
  in exports; without ScreenStyle a game draws exactly as before
  (`gameplay/ui-style.ts`, `renderer/src/screens-preview/`). Objects link without code through a `links`
  list ("when on → open the gate") edited on the card under "When this
  happens". While playing in the editor an event trace records what fired,
  each link's result and why one failed ("→ Gate: open ✗ “Gate” was removed
  at 12.3 s"), game events and counters, in a bounded ring (merged repeats,
  ~1 µs per event; exported games record nothing). The Console's Events view
  lists it (selected object only, problems only, names select the object,
  kept after Stop), each link row on a card shows its last result and links
  whose target, event or action is missing, and `play_game` gives Claude the
  same lines, failures first. See `src/shared/event-trace.ts`,
  `src/runtime/trace.ts`, `src/renderer/src/panels/console/EventsView.tsx`.
  Scene changes (restart, next level, a Teleport to another scene,
  Continue, Quit to title, a menu's scene button, `game.loadScene(path,
  { transition })`) play a transition (BUILD-PLAN 4i C4,
  `src/shared/transition`, `src/runtime/transition`): fade (what older
  games keep), dissolve (an ordered dither in whole art pixels in pixel
  art, fine grain elsewhere), iris (closes on the player or an object,
  opens on the new scene's player), wipe and shutter (8 directions, soft or
  hard edge), pixelate (blocks grow and darken, the new scene sharpens),
  with a color, out and in times and an easing ("Steps" for retro). In
  pixel-art scenes every edge is whole art pixels. GameRules' "Scene change"
  is the scene's own; a Teleport can pick another; the card shows each as a
  small moving picture and "Try it" plays it over the view or in the
  running game. It draws above the game and below the editor's overlays, on
  real time (pauses and hit-stops don't stop it); `game.transition.out/in`
  covers the view from code, a sequence's fade track can cover as any kind
  (`style`), and `play_game({ transition })` lets Claude see one in frames.
  Top-down scenes sort by where things stand (`sort2d: "feet"`:
  lower on screen draws in front, by pivot and `sortOffset`; draw order only,
  and 2D physics ignores z). The inspector's Add groups behaviors as
  Characters, Enemies, Things, Rules and HUD; Add › More › Gameplay makes
  the art-free ones. The AI reads `engine_reference("gameplay")`; 2D kit
  objects get their behaviors from `src/shared/gameplay/kit-defaults.ts`.
  See `src/runtime/gameplay`, `src/shared/gameplay`, `src/runtime/render/sprites/stand-sort.ts`.
- **Menus and screens are data (UI documents).** A shop, an inventory, a
  quest log, a custom title or pause menu, a HUD panel or a dialog is a file
  `ui/<name>.ui.json` (`foliage.ui`, `src/shared/ui-doc/format.ts`): nodes
  (panel, column, row, grid, text, button, image, icon, bar, toggle, slider,
  choice, list, keys, controls, the kit's hearts, counters, boss bar and
  readout, and code-drawn widgets), top-level ones placed like ScreenStyle's
  parts (an anchor, a shift in % of the view, a size), styled with
  ScreenStyle's words. Texts, bars and "shows when" read the game through
  read-only paths (`Coins: {inventory.coins}`, `inventory.coins >= 5`;
  `bind.ts` parses them and never runs code); buttons do listed actions
  (open, close, event, set, toggle, rebind, scene, and GameRules' start,
  continue, resume, restart, next, quit). The runtime draws them with the
  kit's own pieces (`src/runtime/ui-doc/render.ts` over
  `gameplay/ui-widgets.ts`, which the HUD and the built-in cards use too, so
  both look the same in every look and keep whole pixels), updates only what
  changed each frame, and reads the menus' keys like GameRules' cards
  (arrows, Space/Enter, Esc, a controller, the mouse). `game.screens` opens
  and closes them, hears their events, fills `data.<key>` values and
  overrides a node; the Screen behavior (`UiScreen`) shows one always, at
  the start, on the pause key, by a link or on an event. GameRules'
  `titleScreen`/`pauseScreen`/`winScreen`/`loseScreen` and Hud's `layout`
  take a document instead of the built-in card (empty: the built-in one, so
  old projects are unchanged); "make this screen my own"
  (`src/shared/ui-doc/own.ts`) writes one equal to the card, whose buttons go
  back through GameRules. Each document keeps a `hand` list of what the
  user set by hand: Claude's `ui_screen` tool (templates, field-by-field
  changes, a picture with sample values and lint) refuses to change those
  unless asked, and the file check reports a direct write that dropped them.
  Add › More › Screens makes one from a template (menu, shop, HUD panel,
  settings, dialog); Preview screens lists them, draws them with sample
  values and edits them by hand like the paused game. A part inside a row,
  column, panel or grid is dragged among the others there (a line shows
  where it lands, Esc goes back, one undo step; `ui-docs/reorder.ts`);
  taken out of its container in the paused game, the drag moves the whole
  piece. Hand edits go through
  one store per project (`renderer/src/ui-docs/store.ts`): each is an undo
  step in the world's Ctrl+Z, saved at once and sent to a running game
  (`set-ui-doc`); a file Claude rewrites keeps every field set by hand, and
  undo takes back only what its own step changed. Claude is told this is the default for menus and screens (not a
  ban: `game.addUI` stays for what the format can't show). The demos draw their HUDs
  this way: `ui/hud.ui.json` on a Screen behavior, its texts bound to `data.<key>` values
  the game code sets (`game.screens.data.set`), its controls line `keys` nodes.
- **3D walkers use a navmesh and steer as a crowd.** The first 3D walker
  (Enemy, Companion, `NavAgent`) or `game.nav` call bakes a tiled Recast
  navmesh (recast-navigation-js, MIT; its WebAssembly is loaded only then)
  from the static, solid colliders (terrain ground and trees too; triggers,
  moving bodies and water left out), sized for the biggest walker; tiles near
  walkers first, the rest a few ms per frame. Static colliders that appear,
  go, move or become triggers (doors) rebuild only their tiles. Walkers are
  DetourCrowd agents synced to their physics characters each step (the crowd
  plans the velocity, `Mover` still moves them), so they pass each other and
  the player without overlapping or wedging. The grid search stays as the
  fallback (before the bake, if it can't load, off the mesh) and for 2D.
  Exports put Recast (about 0.8 MB) in files of its own next to game.js
  (`engine/*.js`, esbuild code splitting, fetched on first use) and leave
  them out when no scene is 3D (`src/main/export/bundle.ts`, `run.ts`).
  `game.nav`: `path`, `reachable`, `closest`, `randomPoint`. Play menu › Show
  walkable area and `play_game` `capture: "navmesh"` draw it.
  `engine_reference("navigation")`. See `src/runtime/nav`.
- **Routes are drawn in the world (Paths).** A `path` component holds points
  in the object's own space, open or a loop, straight or smooth (centripetal
  Catmull-Rom). Selected, its points have handles in the view (2D and 3D,
  with snapping; Shift moves up and down in 3D); a "+" on each line or past
  an end adds a point, Delete removes the picked one, each an undo step.
  MovingPlatform's "Follows path" (back and forth, round and round, stops at
  points, riders carried), Patroller's "Patrols along", and Enemy's and
  Wanderer's routes follow it, live while playing. Game code reads
  `entity.path` (`pointAt`, `directionAt`, `closest`...) and `PathTravel`.
  Old values under `path` that are not a route stay custom data. 3D physics
  characters (heroes, enemies, anything using `physics.addCharacter`) ride
  whatever moving body they stand on, carried sideways and round when it
  turns (`src/runtime/physics/world.ts`, riding); 2D keeps its own. The AI reads
  `engine_reference("paths")`. See `src/shared/path`, `src/runtime/path.ts`,
  `src/renderer/src/paths`, `src/renderer/src/viewport/engine/path-handles.ts`.
- **Joints hold things together.** A `joint` component (hinge, slider, rope,
  spring, ball, weld) holds an object with a body to another object (`to`)
  or to the world: anchors in each object's own space, the other side
  worked out where they meet at the start unless set, hinge limits, motor
  (speed and a real torque/force) and spring, rope length, collisions
  between the two off by default. Rapier impulse joints are made when a
  scene loads or objects spawn (copies, clones and reusable objects connect
  to their own parts; Duplicate and Paste too), let go when either side is
  destroyed, and are remade when a setting changes during Play. 2D: on the
  plane, hinges around Z; jointed bodies there move freely and are put back
  on the plane after each step, because Rapier's joints misbehave on bodies
  with locked axes. The inspector's Joint section (Add › Joint brings
  Physics with it; a missing target or body is called out with the fix),
  handles for both points with the axis, limit arc and rope line in the
  view, Add › More › Chain and Rope bridge (one undo step, stable with
  characters crossing), `entity.joint` (`angle`, `position`, `motorSpeed`,
  `limits`, `set`, `break`) and `physics.connect`. The AI reads
  `engine_reference("joints")`. See `src/shared/joint`,
  `src/runtime/physics/joints.ts`, `src/renderer/src/joints`,
  `src/renderer/src/viewport/engine/joint-handles.ts`.
- **Things move with tweens.** `game.tween(target, to, options)` eases
  numbers, vectors, rotations (quaternions slerp) and colors over game time
  (pauses with the game, follows `time.scale`; `unscaled` for menus), with a
  standard set of eases, `repeat`/`yoyo`, `from`, `await`, stop/finish/pause;
  `game.chain` and `game.parallel` sequence them with waits and calls. A new
  tween of a value takes it over; tweens drop with their object. Tweens that
  move a body run in the physics steps: kinematic bodies carry riders,
  dynamic and static ones are moved as kinematic until the tween ends. The
  pure curves and "value at time t" timing are in `src/shared/tween` (for
  previews and sequences); the runtime is `src/runtime/tween.ts`. The Door
  behavior opens with it. The AI reads `engine_reference("tweens")`.
- **Scene moments are sequences.** A Sequence object (Add › More ›
  Sequence) holds a `sequence` component: tracks of keys for objects (by
  id, so renaming is safe) — position, rotation, scale, shown, color,
  opacity, light brightness and color — plus lanes for the camera (cut to a
  camera, travel a Path, look at an object), the screen fade, sounds,
  animations, actions (any link action) and waits (a button, an event). A
  key's ease is how the value arrives; before the first key the value
  starts from where the object is. The Sequence tab under the view is a
  compact timeline: drag keys in time (snapped, one undo step per drag),
  move things in the view and press Key (the object goes back, a key holds
  the pose), ease per key, play and scrub. The preview never touches the
  document (the viewport draws a derived copy, `setDocPreview`), so leaving
  the tab shows the scene exactly as it is; it can look through the
  sequence's camera. The Sequence behavior plays it at the start or from
  links (play, restart, stop, skip; started, finished, skipped), can hold
  the player, be skipped with a button and play once. `game.sequence(id)`
  plays, pauses, stops, seeks and loops it in code; bodies move in the
  physics steps like tweens. Missing objects are skipped and shown. Edits
  during Play apply at once (`set-sequence`): a playing sequence goes on at
  the same time with the new keys, keeping the values it started from. The AI's
  update_entity merges per track and refuses to change keys the user set
  by hand (`"hand": true`) unless it says `force`. `engine_reference("sequences")`.
  See `src/shared/sequence`, `src/runtime/sequence.ts`, `src/renderer/src/sequences`.
- **2D scenes have layers.** A 2D scene's `layers` (back to front) each
  have a depth (parallax from where the camera starts), drift, repeat,
  opacity, tint, a mixing mode (17, on display colors) and optionally a
  generated fill (color or gradient wash, mist, clouds, vignette, light
  shafts); objects say which layer they are in (`layer`). Layers can be lit
  by 2D light (the fill light and `light` objects as pools and cones, glowing
  sprites, torch and lava tiles merged per 4 x 4 cells with the map's
  `tileLight` strength and `tileLightReach` (`src/shared/tilemap/lights.ts`), normal maps made from pixel art automatically; light values read
  1 = the art as drawn, marked by `environment.light2d`); sprites can mix,
  glow, cast a soft shadow, have an outline, be recolored and stack extra
  images. With `environment.light2d.shadows` on, walls and solid tiles of
  tile maps and sprites marked `occluder` (their art, or a box at their base)
  block light with soft shadows: a small occluder mask around the view and a
  1D polar shadow map per casting light (3 at Low, 6 above; the rest light
  without shadows), read by the light shader with filtering across
  directions; faces turned to a light stay lit, standing art seen from above
  is tested at its feet (`runtime/render/layers2d/shadows2d.ts`). Shadow
  `darkness` (default 0.75) also takes that share of the fill light out of
  each light's shadow near the light (one pass per casting light before the
  lights are added), so shadows read in dark scenes with a bright fill; the
  Look says so when nothing in the scene blocks light yet. A sprite
  `shadow` with `mode: "lights"` leans away from up to three nearby lights
  instead (`cast-shadows.ts`, `shadow-math.ts`).
  A 2D look (grade, bloom, vignette, retro screen effects) and five
  2D moods finish it. Painted (non-pixel) scenes get depth per layer:
  `haze` (pulls a layer toward the air's color, mixed in display colors so
  an amount reads as that share on screen) and `blur` (world units at
  the screen, a Gaussian at reduced resolution that keeps transparency;
  pixel-art scenes ignore it unless `blurPixelArt`); the panel's Add depth
  sets both from each layer's parallax in one undo step, previewed live
  (a preview is not an unsaved change; dark scenes get less haze by default,
  toward the sky's color as it looks, glow layers included)
  (`src/shared/layers2d/depth.ts`, `src/runtime/render/layers2d/depth.ts`).
  One compositor draws it in the editor and in Play,
  always in whole pixels; scenes without `layers` draw exactly as before.
  Colors can cycle (the classic pixel-art trick: water flows, lava churns,
  runes pulse without extra frames): `cycles` on a sprite sheet (written by
  Pixel Studio from ramps marked "Cycle colors"), on a sprite component
  (picked from the art in the inspector's More, imported PNGs too) and on a
  tile map or tileset; each is a ramp, a speed, loop or back-and-forth,
  unevenness, an optional blend and a color match. The shader swaps whole
  colors by a small uniform table (objects without cycles keep their shared
  materials); time is game time, so pause and hit-stop freeze it, and the
  editor moves them on real time while they show. Game code: `entity.sprite.cycles`.
  See `src/shared/color-cycle.ts`, `src/runtime/render/color-cycle.ts`.
  The Layers button in the viewport toolbar (2D scenes) opens the panel;
  the AI reads `engine_reference("layers")`; game code uses `game.layers`
  and `entity.layer`. See `src/shared/layers2d`, `src/runtime/render/layers2d`
  and `src/renderer/src/layers2d`.
  Plants and hanging things move with the wind: a sprite's `sway` (amount,
  anchor bottom/top/whole, touch, stiffness, flutter speed, optional rustle
  effect; Sprite › "Sway in the wind", the Edit command of that name for many
  objects) and the plant tiles of maps with `sway` (Tilemap › "Plants sway in
  the wind"; new maps have it, older maps stay still) lean with the scene's
  wind, with gusts running across the scene, their own flutter and a breeze
  when calm, and bend away from any sprite moving through them (the nearest
  16 movers a frame), springing back with an overshoot. Pixel art moves in
  whole art pixels per row band, smooth art bends; one shader function
  (`src/runtime/render/sprites/sway.ts`) is used by every material a sprite
  or tile is drawn with, so outlines, shadows, glows, light masks, stacked
  images and dissolve follow. Math in `src/shared/sway.ts`, the per-frame
  springs and movers in `src/runtime/sway.ts` (Play, and the editor while
  View › Play effects is on), tiles in `src/runtime/tilemap/sway.ts`; game
  code `entity.sprite.sway`, wind `game.effects.wind`.
- **Tile map settings are kept field by field.** Claude changes a map's
  settings (water, sway, cycles, blocksLight, tileLight,
  tileLightReach, liquidFront, ends,
  look) with `tilemap_edit`'s `settings` op, merged key by key, never by
  rewriting the map file; when the file changes on disk anyway, the editor
  merges it with settings changed by hand and not saved yet (the hand-set
  value wins where both changed, with a note), instead of dropping them
  (`src/shared/tilemap/merge.ts`). Things the map generators place get
  alive: plants sway (base anchor; hanging things from the top), pillars,
  crates, barrels, rocks and buildings block 2D light with a box at their
  base, a room's torches and braziers light all of it (`src/shared/kit2d/placed.ts`; new placements only, a change of the
  copy, so the reusable objects and older scenes stay as they are).
- **2D water is alive.** A tile map's `water` (map file; new maps have
  `{}`, older maps keep plain water) and the Water area object (Add › More ›
  Water area: a rectangle, its top the surface in side view) reflect what is
  above them (side view: the picture above the surface flipped at it, glows
  included; top-down: sprites at the edge upside down about their feet,
  optional clouds; a sprite with `reflect: false` never shows, in side view by
  drawing the picture once more without it, only while it is over water in
  view), ripple in whole art pixels, tint and darken with depth,
  wobble what is under them and can shimmer. Side-view surfaces are spring
  columns: falling in, climbing out and wading make waves (and the `splash`
  effect), the weather's wind small idle ones; they move only in Play. A water
  pass draws each body after its own layer (the compositor ends shared
  renders there) or over the finished picture in scenes without layers: one
  picture copy and the water's own pixels, nothing without water in view.
  Settings in the inspector (Water under Tilemap, the Water area's section;
  Sprite › More › In water). Game code: `game.water` (surfaceAt, depthAt,
  contains, splash, wave) and `entity.water`; the AI reads
  `engine_reference("water")`. See `src/shared/water`, `src/runtime/water`
  and `src/renderer/src/water`.
- **Terrain is painted.** A `terrain` component points at
  `terrains/<name>.terrain.json` (size, layers, scatter types, water) and its
  folder of 128 x 128 tiles (heights, paint, ground cover, objects), each
  written atomically with a checksum, so a stroke saves only what it touched.
  Add > Terrain… starts from rolling hills, an island, a river valley,
  mountains or flat ground, already painted and planted. With a terrain
  selected, a rail in the viewport sculpts (raise, smooth, flatten, stamp,
  ramp, set height, roughen, erode), paints layers (height-blended, no
  visible tiling, Auto paints by slope and height) and scatters trees,
  rocks, grass and any model or image; one undo step per stroke, shared
  with the scene's undo. The ground is drawn in CDLOD chunks with
  morphing, objects and grass instanced with wind and fades, and it stands
  in physics as tiled heightfields (plus trunk and rock colliders). The
  built-in ground materials are drawn by the same generators as the engine's
  materials (one family: the rock layer matches scattered rocks), cliffs show
  rock beds and are projected from the sides they face; trees, bushes and
  rocks come in three low-poly variants each (`plants.ts`), grass takes the
  ground's color under each blade, and both vary per instance, let light through against the sun and cross-fade between
  their near and far models; water has depth color, shore foam, wind-driven
  waves, flowing rivers, rain rings and an underwater tint, and reaches the
  horizon, as does a ring of distant land around terrains of 256 m and more
  ("Land beyond the edge" under the terrain's More); ground textures are
  made in a worker and kept in IndexedDB (`ground-cache.ts`), 256 px at Low
  (`src/runtime/terrain/textures.ts`, `water.ts`, `horizon.ts`). Up to
  4096 x 4096 samples (4 km at 1 m, or larger at coarser spacing). The agent
  does the same with `terrain_create`, `terrain_edit` and `terrain_view`
  (maps with coordinates); game code reads `game.terrain`. See
  `src/shared/terrain`, `src/runtime/terrain` and `src/renderer/src/terrain`.
- **Reusable objects are made once and placed many times.** "Save as
  reusable" (an object's menu) writes it with its children, behaviors and
  settings to `assets/objects/<name>.object.json`; copies placed from Assets
  (drag, with a 3D thumbnail), Add or the place brush stay linked: change the
  original ("Edit original" opens it on its own, or "Apply to the original"
  from a copy) and every copy follows, except settings a copy changed itself,
  which are marked on the field ("Use the original's value"). A scene file
  stores a copy as one entity with `copyOf` (file, id, changes); the editor
  and the game expand it into its parts (`<copy id>/<part>`). Copies nest,
  "Unlink" makes ordinary objects, and a renamed or moved file is found again
  by its id. Game code spawns them: `game.spawn('assets/objects/crate')`
  (every object file is read when the game starts); behavior parameters of
  type `object` pick one. A built-in starter kit (crate, barrel, wall, floor,
  door frame, stairs, platform, ramp, fence, torch post, sign; Shapes and
  materials only) is copied into `assets/objects/kit/` when first used.
  Things put down stand on what is under the cursor (terrain, Shapes,
  models); while moving, Shift slides along surfaces, sides snap to nearby
  objects (walls click together) and Alt+drag on the arrows copies; Repeat,
  align, distribute, random turn and size, Drop to ground (End), group (Mod+G),
  lock and the place brush (B) are in the object menu, Tool options and Find.
  The agent uses the files, `place_objects` and `engine_reference("objects")`.
  See `src/shared/objects`, `src/runtime/objects.ts` and `src/renderer/src/world`.
- **Duplicate, and Duplicate as unique.** In the world, Duplicate (Ctrl+D) makes one more of
  the same (it shares the original's assets) and Duplicate as unique (Ctrl+Shift+D) one that
  shares nothing: a new original for a copy of a reusable object, copies of the files it is
  made of, one undo step for the object and its files. In Assets, Duplicate always makes an
  independent copy with everything that belongs to it, its name open for typing. What belongs
  to each kind of asset and what stays shared is one table, `src/shared/duplicate/rules.ts`
  (a new file format gets a row there); `plan.ts` works out names and references, the editor
  side is `src/renderer/src/duplicate`, and files are made all or none, never over an existing
  one (`src/main/project/make-files.ts`). Claude: `editor_command` `edit.duplicateUnique` and
  `assets.duplicate`.
- **3D models are glTF.** A `model` component shows a `.glb` (or a `.gltf`
  with its files; meshopt, Draco and KTX2 compression included) with its
  skeleton and animations, the same in the viewport, Assets thumbnails and
  Play. The same module renders any model off-screen in any pose and view
  into raw buffers (colors, normals, depth, part ids) for pixel-art bakes;
  see `src/runtime/render/models/README.md`. `node scripts/test-models.mjs`
  writes the procedural test models. Heavy meshes without a skeleton get up
  to three simpler versions (meshoptimizer, sharing the original's vertices,
  made once per file after it loads) and each copy draws the simplest one
  whose difference on screen stays under a pixel, with hysteresis; shadows
  use it too (`models/lod.ts`; the model's "Simpler when far away", `lod`).
- **3D worlds have a look.** A 3D scene's `environment` can hold a sky
  (physically inspired, with sun, clouds, stars and moon, or a panorama
  image), fog that matches the horizon, cascaded sun shadows for big worlds
  and a post-processing look (tone mapping, bloom, color grade, ambient
  occlusion, vignette), drawn identically in the viewport and in Play
  (`src/runtime/render/world`). The land's light adapts to a low sun as an
  eye does (`lightAdaptation` in `src/shared/look/atmosphere.ts`), a soft
  fill keeps shade readable in every mood (cool moonlight at night), a closed
  cloud cover spreads the sun, broken clouds cast moving shadows on the
  land, and standing water mirrors the sky. `environment.pixels` draws the whole 3D picture
  as pixel art for 2.5D games: a low-resolution render enlarged by a whole number with hard
  pixels, outlines and inner edges from the depth, an orthographic camera snapped to the
  art-pixel grid (`pixelGrid`, `pixelSnap` in `world/post.ts`; Look › Pixel art). Stepped
  light (`shades`) and painted texture on plain colors (`texture`) are in every lit material
  (`world/pixel-light.ts`: each light's reach rounded to a few tones, value-noise clusters at
  the art-pixel size, on only while the scene draws); textures get mipmaps while the look is
  on so they average into clusters instead of noise (`world/pixel-textures.ts`); a scene
  without a look of its own keeps its background and sky as the plain picture shows them. Moods set them all at once (scene settings,
  or the agent's `set_environment`); a Quality choice scales the costly
  parts. Indoor light (`environment.indoor`, Look › More › Indoors, off
  unless set) keeps the sky's light out of rooms and caves: a top-down cover
  map of solid things becomes a small volume of how open the sky is (drawn
  again only when cover moves), each pixel reads it once, and lamps add a
  soft bounce under cover (`render/world/indoor.ts`). Meshes take materials (`builtin:grass`, `*.material.json` files or
  images; `src/shared/material.ts`, `src/runtime/render/materials`).
  Scenes without them render exactly as before.
- **Surfaces are layered.** A material can carry layers (moss, dirt, snow,
  rust, water...) that show where rules say: on top, by slope or height, in
  crevices, on edges, in patches or where painted by hand, settling into
  the cracks of what is below; close-up grain, large-scale variation and
  hidden tiling make big surfaces rich (every built-in but water and glass,
  drawn at real-world scale: a brick about 21 cm long, a board 18 cm wide;
  terrain layers get grain and variation too). Twelve ready-made layered materials
  (`builtin:mossy-stone`, `wet-cobbles`...) come built in, along with moss,
  dirt, mud, gravel, cobbles, leaves, rust, concrete and cracks. Decals are
  objects with a `decal` component that project an image (13 built in) onto
  Shapes, models and terrain, drawn inside their materials so they change
  color, bumps and shine. The `surface` component gives a model's parts
  Foliage materials, holds a Shape's or model's paint mask (the viewport
  brush, one undo step per stroke) and sits rocks and walls in the terrain
  under them. Layer and material edits are steps of the world's undo.
  `setSurfaceWetness(0..1, { rain })` (runtime/render/surfaces/wetness.ts) makes
  every surface wet: darker, glossy, puddles in low flat places, rings in rain.
  The layers list is under the material in the Shape section; Add > Decal,
  or Shift-drop an image on a surface. The agent reads
  `engine_reference("materials")` and sees materials with `material_preview`.
  See `src/shared/surface`, `src/runtime/render/surfaces`,
  `src/renderer/src/surfaces`.
- **Things move in the air.** An `effect` component plays a particle
  effect: a built-in (`builtin:campfire`, explosion, rain splash, magic,
  fireflies... 26 of them) or a project `*.effect.json` (emitters with
  shapes, rates and bursts, forces, ground collision, sub-emitters, ribbons,
  flickering lights; the built-ins are the same format and copy into the
  project with "Make my own from this…"). Add > Effect… shows them moving;
  the inspector's Effect section scales and recolors them, and its
  Particles section edits the effect itself without JSON (rate and bursts,
  lifetime, speed, spread, gravity, size, color and fade over life with
  small curve and gradient controls, the shape it comes from, the look;
  the rest under More), live in the view and in a running game, each change
  an undo step. It says how many objects share the file ("Make a copy for
  this object"), turns a built-in into the project's own copy on the first
  change, and "Start from" a built-in. The AI changes effects with
  `view_effect` `set`, merged, keeping what the user set by hand. Particles are
  simulated on the CPU in typed arrays and drawn instanced, the same in the
  editor (selected effects play; View > Play effects plays all; nothing
  runs while idle) and in Play, smooth in 3D and as pixel art in 2D.
  A part with `distort` bends the picture behind it instead of drawing
  (heat haze, shockwave rings with split colors, swirls, wobble): its
  particles go into a half-resolution offset buffer and the finished picture
  is drawn again through it, after the look and before the screen filters
  (`src/runtime/effects/distortion.ts`, in WorldLook, the paused game and the
  effect stage), in whole art pixels for 2D pixel art, hidden behind what
  stands in front in 3D, skipped entirely while no bend is alive; strong ones
  follow the player's "Shaking and flashing". A part with `shape: "picture"`
  breaks the object's own sprite into its art pixels (in its colors, from
  where each pixel is, in the order the sprite dissolves): `entity.breakApart()`,
  `game.effects.spawn(id, { source })`, Health's and Breakable's effects. A
  sprite's `dissolve` eats it away in whole art pixels with a glowing edge
  (shader chunks in `src/runtime/render/sprites/dissolve.ts`, sequence track
  `dissolve`, Sprite › More › Dissolve). The workbench, `view_effect` and
  the picker's thumbnails draw bends and breaking over a little scene (a
  brick wall with a window and worn patches, a stone floor in 3D, in tones of
  the set) and break a test creature framed close
  (`src/renderer/src/effects/stage-bends.ts`); `node scripts/effect-gallery.mjs
  --strips` adds the picker's thumbnails, every frame, to the gallery. Bend
  passes count as GPU "Effects" in the frame breakdown.
  `environment.weather` (next to the mood) adds rain, heavy rain with
  splashes, snow, leaves, dust or mist around the camera (GPU-only, kept out
  from under roofs by a small top-down height map) and the wind that
  effects, grass and trees follow. Game code: `entity.effect`,
  `game.effects.spawn()`. The AI writes effect files and checks them with
  `view_effect` (a contact sheet over time). See `src/shared/effects`,
  `src/runtime/effects` and `src/renderer/src/effects`.
- **Things make sound.** A Web Audio engine in the runtime plays the same in
  Play and in exported games: mix groups (effects, ambience, music, voices,
  interface) under a master with ducking and a limiter, 3D sound placed on
  objects (distance, air, panning, muffled behind walls by raycasts; the ears
  are the player character turned like the camera, else the camera), 2D sound
  panned by screen position, at most 16/24/32 voices by Quality (the least
  heard gives way; far loops wait silently), pausing with the game, starting
  on the first input in browsers. Sounds are `builtin:<id>` (about 70, made by
  the engine's synthesizer from recipes: footsteps by surface, impacts,
  pickups, fire, weather, water, nature, magic, interface), project
  `*.sound.json` recipes (or lists of audio files) and wav/mp3/ogg/flac/m4a
  files (long ones stream). A `sound` component plays one at an object (Add >
  Sound…, or drop an audio file in the world or onto an object); scenes'
  `environment.sound` holds the music, the ambience (Automatic follows the
  weather, mood and time of day) and whether effects, weather, terrain shores
  and the engine characters' footsteps make their own sounds. Scenes made
  before sound have no `environment.sound` and stay silent until Scene
  settings > Sound turns it on; new scenes have `"sound": {}`. Nothing plays
  in the editor except previews (play buttons); the speaker in the status bar
  mutes previews and Play. Game code: `game.sound`, `game.music`,
  `entity.sound`; behavior parameters of type `sound` show a picker. The AI
  makes sounds with `compose_song` and measures any with `describe_sound` (numbers and a
  spectrogram; `engine_reference("sound")`). See `src/shared/sound`,
  `src/runtime/sound` and `src/renderer/src/sound`.
- **Sound is written as code first of all.** A song or a sound with `"code": "<file>.js"` is made by that program: samples,
  a Web Audio graph, recordings, or all of them, as named parts. It runs in a sandbox in the editor, once per change; Play
  and exports only get the audio. The file beside it holds what the person controls: sliders, the level of each part, takes, notes
  (when it has a `score`), and a slider the game can move while the sound plays. Audio made by a script outside (Python) keeps
  that script beside it. Guide: `engine_reference("sound-as-code")`; code: `src/shared/program/README.md`.
- **Songs can also be put together from instruments.** `music/<name>.song.json` (`foliage.song`,
  `src/shared/music`) holds tempo, key, sections, layers, instruments and notes, chords and drum
  patterns. The editor renders it off the main thread into Ogg Opus stems in `.foliage/music`; Play
  and exports only load that audio (`songs/`), so games carry no synthesizer. 33 instruments and 3
  drum kits are real recordings (CC0, credits in `src/shared/music/README.md`), the rest are
  synthesized. A song plays as scene music or from code: `game.music.play`, `.layer(name, level)`
  (calm and combat in one song), `.section(name)` and `.sting(song)`. Claude writes and changes songs
  with `compose_song`, which refuses generic names and answers with loudness, balance, clashes,
  repetition and a picture (`engine_reference("music")`). What the person set by hand (`hand`) stays
  when Claude writes the song again.
- **The Sounds page (Data screen > Music and sounds).** Every song, recipe, audio file and built-in
  sound the game uses or owns: name, kind, length, waveform, where it is used, Play and Replace (an
  own file, dropped or picked, or another sound). Names and replacements live in
  `sounds/sounds.json` and count everywhere the sound is asked for, also in code; code that opens a
  file by itself or works out a name while it runs is shown as such. A song opens with its tempo,
  key, volume, instruments, sections and layers. After a change, Compare plays the version before and
  the one now from the same place, equally loud, and keeps either; Claude offers versions to choose
  from the same way. See `src/renderer/src/sounds-page` and
  `docs/design/2026-12-21-music-and-sounds.md`.
- **Animations are shared.** A model also plays the animations of libraries
  listed in its `<model>.motion.json`, retargeted to its skeleton (any
  humanoid: the engine's convention, Mixamo, Rigify, VRM... with rest-pose
  correction, hip scaling and foot IK). Animation packs (a .zip of .glb
  files) are installed once per computer, or come with the app
  (`resources/motion-packs`, read-only; see `scripts/make-motion-packs.mjs`),
  and are browsed with previews from the model's Assets menu ("Add
  animations…"), the Model section or the pixel-art screen (a virtualized
  grid; previews are cached per clip and character); using one copies
  just that animation into `assets/motion/<pack>.glb`. The agent does the
  same with `search_motion` and `use_motion`. See `src/shared/motion` and
  `src/main/motion`. Two packs come with the app: the Universal Animation
  Library 1 and 2 (Standard) by [Quaternius](https://quaternius.com), CC0
  (public domain): 86 animations each in place and with root motion, credited
  in the animation browser's "Animation packs" menu.
- **Characters animate themselves.** `entity.model.animator` takes plain
  intent (move velocity, grounded, `do('attack')`, `hit()`, `die()`) and
  blends idle → walk → run → sprint with planted feet, jumps, landings,
  upper-body actions while running and flinches; clips are chosen
  automatically from their names and motion, overridden in
  `<model>.animator.json`. Layers, masks, additive clips, events and root
  motion are on `entity.model.layer()` (`src/runtime/render/models/anim`).
  Engine behaviors (ThirdPersonCharacter, ThirdPersonCamera, AngleCamera
  (a fixed angle from above for 2.5D, seeing through what hides the hero),
  FirstPersonCharacter, Wanderer; `src/runtime/builtin`) attach like the
  project's own; a project file with the same name replaces one. The Model
  section's Animator area shows what plays in each situation, gets missing
  clips from the animation packs and has "Try it"; the agent does it all
  with `set_up_character`.
- **3D models become pixel art.** "Turn into pixel art…" (a model's Assets
  menu, the Model section) or the agent's `model_to_pixel_art` bakes a model
  and its animations, its own and its libraries', into a directional sprite
  sheet (side, top-down 4/8 directions, isometric) with a normal map and the
  walk speed, from a `*.bake.json` recipe that re-bakes by itself when the
  model, a library or the recipe changes (re-running the model's Blender
  script included). See `src/shared/bake` and `src/renderer/src/bake`.
- **Characters can be layered.** A `*.rig.json` file is a character made of
  parts (head, arms, legs, a held item...) drawn once and animated by numbers
  (key poses, IK for feet, events, shared animation sets). The engine composes
  clean pixel-art frames from it (RotSprite-style rotation, whole-pixel
  joints, outline drawn after turning) into an in-memory sprite sheet, so it
  works anywhere a sheet does; game code can swap parts and find where a part
  is (`entity.sprite.rig`). One flat sprite can be split into such a
  character automatically (agent tool `character_from_image`). Characters
  can face directions (top-down: draw down, up, right and the diagonals,
  mirror the rest); any sprite turns with `sprite.direction` or
  `sprite.face(x, y)`, and "walk" then plays "walk@<direction>".
  The character editor (open a `.rig.json` from Assets or the inspector, or
  File → New Layered Character…) builds and animates them by hand: parts
  tree, posing on the stage (move, turn, reach), a timeline with holds,
  easing and events, craft actions, motion checks and facings, beside the
  agent panel. See `src/renderer/src/panels/character`.
  Characters can also move by themselves: a part can be a **chain** of
  segments ("tail#2"...) that follows, waves and hangs (tails, tentacles,
  snakes, scarves), a rig can have **legs that step** (each foot planted,
  stepping in alternating groups with two-bone IK, on the ground found
  below in side view), and smooth parts can **flex** (Spine-style meshes
  weighted across the joint, optional breathing; pixel rigs stay rigid).
  Sheets bake it at each animation's ground speed; in a game, rigs with
  chains or legs are composed live per object (`render/sprites/rig-live.ts`:
  own texture, only when the pose changed) so they react to the real
  motion; game code has `rig.setWave`, `rig.legsPaused`, `point('tail#6')`.
  Solvers in `src/shared/rig/chains.ts`, `legs.ts`, `flex.ts`, `motion.ts`;
  editor controls in the inspector (Chain, Bends, Legs that step); four
  examples (snake, spider, jellyfish, painted hero) in "New layered
  character…" and `create_character` `example`; reference topic
  `engine_reference("character-motion")`.
- **Pixel art lives in pixel documents** (`*.pixel.json`: palette with
  ramps, layers, frames, animations, references, saved paint scripts).
  Saving exports the sprite sheet (`*.sprite.json`, PNG, optional normal
  map) that scenes use, and running games pick up the change. Agents draw
  with the `pixel_*` tools (shapes, text grids, clean-up helpers, paint
  scripts run in an isolated sandbox, previews, reference matching); see
  `src/shared/pixel/` and `src/renderer/src/store/pixel.ts`. People draw
  and animate them in the **Pixel Studio** screen (open a `*.pixel.json`
  from Assets, "New pixel art…", or "Edit as pixel art" on an image; a
  sprite sheet image comes in with its frames, from its `*.sprite.json` or,
  after the user confirms it, the sheet editor's automatic cut),
  beside the agent panel and on the same document, so the AI's changes
  appear live and are undoable; see `src/renderer/src/panels/pixel`. A ramp
  can cycle its colors (the button beside it: speed, loop or back-and-forth,
  flow order, previewed live on the canvas; the `cycleRamp` op, `pixel_view`
  mode `cycles` for the agent); the export writes it into the sheet.
- **Games read actions, not keys.** `controls.json` names the game's
  actions (move, jump, ...) and what triggers them on keyboard, mouse and
  controllers. The Controls screen rebinds them, with a "try it" mode;
  changes reach a running game immediately. Players get their own
  Settings screen in games with GameRules (pause menu and title card:
  volume per group, full screen in exports, key and button rebinding with
  swaps on conflicts and reset); it is `game.settings`
  (`src/runtime/settings.ts`, `gameplay/settings-menu.ts`), kept between
  plays apart from saved progress, and every key hint follows it.
- **Tuning: the project's own controls.** `sliders.json`
  (`foliage.sliders`, file and code names unchanged) holds the sliders,
  switches, choices, colors, text and buttons of the Tuning panel (View › Tuning,
  Mod+7, the toolbar's sliders button). The AI makes them on request ("a
  slider for the player's run speed", "bloom on/off", "a respawn button") or
  the user makes one from any setting (right-click → Make a slider for
  this): a label, a range and what it drives (the scene's look and its
  optional parts, object fields, behavior parameters, cameras, effects and
  sounds by object, tag, behavior or kind, 2D layers, terrain, material files,
  screen filters), each with a mapping (set, blend, multiply, add, hue...).
  Targets the AI makes for tags, behaviors, every object of a kind or the
  environment apply in every scene (`scene: "*"`, one base per scene): other
  scene files are patched when a move ends, a scene opened later takes the
  values, and the running game applies them in whichever scene starts; one
  object's target stays in its scene, and older files work as before. A number
  slider can carry a switch on its row (`toggle`: off gives its targets the
  off value), and a control can be starred to show while playing. Moving one
  writes the real settings (one undo step per drag; undo while still dragging
  ends the drag first; heavy targets a few times a second) and a running or
  paused game follows live; removing one keeps the look or puts it back, in
  other scenes too. The panel groups controls in sections, fits the view, hands
  the keyboard back to the game after every pointer gesture, fades while the
  game runs and the pointer is away, and in Play shows only starred controls
  (as a pill that opens on hover) when there are any. Two views, worked out from
  the targets: Game (every scene, screen filters, code-only, buttons; mixed
  counts as Game) and Here (what is selected: its controls, one-click
  suggestions from its behaviors' first settings, color and size, "Ask AI for
  a control for it"; else this scene's). A row's menu or a drag onto the other
  view moves it: "Use across the game…" asks which (every copy of the reusable
  object, `copies:<file>`; everything with a behavior or tag; every light...;
  in every scene) and "Only here" pins it to the selection, keeping the value,
  one undo step, other scenes put back exactly. Kinds fit the setting (number,
  switch, choice, color, text); a number's value is a field (type "7 m/s";
  arrows and the wheel nudge; past an end the range grows). Over the running or
  paused game the panel and pill take the corner or offset that hides the least
  of the game's own HUD (the game sends `ui-boxes`), sliding along a corner the
  user chose just enough. A driven setting shows a
  small mark, and a behavior parameter that follows a control (`slider: 'jump'`)
  shows it read only ("Follows Jump in Tuning"); editing a driven setting by
  hand moves the slider to that value when everything it sets agrees (its range
  widens if needed); when they differ each moves from its own value and the row
  says "Mixed" until a typed value sets them all again. Rewriting a screen
  filter keeps the values its controls drive. Game code reads them
  (`game.sliders.get`, `on`, `set` — shown in the panel as set by the game —
  and `onPress` for buttons, pressed from the panel or by the AI, also while
  paused); when something in the game keeps changing a value a slider sets
  (physics, code writing it every frame), the row and the AI are told. The AI
  uses the `sliders` tool (make, values, remove, press, filters; the answer
  lists only what the call changed, says how many button handlers ran and shows
  the game after a press, and waits for a behavior's code still building) and
  `engine_reference("sliders")`, and checks every control by moving it to both
  ends and comparing: pictures for looks, play tests for speeds and timing. See `src/shared/sliders`, `src/renderer/src/sliders`,
  `src/runtime/sliders`.
- **Game data: the game's own tables and inventories (the Data screen).**
  A table is `data/<id>.data.json` (`foliage.data`, `src/shared/game-data/format.ts`):
  fields the user names and types (number with range and unit, text, yes or
  no, choice, color, a picture or other project file, a link to a row of a
  table, a list of values or of small records), each with a code name that
  stays when the label changes, and rows (`id` plus values; a missing value
  reads as the field's default), one field and one row per line. An
  inventory kind is `data/<id>.inventory.json` (`foliage.inventory`): spaces
  (a limit or growing), the tables it holds, named slots that take rows of
  some tables (optionally only where a choice field is one of some values),
  stats that add up what is in the slots and can change a behavior setting of
  the owner (Health max, a motor's run speed), where things taken off go, what
  a game starts with, and where a slot's thing shows on a character (`shows`,
  for Equipment on characters). Both are checked when read (the file check
  answers Claude), versioned with migrations. The Data screen (title bar ›
  Data, Mod+8; `src/renderer/src/game-data`) lists tables and inventories;
  a table is a list (pictures, names and key stats beside the selected row's
  form, fields changed in place from their names) or a sheet (spreadsheet
  keys: arrows, Enter or F2, type to replace, Tab, Delete, copy and paste,
  Ctrl+D); starting points (items, weapons, armor, enemies, skills,
  characters, levels, dialogue, vehicles, upgrades, cards, buildings; bag,
  equipment, hotbar, garage, parts) are only starts. Fields and rows made on
  the screen take their code names from their first names. Every change is
  one undo step on the screen and in the world's Ctrl+Z, saved at once, sent
  to a running or paused game (`set-data`; the editor sends every table when a
  game starts), and told to Claude cell by cell with its next message; undo
  takes back only what its step changed (`shared/game-data/merge.ts`). Game
  code reads `game.data` (`get`, `rows`, `find`, `where`, `follow`, `item`,
  `set` for the run, `on`; rows typed for the type check from
  `.foliage/types/game-data.d.ts`) and `game.inventories` (per kind and owner:
  add, remove, move, equip, unequip, use, stat), saved with progress
  (Continue, Restart level and New game act on them, `runtime/data`). Pickup
  gives items (and puts them on), Chest gives one, a key item held counts as
  the counter of its name, and behavior parameters of type `data` pick a row,
  table or inventory with pictures. UI documents read `tables.*` and
  `inventories.*` (another owner's with `.of.<owner>`), show item pictures in
  lists, and their buttons use, equip, take off, drop and buy items; "Make an
  inventory screen" writes one opened by an "Inventory" action (I, Back).
  Claude reads `engine_reference("data")`. See
  `docs/design/2026-12-10-game-data.md`.
- **Gear shows on characters.** Armor, clothes and weapons in inventory slots
  that show (a slot's `shows`: head, main hand, back... or not shown) are drawn
  on the owner's character as their own layer riding on a part (`shared/gear`:
  extra rig parts, so they move, mirror, smear and outline with it in every
  animation and facing, in front of or behind a part whatever its animated
  order). Each layered character says where each slot sits (`gear` in its
  .rig.json: part or parts, grip point, in front or behind, what it hides, per
  facing, per-item fits), else it is guessed from `shows`. An item's look is its
  row's `worn` (a picture, or a sheet with a drawing per facing and part;
  clothes drawn the size of a part lie exactly over it) recolored by
  `wornColors`; 3D items (`wornModel`) ride on bones (the model's sidecar `gear`,
  else the humanoid mapping, `runtime/render/models/gear.ts`). The game dresses
  owners at once on equip, unequip, Continue and live data changes
  (`runtime/gear.ts`); game code has `sprite.rig.wear(slot, item)`. The character
  screen's Gear view tries things on in every facing at once (pick a slot and an
  item, nudge with arrows or a drag, per facing; `panels/character/gear`); Data
  rows have Try on. Claude: `view_character` `gear`, `engine_reference("gear")`.
  `node scripts/make-gear-demo.mjs <project> --ranger` writes example gear;
  `GEAR_BENCH=<project> npx vitest run src/shared/gear/gear-bench.test.ts`
  pictures it. See `docs/design/2026-12-10-gear.md`.
- **Gear on characters baked from 3D.** An item's `wornModel` (rigid on a bone,
  or skinned to the character's own skeleton) is baked by the same bake as the
  character: same frames, facings, camera, light, style and outline, into its own
  layer (`<sheet>.gear.json` and `<sheet>.gear/<slot>--<item>.png/.normal.png/.depth.png`,
  laid out like the sheet). Each item pixel already knows whether the body is in
  front (per-pixel depth from the bake, `shared/bake/gear.ts`), so a far-arm
  shield hides behind the body and a cape shows only around it. The editor bakes
  layers in the background after the character (`renderer/src/bake/gear-bake.ts`,
  engine `prepareGear`/`gearSequence`); only items whose fingerprint changed
  (their model, their fit in the sidecar `gear`, the character) are baked again,
  and the sidecar's `gear` doesn't count toward the character's own fingerprint;
  an item reaching outside the frame grows it once (recipe `room`). In the game a
  sheet wearing items is the asset `<sheet>#gear=...`, composed off-frame from the
  layers (nearest item pixel wins, `wornColors` shift ramps;
  `runtime/render/sprites/baked-gear.ts`); `sprite.wear(slot, item)` for NPCs.
  Hand control: the pixel-art screen's Gear section (try on, Move/Turn/Size on the
  skeleton, See all; `panels/bake/GearSection.tsx`). Claude: `baked_pixel_art`
  with `gear`. `node scripts/make-baked-gear-demo.mjs <project>` writes a bare
  ranger, a helmet, sword, shield and skinned cape. See
  `docs/design/2026-12-10-baked-gear.md`.
- **Screen filters are the project's own post-processing.** A filter is a
  small GLSL program in `filters/<id>.filter.json` (`foliage.filter`) drawn
  over the whole finished picture, after the built-in look (bloom, grade,
  vignette, the 2D screen effects) and before editor helpers, in 3D and 2D,
  in Play and the paused game (game captures included; HTML HUDs stay sharp);
  the editing viewport shows them only with View › Show screen filters, since a
  filter that bends the picture would put handles and clicks off (a
  `capture_viewport` answer says when filters were left out). The contract is one function, `vec4 effect(vec2 uv)`,
  reading `tDiffuse` (the picture, display colors), `resolution`, `time` and
  its declared uniforms (number, color, switch). Filters draw in `order`; one
  that does not compile is skipped, never black, and its errors, in the
  fragment's own line numbers, go to the Console and back to the AI (the
  `sliders` tool compiles a filter before writing it). Tuning controls drive
  them (`filter:<id>` targets: a uniform or `enabled`); the scene's Look lists
  them (on/off, order, their settings); game code adds its own with
  `game.look.addFilter(id, { fragment, uniforms })`. Reference and three
  example filters: `engine_reference("filters")`. See `src/shared/filters`,
  `src/runtime/render/world/filters.ts`, `src/runtime/filters.ts`,
  `src/renderer/src/filters`.
- **Your own files come in through Import…** (Assets panel, File menu,
  the empty-world cue) or by dragging them from the file manager onto
  Assets (into the folder under the pointer; `assets/` at the root) or onto
  the viewport (into `assets/`, then placed like a drop from Assets). The
  main process copies them into the project: never overwriting (a taken name
  becomes "name 2.png"), without copying files already in the project, no
  folders yet, at most 200 files, 200 MB each and 1 GB per import.
- **Objects copy and paste through the clipboard.** Copy, Cut and Paste
  (Mod+C, Mod+X, Mod+V; Paste in place Mod+Shift+V; Edit menu, right-click
  menus, Find) put objects on the system clipboard as text
  (`foliage.clipboard`): they paste where the pointer is, standing on the
  surface under it, in the same scene, another one or another project opened
  later, as one undo step. Copies of reusable objects stay copies (their
  originals travel along and are added to a project that lacks them), and the
  files they use are brought over from the project they came from. See
  `src/renderer/src/world/clipboard.ts`.
- **Scenes sync both ways.** Edits in the editor autosave to the scene file;
  when an agent (or any tool) edits the file, the viewport reloads it as an
  undoable step.
- **What Foliage can do is found where people look.** One list of how-to
  entries (title, one sentence, where it lives, how to start it by hand, the
  request for the AI, the words newcomers use, a picture drawn by the engine)
  feeds the Make screen (title bar: everything you can make, 2D or 3D first,
  each with "Make it" and "Ask the AI", which only fills the chat box), Find's
  answers to questions ("dead cells", "make it rain", "why is it dark"), the
  "?" in each inspector section and screen header (one sentence, a picture,
  "Show me" pointing at the controls in turn, "Ask the AI about this"), and
  the AI panel's suggestions (fitted to the game and the selection) and its
  "Yours to change by hand" line after each turn. Guided flows join places
  for things with several steps: "Pixel character from a 3D model" (a model,
  including a built-in adventurer made by `src/shared/bake/adventurer.ts`, its
  animations, the look with a live bake, baking, made playable) starts from
  Add, a 2D character's "Use my own art…", a model's menu, Find and Make. The
  first run offers a demo, a 2D game and a 3D game, one click each, ending in
  Play. Areas add entries in `src/renderer/src/learn/entries/` (format in
  `src/renderer/src/learn/README.md`).
- **The plan lives on boards.** The Plan screen shows `boards/*.board.json`:
  cards (story beats, quest steps, systems...) with statuses, joined by
  arrows that can branch. The user and the agent both edit them; the agent
  reads a board before building, marks cards built and notes what it made
  and where. Nothing on a board runs.
- **Connections are optional outside services** (Settings, Mod+,). The first
  is PixelLab, an AI pixel art service: with the user's own PixelLab token the
  agent can ask it for detailed characters, animations and tilesets, asking
  before anything spends credits, and bring results in as images and sprite
  sheets. Tokens are per user, encrypted with the system's secure storage in
  the app's user-data folder, never in a project and never shown to the agent.
  Nothing about a connection reaches the agent until one is connected.
- **3D tools (Blender) are built in.** A Blender already installed (4.2 or
  newer) is found by itself (registry, install folders, Steam, Store, `PATH`;
  on macOS and Linux their usual places), verified by running it, and used;
  otherwise Foliage downloads its own copy (official Blender 5.2 LTS build,
  checksum pinned in Foliage, about 390 MB, once per computer) the first time
  it is needed, after one "Get them" / "Not now" question in the conversation
  (or Download now in Settings). Settings → 3D tools shows which one runs, can
  check again, use another installation or Foliage's own, remove the copy,
  and holds the license note. The
  agent then makes 3D models with one tool, `run_blender`: a Python script
  with the engine's `foliage` helper runs headlessly in Blender (factory
  settings, offline, writing only inside the project), the script is saved
  next to its model (`assets/models/sword.blender.py` makes `sword.glb`, and
  re-running it replaces only that model's files), and the agent gets preview
  pictures and facts (size in meters, triangles, clips) back. Blender runs
  without asking in "Edit automatically" and "Full auto"; "Ask first" asks,
  as for every action, and Settings → 3D tools can turn asking back on.
  The same Blender also turns **FBX, OBJ (with its .mtl) and Collada (.dae)
  files** in the project into a `.glb` beside them, in the background
  (animations, skeleton, materials and embedded textures kept; centimeter
  files scaled to meters): when a project opens and whenever such a file is
  added or changed (dropped in, imported, written by Claude), never over a
  file it didn't make. Assets shows how each went ("Convert to glTF" / "Convert
  again", or "Get Foliage's 3D tools" while they aren't there); placing the file places
  its `.glb`; `describe_model` on the file converts it for the agent.
  See `src/main/blender/README.md`.
- **Agents can also drive the live editor** through engine tools
  (`mcp__engine__*`): describe the scene, create/update/delete entities,
  select things and capture the viewport. These go through the same command
  path as your own edits, so they show up instantly and can be undone. They
  can also check the game's code, play and stop the game, read its state and
  console, send it input actions and capture what it shows, so an agent can
  test its own work. Board tools let it read and update the plan.
- **Frames are measured.** The runtime's frame profiler (`src/runtime/perf`)
  adds up CPU time per stage (physics, game code, animation, moving objects,
  shadows, drawing, particles, the look) and, with timer queries, GPU time per
  pass, plus draw calls, triangles and stutters. A click on the fps number
  while playing (or Find: "Frame time") shows it; the game's stats carry it as
  `breakdown`, so the AI's game state has the same numbers. One walk of the
  scene per frame (`render/scan.ts`) recomputes only what moved and gathers
  what shadows, the sun, instancing and lights need; shaders compile in the
  background, several at once (`render/warmup.ts`): before the first frame of
  Play, behind the loading screen and in their final form (once every
  material's files are read), when new things appear in the editor, and before
  a picture is taken. Something new in a running game (an enemy, a weapon)
  shows a few frames later instead of stopping the game for its shader, and what is on
  screen is drawn with a shader that is ready until its new one is. A graphics driver that takes long over a shader
  goes on working after it says it is ready, and a first draw meanwhile stops the page: then new shaders are
  used once it is quiet (`render/warmup.ts`, SLOW_MS). What the first update of a scene builds, and
  its first frame, are done behind the loading screen too (`finishOpening` in `game.ts`). Lit shaders carry wet
  weather, indoor light and the pixel look only once a game uses them (`render/extras.ts`). Noise in shaders takes
  its random numbers from `latticeHash(cell)`, or `latticeCell(cell)` before another hash, which are alike on every
  graphics card (`render/lattice-hash.ts`). How many lights there
  are is part of every lit shader, so shaders have places for more lights than shine now,
  filled with dark stand-ins, and bigger ones are made in the background before they are
  needed (`render/light-room.ts`): lamps, shots and explosions come and go freely. Low quality also draws one
  pixel per CSS pixel and lets 6 lights shine at once. 2D shadows cost
  nothing while off; on a busy dungeon (21 lights, 40 blockers) about 0.5 ms
  of GPU and 0.4 ms of CPU per frame at Medium.

### Measuring performance

Run `npm run bench:perf -- --stress` with other builds and tests stopped. The benchmark
opens one Windows or macOS editor window at a time with temporary settings and fresh copies
of the small games in `src/test-projects`. It uses no AI credits. Keep the same display and power settings between runs.
Use `--demo "Top-down map"` to measure just the top-down game. The others
are Lantern platformer and Capsule rings. The map (`src/test-projects/top-down-map`)
measures normal play with the 2D kit, a custom palette and a painted island.
Synthetic stress workloads run in Lantern platformer and Capsule rings.
Use `--restarts 10` for a longer series (default 3, allowed 1–100). Without `--stress`
it skips the synthetic workloads. Each run prints the location of its logs and `results.json` in
`.shots/perf/`. Keep a copy of any results you need before running `npm run clean`.

**Long frames.** Every running game notes frames that take longer than 50 ms and what they
waited for: shaders (with what changed, "point lights 2 to 3"), pictures and shapes sent to the
graphics card, a stage of the frame, a script (`src/runtime/perf/stalls.ts`). The longest stop
over 100 ms is told in plain words under Frame time and in the performance advice agents get from
`play_game` with mode running, and `window.__foliageStalls.list` has them all. To look for them,
run `npm run bench:smooth`: it plays the demos, test projects and (where they are) benchmark games by
script, in the editor and as web exports, shows everything in the project once, lets lights
come and go, and prints each long frame with its cause and the steady frame time.
`-- --first-run` plays as on a computer whose graphics driver has not seen the game's shaders (it keeps
them between runs otherwise, also with empty settings), `-- --games storm,castle` takes only some, `-- --project <folder>` plays a copy of any
project, `-- --where web` or `editor` one place, `-- --gl` times every graphics call for a stop nothing else
explains, `-- --trace` keeps a CPU profile, `-- --out before.json` keeps the numbers and
`-- --engine <folder>` plays with the engine of another version (its `src/`, and a `node_modules`
beside it), to compare with. The web page runs in Chrome with its protection on, as a player's does:
shaders can take 10 times as long there as in an automated browser without it.
What was found and fixed with it: `docs/research/2026-12-22-smooth-play.md` and `2026-12-23-first-run.md`.

Run `npm run bench:perf -- --startup-memory` separately to sample editor and
process memory during open and first Play. Samples roughly 50 ms apart can miss
brief peaks. The report includes click to first draw and click to the first
observed response (starting the game or moving). The second interval includes
time for the driver to notice the draw and send input. `probeToStateMs` starts
just before the driver sends input. Use ordinary runs for latency comparisons.

Use `npm run bench:perf -- --memory-smoke` for a quick disposal check. For an
hour of measurements, use `npm run bench:perf -- --memory` with other builds and
tests stopped. Both default to Capsule rings. Each cycle edits and plays the main
game, switches to a separate experiment, edits and plays it, and returns to verify
the earlier edit. The probe checks that Stop disposes the game, removes the frame
and empties the World. It samples the editor after garbage collection and writes
a snapshot per cycle before continuing. The long run reports medians for each
third of the run. A rise warrants investigation. Working sets can include shared
memory, and a short run alone cannot establish a leak. The benchmark stops above
8 GiB of sampled working sets or half the machine’s RAM, whichever is smaller.

To investigate growth, run `npm run bench:perf -- --memory-control idle`, then
repeat with `play` and `switch`. Each run takes 40 samples after three warm-ups.
The first repeats the memory probe alone, the second edits and plays twice per
cycle in one project, and the third switches twice without playing. Look at
the editor’s private bytes, heap and backing storage as well as total working
sets. The report separates the editor, browser, GPU and utility processes
from other renderers that may stay alive after Stop. The controls take
different amounts of time. Compare growth per cycle.
Use `--memory-control mixed --cycles 90 --gc-every 10` for a shorter combined
run with fewer forced collections. Keep the collection intervals identical when
comparing results.

For a run without attaching the editor debugger or forcing garbage collection, use
`npm run bench:perf -- --memory-control mixed --cycles 90 --no-editor-gc`. Omit
`--gc-every` in this mode. The report tracks which processes hosted Play and
inspection frames. After both frames leave, it samples the app again immediately
and after 3 and 12 seconds. Compare these idle samples separately from memory
during repeated switches. A renderer can exit several seconds after Stop.

Use `--trace` for separate local Perfetto traces (`.pftrace`) of first Play, the last
unchanged restart, the code edit and live Tuning. Recording begins before the game frame
exists. Match `BackgroundCompileTask::Run` and `v8.streamingCompile.complete` against the
`foliage:entry` and `foliage:engine` marks. Background compilation can overlap transfer.
Trace recording adds overhead and can include local file paths. Compare speed with tracing off.
In the normal report, `renderer.webglMs` times the WebGL renderer constructor and
`renderer.studioEnvironmentMs` times the neutral reflection map, or is null if skipped.
These are parts of startup, already included in the elapsed times.

Compatible Play builds serve Rapier’s embedded WebAssembly as a separate local
file. Each Play frame still creates its own physics world. If the package format
changes, the build retains the original embedded module. Exports build independently.

The first Play click happens as soon as the editor opens. The build starts in the background
while the project opens, so part of it can overlap the wait for the first frame. Each restart
is another Stop and Play with no edits. The driver records the actual click and first frame
timestamps, six profiler windows after warm-up, idle viewport draws and a separate pan and
zoom test that waits for the GPU. In report version 2, each start includes time in the
editor (save checks, waiting for a build and frame setup), navigation through module loading,
physics, runtime creation, project files, scene load and the first draw. `load` breaks down the
scene interval. Use the named fields. Some work overlaps, and rounding affects short intervals.

Electron omits game scripts from the browser's resource timing list. In automation, the main
process records the time to prepare each script response. `bundle.requests` covers the period
from the game frame's navigation to the first draw. If exactly one request began in that period,
`bundle.responseToEntryMs` measures the remaining time through transfer, compilation and
scheduling. A null value means there was no unique request to attribute. Preparation can
round to 0 ms. The build duration includes hashing and retaining the compiled bytes.

Play builds the engine separately. On Windows and macOS, opening another game
or experiment can reuse the same compiled engine files. The cache holds one
engine location. A change to its runtime, shared sources or dependencies clears
it for the next open. Watch failures disable reuse. Projects keep separate
compilers, live values and source maps for their own code. Each new game frame
creates fresh state. Incompatible package imports use the combined build.
Exports keep their own build path.

The editor build generates a 512 KiB particle atlas. Play loads it alongside
the scene’s assets when needed. If the file is unavailable, the runtime draws
the same shapes locally, as it does in a standalone game.

After the last unchanged restart the driver edits a behavior **in the temporary copy**, then
checks that the changed code rendered and the editor received the updated description.
`edit.inspections` lists hidden inspection frames mounted after the change. Expect an empty
list for a normal automatic restart. `edit.editMs` includes file watching
and automatic restart. In a separate Play, `tuning.commandToDrawMs` records four Tuning tool
commands through the first render with each new exposure, including local command dispatch.
`tuning.repeatMs` is the median of the last three. `tuning.frames` splits out renderer time,
including the lighting setup and draw calls, and records the WebGL program count before and
after each updated frame. These are elapsed CPU times and can include waiting on the GPU.
Both edit and Tuning measurements end in the game frame, independent of how often the driver polls it.

With `--stress`, each game workload starts in a new Play. Lantern platformer draws 256 animated runners
and scrolls a 2,048 × 256 tilemap at 64 cells per second. Capsule rings adds 100, 1,000 and
10,000 static boxes without physics in stages, flies over a 2,048 × 2,048-cell 3D terrain and
tests 48 seeded campfires sharing the effect light pool. The flyover checks main-camera ground
draws and changes in terrain detail. It excludes collision, horizon and terrain shadow casting.
Spawning and warm-up are outside the measured windows. Tilemap chunk and
quad counts describe the retained map at the end of the run. Particle counts are a final sample.

After Capsule rings stops, the editor renders a synthetic 300-turn chat. The benchmark times
60 updates from changing the store to observing the new text in the DOM, after six warm-ups.
It checks both scroll modes and an edit to the first row. This excludes network, model time
and painting. Finally it times two simultaneous scripted experiments from Send through both
undo checkpoints. It checks independent editor processes, different edits on disk and an
unchanged original scene. Memory is a sample of each remaining editor after the replies finish.
The benchmark disables live model calls even if it runs out of scripted replies.
See [the performance plan](docs/design/2026-12-11-finish-and-share.md) for remaining workloads.

## The name

The engine was called "Agentic Game Engine" until November 2026 (this
repository's folder still has that name). New files use the new names;
everything written before is still read, and migrated in place:

- **Projects**: `agentic.project.json` and `.agentic/` become
  `foliage.project.json` and `.foliage/` the first time a project is opened
  (undone if any step fails, so the project still opens); the `format` ids
  inside files (`agentic.scene` → `foliage.scene`, sprites, boards, rigs,
  controls, pixel documents, bake recipes) are read as the new ones and
  written as such the next time each file is saved. Projects stay where they
  are, including the old default folder `Documents/Agentic Projects`, whose
  demo copies are still found.
- **Settings**: the user-data folder (`<appData>/Agentic Game Engine` →
  `<appData>/Foliage`) is copied over on the first start (recent projects,
  demo copies, window layout, connections, installed animation packs, Blender
  settings), and the editor's localStorage keys (`age.*` → `foliage.*`).
- **Blender scripts** saved in projects keep working: the helper is
  `foliage` now and still answers to `age`.

See `src/shared/naming.ts`, `src/main/project/migrate.ts` and
`src/main/user-data-migration.ts`; `src/main/naming.test.ts` fails if the
old name shows up anywhere else.

## License

Foliage is open source under the [MIT License](LICENSE). Games you make with it are yours.

Two exceptions: the scripts that run inside Blender (`src/main/blender/python`) are GPL-3.0-or-later,
like Blender itself, and bundled art, fonts and packages keep their own licenses (see Credits).

## Credits

The animation packs that come with the app are the Universal Animation
Library and Universal Animation Library 2 (Standard) by
[Quaternius](https://quaternius.com), released under CC0 1.0 (public
domain); each pack's own license text ships next to it in
`resources/motion-packs/<pack>/LICENSE.txt`.

The pixel look's font is Tiny5 by Gissio
([font_tiny5](https://github.com/Gissio/font_tiny5)), under the SIL Open
Font License 1.1; it is inlined in `src/runtime/gameplay/pixel-font.ts` and
its license is `src/runtime/gameplay/fonts/Tiny5-OFL.txt`.

## Development notes

- `node scripts/shot.mjs --name <id> [--project <dir> [--template 3d|2d |
  --demo <id>]] [--eval "<js>"]` launches the app's automation build (optionally creating the project from a template or a demo; new
  projects and demo copies made in the app go to
  `.shots/user-data/<id>/projects`, never Documents), runs the JavaScript and
  writes `.shots/<id>.png` and the result to `.shots/<id>.json`. Its build
  exposes the stores as `window.__foliage` (see `src/renderer/src/lib/dev-hooks.ts`;
  `npm run dev` has them too, normal production builds do not). With
  `FOLIAGE_SHOT_QUIET=1` in its environment the window opens off-screen without
  taking focus and keeps drawing there (capture runs that leave the screen alone).
  `src/main/dev-automation.ts` lists the environment variables behind it,
  including Engine RPC calls (the agent's tool path) without an agent. The
  main process's development seams (that automation, the PixelLab fake,
  other pack and project folders) are compiled out of normal builds
  (`src/main/dev-seams.ts`, `electron.vite.config.ts`).
- `node scripts/runtime-harness.mjs --project <dir>` runs a project on the
  game runtime outside the editor, with scripted input and screenshots.
- `node scripts/live-bench.mjs --plain-permission edits` previews the game
  comparison without calling Claude. Use `--jobs 1` for isolated timings or
  up to four sessions in parallel for throughput. To recover an interrupted
  run, pass `--resume <path-to-report.json>` with the same prompts, model,
  permission, Git and Undo options. A completed build and follow-up count
  even if a check failed. Back up the report and pictures before cleanup.
  See the [December trials](docs/reviews/2026-12-12-finish/README.md) for
  an example and the opt-in required for real subscription calls.
- The tools clean up after themselves (`scripts/lib/housekeeping.mjs`).
  `shot.mjs`, `npm run test:ui` and `live-bench.mjs` share one automation
  build per state of the sources (`.shots/build/app-<hash>`, rebuilt only when
  `src/` or the build config changed). Each run removes its user data, temp
  projects and bundles when it ends, also when it fails or is stopped (`--keep`
  keeps them), and keeps only its pictures, JSON and reports. Every run first
  prunes `.shots`: outputs older than 7 days go, then the oldest while it is
  over 2 GB. `npm run dist` removes `release/app-build`, the unpacked app
  (kept with `--dir` or `--keep`) and other versions' folders, so only the
  newest installer stays. Unit tests run with the OS temp folder pointed at one
  folder per run, removed at the end (`scripts/lib/vitest-temp.mjs`). All
  deletes remove junctions and links as links, never what they point to.
- `node scripts/test-models.mjs` writes the procedural test models;
  `node scripts/make-bake-models.mjs [--out <folder>]` the models the pixel-art bake
  is checked on.
- `node scripts/make-motion-packs.mjs <UAL1 .zip> <UAL2 .zip>` builds the
  animation packs the app ships pre-installed (Quaternius' Universal
  Animation Library 1 and 2, CC0) into `resources/motion-packs`: animation
  only (no mannequin mesh, unchanged tracks dropped), with each pack's
  license text, clip index and manifest: 5.8 MB (6,052,144 bytes) for 172
  clips (86 animations, each in place and with root motion). The output is
  checked in; re-run it only to change how packs are made.
- `node scripts/make-lantern-platformer-art.mjs` regenerates the Lantern platformer
  pixel art and sprite sheets (deterministic);
  `node scripts/make-lantern-platformer-rig.mjs` its layered hero and Warden;
  `node scripts/make-topdown-ranger.mjs <folder>` a top-down layered
  character in 8, 4 and isometric directions.
- `RIG_BENCH=1 npx vitest run src/main/rig-dev/bench.test.ts` renders the
  layered-character contact sheets (rotation sweeps, hero comparison, starter
  motions, splits of flat sprites, timings, directions) into `.shots/rig-bench`
  and prints the motion checks.
- `node scripts/agent-smoke.mjs --live` runs a short end-to-end check of the
  agent host against your real Claude Code installation (uses a little of
  your subscription quota).
- Set `location.hash = '#gallery'` in the app to see the UI component gallery.
- **Packaging** (no installer is configured yet). Besides `out/`, a
  packaged app needs, outside the asar archive:
  - `<resources>/engine/` with `runtime/` (src/runtime), `shared/`
    (src/shared) and a `node_modules/` holding three, @dimforge/rapier3d-compat
    and zod: Play bundles game code from these real files
    (`src/main/game/engine-paths.ts`);
  - esbuild with its native binary for the platform, unpacked (it reads
    files directly; it builds the game code);
  - for the type check of game code, in that engine `node_modules`:
    `@types/three`, `@types/webxr`, zod's `.d.ts`/`.d.cts` files and
    `@typescript/typescript-<platform>-<arch>` (TypeScript's native compiler);
  - the five decoder files for compressed models, inside that engine
    `node_modules`: `three/examples/jsm/libs/draco/draco_wasm_wrapper.js`,
    `draco_decoder.wasm`, `draco_decoder.js` and
    `three/examples/jsm/libs/basis/basis_transcoder.js`,
    `basis_transcoder.wasm` (`src/main/game/decoders.ts`; meshopt needs none);
  - `<resources>/motion-packs/` with the pre-installed animation packs (copy
    `resources/motion-packs` of the repository; see make-motion-packs above).
  The Blender helper (`src/main/blender/python/*.py`) and the paint-script
  sandbox page are bundled into the main process and need nothing extra.

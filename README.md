# Agentic Game Engine

An AI-first game engine and editor. You describe what you want to a coding
agent; it builds the game in your project folder while you watch and adjust
the world in a live viewport (3D or 2D), press Play to run it right there,
and tune its mechanics with sliders instead of code.

The first supported agent is **Claude Code**, driven through the Claude Agent
SDK using the copy of Claude Code already installed and signed in on your
machine. The engine never handles credentials.

## Running

```sh
npm install
npm run dev        # start the editor with hot reload
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run typecheck` | Type-checks the main process and the renderer |
| `npm test` | Runs the unit tests |
| `npm run build` | Production build into `out/` |
| `npm start` | Runs the production build |
| `npm run verify` | Typecheck, tests and build |

Requirements: Node.js 22.12+ and, for the agent panel, Claude Code
(`claude --version` should work in a terminal).

## How it fits together

```
src/shared     Contracts used by every process: scene format, pure scene
               operations, behaviors, play protocol, IPC channels, agent
               events, engine RPC
src/main       Electron main process: window, project files and watching,
               building and serving the game, the agent host (Claude Code via
               the Agent SDK)
src/preload    Sandboxed bridge exposing the typed IPC surface
src/renderer   The editor UI: shell, viewport (three.js), panels, stores,
               the play controller that hosts the running game
src/runtime    The game runtime (three.js + Rapier physics): what a game is
               made of when it runs. Project code imports it as "engine"
src/templates  The bare project templates (3D game, 2D game): a main scene
               with a camera and a light, nothing else
src/demos      Finished demo games, opened as copies: Ring Runner (a
               third-person ring hunt), Lantern Hollow (a lit pixel-art
               platformer); each folder is a project plus its card picture
```

- **Projects are plain folders.** A project is identified by
  `agentic.project.json`; scenes are `*.scene.json` files, input actions
  live in `controls.json` and plans in `boards/*.board.json`. Game code is
  TypeScript running on the built-in runtime. New projects start from a
  bare template, 3D game or 2D game: set up for that kind of game, with no
  content, code or plan yet. Demos are finished games to play and take
  apart: opening one copies it to `Agentic Projects/Demos/<name>` in
  Documents (a new folder each time; when a copy exists the user chooses
  between opening it and a fresh copy), after which it is an ordinary
  project. Inside the editor the agent gets the engine reference in its
  system prompt; projects carry a short `AGENTS.md` and, for agents working
  outside the editor, the full reference in `.agentic/ENGINE_GUIDE.md`
  (rewritten on open when the engine changed).
- **One window, several screens.** The title-bar switcher moves between the
  World (the scene editor and the game), the Plan (Mod+B) and the Controls
  (Mod+6). Screens cover the scene editor but leave the agent panel beside
  them; the sprite sheet editor opens the same way for one image or sheet.
- **Mechanics are behaviors.** A behavior is a module under the project's
  `behaviors/` folder, written by the agent and attached to entities. It
  declares its tunable parameters, and the inspector shows it as a card with
  plain controls. Parameter edits reach a running game immediately.
- **Play runs the game in the editor.** The project's code is bundled with
  the runtime (esbuild) and served to an isolated page (`age-game://`) shown
  over the viewport. The page has its own origin and no access to the editor
  or to engine IPC. Its logs and errors appear in the Console panel, mapped
  back to project files.
- **2D is a scene mode.** A 2D scene is laid out on the XY plane and edited
  in a flat view with pixel-grid snapping; physics runs on the z = 0 plane
  and Z is only draw order. Sprites are images or sprite sheets
  (`*.sprite.json`: frames, animations, pivot, optional normal map for
  lit pixel art), cut and animated in the sprite sheet editor.
- **Games read actions, not keys.** `controls.json` names the game's
  actions (move, jump, ...) and what triggers them on keyboard, mouse and
  controllers. The Controls screen rebinds them, with a "try it" mode;
  changes reach a running game immediately.
- **Your own files come in through Import…** (Assets panel, File menu,
  the empty-world cue) or by dragging them from the file manager onto
  Assets (into the folder under the pointer; `assets/` at the root) or onto
  the viewport (into `assets/`, then placed like a drop from Assets). The
  main process copies them into the project: never overwriting (a taken name
  becomes "name 2.png"), without copying files already in the project, no
  folders yet, at most 200 files, 200 MB each and 1 GB per import.
- **Scenes sync both ways.** Edits in the editor autosave to the scene file;
  when an agent (or any tool) edits the file, the viewport reloads it as an
  undoable step.
- **The plan lives on boards.** The Plan screen shows `boards/*.board.json`:
  cards (story beats, quest steps, systems...) with statuses, joined by
  arrows that can branch. The user and the agent both edit them; the agent
  reads a board before building, marks cards built and notes what it made
  and where. Nothing on a board runs.
- **Agents can also drive the live editor** through engine tools
  (`mcp__engine__*`): describe the scene, create/update/delete entities,
  select things and capture the viewport. These go through the same command
  path as your own edits, so they show up instantly and can be undone. They
  can also check the game's code, play and stop the game, read its state and
  console, send it input actions and capture what it shows, so an agent can
  test its own work. Board tools let it read and update the plan.

## Development notes

- `node scripts/shot.mjs --name <id> [--project <dir> [--template 3d|2d |
  --demo <id>]] [--eval "<js>"]` builds the app into an isolated folder,
  launches it (optionally creating the project from a template or a demo; new
  projects and demo copies made in the app go to
  `.shots/user-data/<id>/projects`, never Documents), runs the JavaScript and
  writes `.shots/<id>.png` and the result to `.shots/<id>.json`. Its builds
  expose the stores as `window.__age` (see `src/renderer/src/lib/dev-hooks.ts`;
  `npm run dev` has them too, normal production builds do not).
  `src/main/dev-automation.ts` lists the environment variables behind it,
  including Engine RPC calls (the agent's tool path) without an agent.
- `node scripts/runtime-harness.mjs --project <dir>` runs a project on the
  game runtime outside the editor, with scripted input and screenshots.
- `node scripts/make-lantern-hollow-art.mjs` regenerates the Lantern Hollow
  pixel art and sprite sheets (deterministic).
- `node scripts/agent-smoke.mjs --live` runs a short end-to-end check of the
  agent host against your real Claude Code installation (uses a little of
  your subscription quota).
- Set `location.hash = '#gallery'` in the app to see the UI component gallery.

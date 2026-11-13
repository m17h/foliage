# Agentic Game Engine

An AI-first game engine and editor. You describe what you want to a coding
agent; it builds the game in your project folder while you watch and adjust
the world in a live 3D viewport, press Play to run it right there, and tune
its mechanics with sliders instead of code.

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
src/templates  Files copied into new projects (starter scene and behaviors)
```

- **Projects are plain folders.** A project is identified by
  `agentic.project.json`; scenes are `*.scene.json` files. Game code is
  TypeScript running on the built-in runtime.
- **Mechanics are behaviors.** A behavior is a module under the project's
  `behaviors/` folder, written by the agent and attached to entities. It
  declares its tunable parameters, and the inspector shows it as a card with
  plain controls. Parameter edits reach a running game immediately.
- **Play runs the game in the editor.** The project's code is bundled with
  the runtime (esbuild) and served to an isolated page (`age-game://`) shown
  over the viewport. The page has its own origin and no access to the editor
  or to engine IPC. Its logs and errors appear in the Console panel, mapped
  back to project files.
- **Scenes sync both ways.** Edits in the editor autosave to the scene file;
  when an agent (or any tool) edits the file, the viewport reloads it as an
  undoable step.
- **Agents can also drive the live editor** through engine tools
  (`mcp__engine__*`): describe the scene, create/update/delete entities,
  select things and capture the viewport. These go through the same command
  path as your own edits, so they show up instantly and can be undone. They
  can also check the game's code, play and stop the game, read its state and
  console, send it input and capture what it shows, so an agent can test its
  own work.

## Development notes

- `node scripts/shot.mjs --name <id> [--sample] [--eval "<js>"]` builds the
  app into an isolated folder, launches it, and writes a screenshot to
  `.shots/<id>.png`. The stores are exposed as `window.__age` for scripting.
- `node scripts/agent-smoke.mjs --live` runs a short end-to-end check of the
  agent host against your real Claude Code installation (uses a little of
  your subscription quota).
- Set `location.hash = '#gallery'` in the app to see the UI component gallery.

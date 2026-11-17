# Foliage review: the AI side and how AI work and hand work fit together

Reviewer: opus-2 (AI integration). Read-only review. I did not launch the app and did not run any live Claude turns.
I ran the agent unit tests (22 files, 132 tests, all passing) and the tool-budget test with its size dump.

## Verdict

The engine does give Claude real things plain Claude Code lacks:
- a live, undoable scene;
- one-call high-level builders (dressed tile maps, planted terrain, `set_up_character`, the gameplay kit);
- ways to perceive the result: viewport, game and editor pictures, effect contact sheets, spectrograms, material previews;
- a scripted play-test.

The owner's own scripted "ideal path" runs show what this can do: a 3D village in 12 calls and 25 s, a platformer in 5 calls and 16 s (`.shots/aispeed/bench2-results*.json`). The owner's real session took 13 minutes and 73 tool calls, wrote 83,000 characters and produced glitchy movement (`scripts/live-bench.mjs:136`). **The engine's potential is real. The problem is that Claude does not reliably take the short path.**

The main causes are on the AI side:
- **Too much surface.** Every model request carries 53 tools (68k characters, about 45% of it pixel-art and layered-character authoring) plus 16.6k characters of dense prose.
- **Several overlapping routes per request,** and a few contradictions in the guidance.
- **No type information.** `check_game_code` only checks syntax.
- **A play test that can't see game state.** It reports positions and animations only.

On the hand-and-AI side there are two correctness problems that directly undercut "the user keeps creative control":
1. `update_entity` replaces whole components, including the whole `behaviors` map. An AI tweak can silently wipe other behaviors and values the user tuned by hand.
2. "Undo Claude's changes" also reverts the user's own edits made during the turn, and Claude is never told the undo happened.

The newest safety work (restore points, locks, shell file checks) is carefully engineered and well tested. But it is heavier than its value in places, and it misses these two more common failure cases.

## What works well (brief)

- **Live, undoable engine tools with batches.** Batches are one undo step and validate everything before changing anything (`engine-tools.ts:122-131`, `handler.ts:195-214`). Errors say what is allowed at that spot (`compact-tools.ts`).
- **Perception tools for things Claude can't otherwise see or hear.** `view_effect`, `describe_sound`, `material_preview`, `terrain_view`/`tilemap_view` with coordinates, `capture_editor`. Plain Claude Code has nothing like these, and they are genuinely good ideas.
- **High-level, data-first builders.** The gameplay kit is about 60 parameterized behaviors, with `links` for wiring objects together without code. Dressed `tilemap_create` and `terrain_create` exist. `set_up_character` turns a sprite or model into a playable character in one call. The results are data the inspector can edit, not TypeScript. This is the right design for the vision.
- **The reference is generated from the same metadata the engine uses.** The gameplay listing is checked against the behaviors (`shared/gameplay/reference.ts:1-5`). Compact tool errors are generated from the same zod schemas the tools validate with.
- **Guidance tells Claude to expose tunables.** Behavior parameters need a label, description, unit and min/max (`agent-core.ts:297-300`). The "Yours to change by hand" line after each turn diffs the scene and points the user at what changed (`learn/AgentWhere.tsx:37-48`). Both are good bridges from AI work to hand editing.
- **Isolated sessions.** The user's connectors, plugins and MCP servers are left out (`session-options.ts`). `alwaysLoad` keeps engine tools visible. The budget test also catches schemas Claude Code would silently drop (`tool-budget.test.ts:79-98`). That last one was a real, subtle bug, found and fixed.
- **The restore-point store is solid engineering:** content-addressed, deduplicated, atomic, with link and `.git` safety (`checkpoints.ts`).

## Problems, ranked by severity

### 1. HIGH: `update_entity` replaces whole components, so AI tweaks can wipe hand-tuned values

**Evidence**
- The tool says: "Each supplied value REPLACES the entire component (no deep merge)" (`src/main/agent/engine-tools.ts:55`, `:191`).
- The implementation does exactly that (`src/shared/scene-ops.ts:262-268`, called from `src/renderer/src/engine-rpc/handler.ts:138-143`).
- `create_entity`, by contrast, *merges* over the preset (`handler.ts:116-125`). The two neighbouring tools have opposite semantics.

**Why it matters**
- `components.behaviors` is one component. The natural call for "make the enemy faster" is `{ behaviors: { Enemy: { speed: 5 } } }`. That deletes `Health` and every other behavior on the object.
- It also replaces every other `Enemy` override with just `speed`, which drops whatever the user tuned by hand on that card.
- The same applies to `light`, `sprite`, `collider` and so on. `{ light: { intensity: 5 } }` resets kind, color and range to their defaults.
- The only defence is Claude remembering to call `describe_scene({ ids })` first and re-send everything. That costs an extra call every time, and when it forgets, the user's work is silently lost.

**Fix**
- Make `update_entity` deep-merge `behaviors` per behavior name and shallow-merge other components by default, matching `create_entity`.
- Keep `null` meaning delete. Add an explicit `replace: true` for whole replacement.
- Add a test: updating one behavior's parameter keeps the other behaviors and the other parameters.

### 2. HIGH: "Undo Claude's changes" reverts the user's concurrent hand edits, and Claude is never told

**Evidence**
- The "before" checkpoint is taken when the turn starts (`claude.ts:136-141`). The "after" checkpoint is taken when the renderer finishes the reply (`renderer/src/store/agent.ts:527-535`).
- The undo plan is *every* file that differs between before and after (`checkpoints.ts:492`, `changedPaths`).
- The user is expected to keep working during a turn: "A call may wait a few seconds while the user is dragging something" (`agent-core.ts:29-30`). Pixel Studio and the character editor sit beside the chat by design.
- So any file the user changed during the turn (the same scene, a pixel document, a tile map) is reverted as one of "Claude's changes".
- The `laterEdits` warning only covers changes made *after* the reply (`checkpoints.ts:511`).
- `restoreReply` (`agent.ts:550-564`) only updates the UI. Nothing reaches the Claude session, so on the next turn Claude believes files and objects exist that are gone. It will reference them, or re-create them unasked.

**Fix**
1. Record the paths Claude actually touched during the turn: Write/Edit/MultiEdit paths from the hooks already in `claude.ts:192-221`, files changed by shell commands (`shell-file-check` already computes this), and files written by engine RPC calls.
2. Limit the restore to those paths. Show files that both Claude and the user changed as a conflict.
3. Better still, for the open scene, revert only the `Agent:` undo steps, which the scene store already labels (`handler.ts:190, 211, 221`).
4. Add an `undone` entry to the next `<editor-context>` ("the user undid your reply N; these files are back as before: …").

### 3. HIGH: Code verification is syntax-only, and the engine API is only in prose

**Evidence**
- `check_game_code` says "types are not checked" (`engine-tools.ts:201`). The builder uses esbuild with an inline tsconfig (`src/main/game/builder.ts:121-122`).
- Project templates contain only `scenes/` (`src/templates/2d`, `src/templates/3d`). There is no `tsconfig.json` and no engine `.d.ts`.
- The agent is told it "rarely needs the engine's own source" (`agent-core.ts:94-95`). It writes against roughly 10k characters of prose (`engine_reference("code")`).

**Why it matters**
This is the place where plain Claude Code on a typed library would *beat* Foliage. `tsc` would catch a wrong method name, a wrong argument shape, degrees versus radians in the types, or a misspelt behavior parameter, before anything runs. Here those mistakes only show up as runtime console errors during `play_game`, if the test happens to reach that code path. The guide's own "Common mistakes" list (`agent-core.ts:313-317`) is mostly a list of things types would catch.

**Fix**
- Generate `engine.d.ts` from `src/runtime` and write it into `.foliage/types/`, together with a `tsconfig.json` (refreshed on open, like `ENGINE_GUIDE.md`).
- Run a real type check in `check_game_code` (the TypeScript API in a worker, or tsgo) and return the first 10 errors with file:line.
- Optionally warn about behaviors with zero `params`, which nudges Claude toward editable output.

### 4. HIGH: The play test can't see game state, so "does the game work?" is mostly guessed

**Evidence**
- A snapshot entity holds id, name, enabled, position, rotation, velocity, behavior names, animator state and sprite animation (`src/shared/play.ts:140-155`). `play-test.ts:28-35` prints just these.
- There is no health, inventory, counters, events emitted, collisions, or the state of a door or switch.
- The tool forbids test code: "never add test code to it" (`engine-tools.ts:207`).
- Input is capped at 15 s in total, with no time scaling.

**Why it matters**
Claude can confirm "the player moved". It can't confirm "the coin was collected", "the enemy hurt me", "the lever opened the door" or "the boss dies after three hits", except by squinting at a screenshot. That is exactly the verification gap behind "Claude says it works, but it doesn't".

**Fix**
- Add per-entity `state` to snapshots: kit behaviors expose a small `inspect()` (Health hp/max, Enemy mode and target, Door open, Pickup taken), and `game.inventory` counts.
- Add an `events` log per step (`game.events.emit` names and payload keys).
- Add an `expect` field to `play_game` (`{ "player.Health.hp": "<3", "inventory.coins": ">=1" }`) whose pass/fail lines go first in the report.
- Add `timeScale` (for example 4x) so longer tests fit the cap.

### 5. HIGH: Every model request pays for all 53 tools, and nearly half the tool budget is pixel-art authoring

**Evidence (measured with `TOOL_SIZES` from `tool-budget.test.ts`)**

| What | Size |
|---|---|
| All tool definitions | 53 tools, 68,196 characters (66,267 with splats off) |
| Pixel tools (8) | about 17,900 (`pixel_draw` 2,944, `pixel_create` 2,835, `pixel_view` 2,645, `pixel_reference` 2,212, `pixel_generate` 2,108, `pixel_script` 1,718, `pixel_export` 1,516, `pixel_animate` 1,468) |
| Layered-character tools (5) | about 8,400 |
| Bake tools (2) | about 3,400 |
| PixelLab import | 1,194 |
| Board tools (4), for plans that never run | about 5,100 |
| Per-turn system guide (`buildAgentSystemGuide`) | 16,596 (the README still says "about 13,000") |
| Full `ENGINE_GUIDE.md` | 92,776 |
| Reference topics | 191k in total; `kit2d` 20.4k and `gameplay` 20.3k per read |

**Why it matters**
- That is roughly 22k tokens of Foliage overhead on top of Claude Code's own preset, re-read on every model request. The owner's first session made about 75 requests in one turn.
- Caching makes this cheap per token, but it still eats subscription limits. A 3D user asking "make the jump higher" pays for `pixel_reference` and `edit_character` too.
- More tools also means more chances to pick the wrong one.
- The total budget has been raised four times (`tool-budget.test.ts:16-31`: 60k → 70k → 79k → 72k). It works as a ratchet, not a limit.

**Fix**
Choose toolsets deterministically per turn, from context, *not* through on-demand tool search. The README's worry about the model concluding a tool is missing applies to search, not to this.
- 3D projects get no pixel, layered-character or bake tools unless the user opens Pixel Studio, the character editor or the bake screen, or names pixel art.
- Boards only when a board exists or the Plan screen is open.
- Alternatively, put art authoring in an SDK sub-agent ("pixel artist") that has its own tools and guide. The main agent then sees one tool.

Either way, about 30k characters come off every request in most sessions.

### 6. MEDIUM-HIGH: Too many routes for the same request, and the text that chose between them is dead code

**Evidence**
For "a character" alone, the guidance offers:
- the built-in hero;
- a 2D kit hero;
- `builtin:sprout`;
- `editor_command("add:playable-character")`;
- `run_blender` `foliage.character` + `search_motion` + `set_up_character`;
- the same, then `model_to_pixel_art` + `set_up_character`;
- `create_character` (layered character);
- `character_from_image`;
- pixel documents (`pixel_*`, `pixel_animate`);
- PixelLab.

(`agent-core.ts:161-167`, `agent-guide.ts:497-504`, plus the tool descriptions.)

`ART_TOOLS_GUIDE` ("Making art: which way", `agent-guide.ts:773-782`) and the older `ENGINE_TOOLS_GUIDE` (`agent-guide.ts:184-218`) are exported but used nowhere: a grep of `src/` finds only their definitions. `buildAgentSystemGuide` doesn't include them (`agent-guide.ts:790-792`). So the one "which way" table is not in front of Claude.

**Fix**
- Put one decision table in the core with exactly one default per row. For example: 2D → kit hero; "my own look" → bake from the built-in adventurer or Blender; "hand-drawn" → layered character, only when asked. Everything else is "only on request".
- Delete the dead exports.

### 7. MEDIUM: Contradictions and an over-broad "Finish" step

**Evidence**
- **Placing by script.** `place_objects` says "Never compute positions in a script" (tool description). `BUILD_FAST_GUIDE` says "write a script for layouts they cannot express" (`agent-core.ts:87-88`).
- **"Finish" on every route.** "Whatever route you take, **Finish**", and "Finish (every scene)" requires a mood, a vignette, mist or a wash, sound on, a capture, a fix round and a play test (`agent-core.ts:110-127`).
  - This inflates small requests and conflicts with "Keep replies short".
  - Worse, step 2 sets a mood with `set_environment`, which applies "mood first, then sky/fog/look fields merged over it". That can overwrite a look the user set by hand.
- **No tool for a step it requires.** Finish step 3, "Sound: `environment.sound` on", has no tool: the `set_environment` schema is strict and has no `sound` (`engine-tools.ts:70-79`, `handler.ts:338`). Claude has to hand-edit the scene JSON. Likewise the 2D vignette, mist and wash layers (step 2) have no tool; they mean editing `layers` in the scene file.
- **Undocumented undo for the AI.** `editor_command` advertises undo/redo (`editor-tools.ts:22`), and nothing blocks it for the AI (`editor-handlers.ts:42-60` has no entry for undo). An AI "undo" undoes the top of the shared stack, which may be the user's own last step.

**Fix**
- Settle the scripting rule one way.
- Run Finish only for "make a new scene/level" requests, and never change environment or look fields the user set unless asked.
- Add `sound` (and 2D layer presets such as vignette and mist) to `set_environment`.
- Refuse `edit.undo`/`edit.redo` from the AI unless the top step is labelled `Agent:`.

### 8. MEDIUM: Nothing tells Claude to respect hand edits, and it barely knows what they were

**Evidence**
- The context holds only the user's last 5 undo labels (`src/shared/agent.ts:64-65`, `mapping.ts:205`).
- The core never says "keep values the user tuned by hand" (a grep of `agent-core.ts` for "by hand", "tuned" or "user changed" finds nothing on this).
- Locks are the only protection, and they are opt-in, object-level and blunt. Most users will never lock anything.

**Fix**
- At turn start, diff the scene from the end of Claude's last turn to now. `AgentWhere.tsx` already snapshots scenes at turn boundaries.
- Send a compact "changed by the user since your last reply: Enemy 2 › Enemy.speed 3→5, Well moved" in `<editor-context>`.
- Add one core sentence: "Values the user changed by hand are theirs: don't reset them; if your change needs to, say so."

### 9. MEDIUM: Claude and the user share one camera, one selection and one viewport

**Evidence**
- `create_entity` selects the new object unless `select: false` (`handler.ts:191`). This happens while the user may be working on a selection.
- `capture_viewport` `view` "moves the editor camera first (it stays)" (`engine-tools.ts:84`).
- `play_game` takes over the viewport.

**Fix**
- Make AI creations not change the selection by default while the user has interacted recently.
- Render AI captures with an off-screen camera when `view` is given.
- Show a small "Claude is playing the game" bar with a "Back to editing" button.

### 10. MEDIUM: `describe_scene` is unbounded and low on signal

**Evidence**
The summary is id, name, parent, enabled, component *keys* and position for *every* entity, plus the full `environment`, with no cap (`handler.ts:80-89`, `:161-171`). Behavior names are not included, so "find the enemy" needs a second call. Yet the tool says "Call before targeted edits" (`engine-tools.ts:184`). A scene with a few hundred scattered props produces a large result on every call.

**Fix**
- Add a cap with a "… N more" line.
- Add filters (`find` by name, tag, behavior or component; `near: [x, y, z], radius`).
- Include behavior names, and for kit behaviors their non-default parameters.

### 11. MEDIUM: Latency added before the model even starts

**Evidence**
- Every turn spawns a fresh CLI process with `resume` (`claude.ts:252-264`).
- Before that, `discovery.status()` re-probes whenever its 15 s cache has expired (`discovery.ts:82`). Each probe sequentially runs `claude --version` and `claude auth status --json` (`discovery.ts:103-109`). In practice almost every turn starts three Claude Code processes one after another.
- A full project scan for the restore point also runs before the model is called (`claude.ts:136-141`).
- Every Bash or PowerShell call walks the project twice and reads every scene file holding locks (`shell-file-check.ts:95-111`, `:150-176`).

**Fix**
- Cache discovery for the app session and re-probe only after a failure (the code already invalidates on errors).
- Start the checkpoint in parallel with the CLI start, and wait for it before the first tool call, not before the query.
- Consider keeping one streaming query per thread alive while the panel is open.

### 12. MEDIUM-LOW: The lock and file-guard machinery is heavy for what it protects, and does less than the guide says

**Evidence**
- About 650 lines of code (`scene-locks.ts` 141, `scene-lock-guard.ts` 168, `shell-file-check.ts` 193, file-event holds) plus tests.
- It guards Write, Edit, MultiEdit, Bash, PowerShell and BashOutput by predicting results, putting files back and holding file events.
- Yet the file guard only covers `*.scene.json` (`scene-lock-guard.ts:26`, `:74-81`). The core says locks cover "the scene, tile maps, terrain and sliders" (`agent-core.ts:25-27`). That is true only through engine tools; a direct write to a tile map, terrain or slider file is not guarded.
- The background-job path releases the event hold once the call returns (`shell-file-check.ts:165-175`), so the editor can show and autosave a refused change before it is put back.
- `isAiEdit` decides AI versus user by the deprecated `window.event` (`store/ai-edits.ts:24-28`). Async continuations of a user's action during an AI call are therefore treated as AI edits.

**Fix**
- Keep the cheap engine-tool lock check.
- For direct file writes, consider "detect, report to Claude, offer the user a one-click restore" instead of predicting and silently putting files back.
- Make the core's claim match what is enforced.

### 13. LOW: Smaller issues

- **Size-free schemas cost retries.** Compact (loose) schemas such as `pixel_draw`, `sliders` and `play_game.input` mean a first call often fails or needs an `engine_reference` read first. That is fine by design, but the benchmark does not measure the retry rate.
- **Sub-agents are not configured.** No `agents` and no `disallowedTools`. A `Task` sub-agent gets none of the appended Foliage guide but can still use engine tools.
- **Rare items take space in the per-turn core.** The export paragraph (`agent-core.ts:32-35`, already in the tool description), the locks paragraph and the interface vocabulary list could move to tool descriptions and topics.
- **Small doc errors.** `buildEngineGuideFile`'s header lists "Effects and weather" twice (`agent-guide.ts:800-802`). The README states 13,000 characters for the core; it is 16,596.
- **Checkpoint folder skipping.** `SKIP_DIRS` applies at any depth (`checkpoints.ts:44`, `:174`), so a user folder named `build`, `out` or `bin` under `assets/` is silently left out of restore points.

## Editability of AI output

| AI makes… | Editable by hand? | Notes |
|---|---|---|
| Mechanics from the gameplay kit | **Yes**, well | Parameter cards, `links` without code, "Use the original's value". The best part of the design. |
| Custom behaviors Claude writes | **Partly** | Only as far as Claude exposes parameters. The guide asks for it (`agent-core.ts:297-300`) but nothing checks it. Logic in `game.ts` is not editable. |
| Characters (`set_up_character`) | Yes | Behavior parameters plus "Which animation plays when". |
| Levels as tile maps or terrain | Yes | Painted by hand afterwards. The guide pushes tile maps over one-picture levels (`agent-core.ts:84-87`). Good. |
| Effects (`*.effect.json`) | **Coarse only** | Amount, size, color, speed and loop on the component (`effects/EffectSection.tsx:125-153`). Emitters are JSON-only. |
| Sounds (`*.sound.json`) | Coarse | Picker and volume. The recipe is JSON-only. |
| Pixel art, layered characters | Yes | Pixel Studio and the character editor, live beside the chat. |
| Sliders | Yes | But they overlap with behavior parameters already on cards. Without a rule ("a slider only for cross-object or look values"), slider sprawl is likely. |

## Does the engine make Claude better than plain Claude Code?

**What Claude gets here that it would not get outside:**
- live, undoable scene edits;
- validated file writes, with problems reported straight back;
- perception: viewport, game, editor, effect, sound, material and map views;
- a scripted play-test with input actions;
- high-level builders that reach "looks finished" in a handful of calls;
- a generated, accurate reference;
- a plain-language bridge back to hand editing.

**Where it gets in the way:**
- 53 always-loaded tools and 16.6k characters of dense, parenthetical prose on every request;
- several overlapping routes, with no single default per request;
- the mandatory "Finish" ritual;
- syntax-only code checking with no types, where plain Claude Code with `tsc` and a typed library would do better;
- a play-test that can't observe game state;
- replace-semantics edits that make it easy to clobber the user's work.

**Net:** better for scene and asset work when Claude follows a playbook; about equal or worse for game code until types and state checks exist.

## Benchmark (`scripts/live-bench.mjs`)

**Useful as a smoke test.** It uses the real agent path, a fresh scratch project, wall time, model requests, tool calls and pictures, and it has a careful dry-run and cost warning.

**Not useful as a benchmark yet:**
- **n = 1 per prompt.** There are only 4 prompts (`:29-39`). Claude runs are noisy, so one run per prompt can't show improvement.
- **No baseline.** It can't answer the owner's central question: is this better than plain Claude Code? There is no arm with plain Claude Code (an empty folder plus a three.js/Vite template), and no arm with Foliage's tools reduced.
- **Weak success checks.**
  - "Plays" is the regex `/0 errors/` on the report.
  - "Player moved" is `/after step 1[^\n]*moving/` (`:117-118`).
  - "chaser" only waits 3 s and never checks that the enemy closed distance.
  - Nothing checks that requested things exist (coins, enemies, a cloak), that a tile map was used, or how the result looks (the pictures are not scored).
- **First turn only.** The vision is the loop of AI building and the user tweaking, and nothing exercises it. There is no follow-up turn ("make the jump higher", "move the well next to the house") and no check that the user's hand edits survive an AI change.
- **No record of the route taken or of retries** after compact-schema errors.
- **The `.shots/aispeed` runs are scripted call sequences,** not the AI. They are a lower bound on tool time, not a measure of Claude.

**Fix**
- At least 3 runs per prompt.
- An A/B arm with plain Claude Code.
- Per-prompt rubric checks run through `play_game` and `describe_scene` (Enemy with Health exists and its distance to the player shrinks; coins > 0; `tilemap_create` used; HUD present).
- A second "small tweak" turn that measures calls and whether a parameter or slider was used.
- A trap where a hand edit is made before an AI request, checked afterwards.
- Logging of tool route, retry count and tokens.

## Scope creep: candidates to cut or hide

- **Pixel-art authoring suite** (`src/shared/pixel` about 12.6k lines, `panels/pixel` 7.1k, `shared/rig` 5.7k, `panels/character` 6.3k, bake about 6k): roughly 38k lines and 45% of the AI's tool budget. That is about 5 times the gameplay runtime (`runtime/gameplay` 2.9k + `runtime/builtin` 4.8k). Keep it, but make it a contextual toolset or a sub-agent, not always-on.
- **Gaussian splats** (about 19k lines across `shared`, `renderer`, `main` and `runtime`; Brush and COLMAP downloads; World Labs). It is already off by default for the AI. It is a distraction from "make a game" and a large maintenance surface.
- **Boards** (4 AI tools, about 5.1k characters every turn; "Nothing on a board runs"). Merge into one `board` tool, loaded only when boards exist.
- **`export_game` as an AI tool.** Fine to keep: it is small. It could also simply be an `editor_command`.
- **Duplicate guide text and dead exports** (`ENGINE_TOOLS_GUIDE`, `ART_TOOLS_GUIDE`).

## Missing pieces

1. A typed engine API, and a type check in `check_game_code`.
2. Game-state observation and assertions in `play_game` (behavior state, events, inventory, `expect`, time scale).
3. Provenance: "what the user changed since your last turn", plus a rule to preserve it.
4. A restore scoped to Claude's own edits, and Claude being told about undos.
5. A per-parameter tweak path (merge semantics, or a `set_params` operation) so "make it faster" is one safe call.
6. `describe_scene` filters and caps.
7. Contextual toolsets.
8. An A/B benchmark with rubric checks and a follow-up turn.

## Top 5 recommendations, in order

1. **Protect the user's hand work in the data path.** Give `update_entity` merge semantics (deep-merge `behaviors`), add "changed by the user since your last reply" to `<editor-context>`, and add a one-line rule to preserve those values. Block AI undo/redo of non-`Agent:` steps. *(Problems 1, 7, 8.)*
2. **Make "Undo Claude's changes" correct.** Restore only the paths Claude touched, flag conflicts with the user's concurrent edits, and tell Claude in the next turn what was undone. *(Problem 2.)*
3. **Give Claude real verification.** Ship `engine.d.ts` plus a tsconfig and type-check in `check_game_code`. Add behavior state, an events log, `expect` assertions and time scaling to `play_game`. This is where Foliage can clearly beat plain Claude Code. *(Problems 3, 4.)*
4. **Shrink and sharpen what Claude reads every request.**
   - Contextual toolsets, or an art sub-agent: about −30k characters per request.
   - One default route per request type, in one table; delete the dead guide text.
   - Resolve the "script vs no script" contradiction.
   - Run "Finish" only for new scenes and never over a look the user set; add `sound` and 2D layer presets to `set_environment`.
   - Cache discovery for the session.

   *(Problems 5, 6, 7, 11.)*
5. **Turn `live-bench.mjs` into an A/B harness before adding more features.** At least 3 runs per prompt, a plain-Claude-Code baseline, rubric checks through `play_game`/`describe_scene`, a second "small tweak" turn, and a hand-edit-preservation trap. Use it to prove each of the changes above actually moves the numbers.

## Appendix: measurements

- **Tool budget test output** (`TOOL_SIZES` dump): total 68,196 characters, 53 tools; with splats off 66,267 characters, 50 tools.
- **Largest tools:** `pixel_draw` 2,944, `pixel_create` 2,835, `play_game` 2,727, `pixel_view` 2,645, `place_objects` 2,251, `pixel_reference` 2,212, `pixel_generate` 2,108, `edit_character` 2,080, `edit_board` 2,051, `run_blender` 1,970.
- **Per-turn appended guide:** 16,596 characters. **Full `ENGINE_GUIDE.md`:** 92,776 characters.
- **Largest reference topics:** `kit2d` 20,441, `gameplay` 20,258, `characters` 11,264, `code` 10,216, `materials` 9,829, `tilemaps` 9,074, `layers` 9,050. All topics together: 191,004.
- **Unit tests:** `npx vitest run src/main/agent src/shared/agent-guide.test.ts src/shared/scene-locks.test.ts` gives 22 files, 132 tests, all passing.

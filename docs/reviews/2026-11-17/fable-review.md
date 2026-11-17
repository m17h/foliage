# Foliage: senior review of the five reports

Reviewer: fable (senior). Date: 2026-11-17. Repo: `master` at `9452693`, clean.

**How I worked.** I read all five reports in full, then checked their main claims against the code. Read-only: no edits, no app launch, no real Claude turn, no web search. I did not re-run the test suite or the tool-budget dump. I also read the one real in-app Claude session transcript on this machine and the owner's recorded product notes (dated 12–16 November); both turned out to matter.

## Verdict

The five reports are mostly accurate on facts. Almost every critical or high claim I checked holds in the code. Their weakness is the recommendations: taken together they propose cutting things the owner explicitly asked for, adding a Godot-sized backlog, and three large refactors, while none of them noticed that **nobody has measured a real Claude session on the current build**.

The engine is not yet proven better than plain Claude. It is structurally able to be, and the proof is cheap to run (section 5).

---

## 1. Claims checked against the code

| # | Claim (source) | Verdict | Evidence |
|---|---|---|---|
| 1 | About 278k lines, about 31k of them tests (opus-3 §1) | **Confirmed** | My count: renderer 106,659, shared 68,745, runtime 54,149, main 16,939 non-test; 30,850 test lines; 236 `.tsx` files with 52,841 lines. |
| 2 | 10 commits in 5 days, three of 54–73k lines (opus-3 §4.1) | **Confirmed** | `git log --shortstat`: 7a18687 +72,711, 7337ef0 +58,971, b5a4327 +54,387; dates 12–16 Nov. |
| 3 | Splats: 15.7k (opus-1), about 19k (opus-2), 20,760 (opus-3) | **opus-3 is right** | 20,760 non-test lines by path keyword. opus-1 left out `runtime/render/splats` (2,870) and `main/splat` (2,040). I count 59 other files mentioning splats (opus-3 said 53). |
| 4 | Boards 3.8k vs 7.3k, sliders 2.4k vs 4.5k | **Both right** | Different scopes: one panel folder versus all code for the feature. |
| 5 | 2D drag on a tile map moves the whole level (opus-1 #1, "critical") | **Confirmed; severity High, not Critical** | Any flat-view press on a picked object becomes a body drag (`ViewportEngine.ts:1448-1464`, `1596-1609`). Non-sprite meshes always count as hit (`picking.ts:51-58`). Dressing objects are created with `parent: null` (`tilemap/actions.ts:140`, `471`), so they stay behind. The rail shows with no tool on (`TileOverlay.tsx:127-131`). It is one labelled undo step, hence High. |
| 6 | `update_entity` replaces whole components (opus-2 #1) | **Confirmed** | `engine-tools.ts:55`, `:191`; `scene-ops.ts:262-268`. `create_entity` merges (`handler.ts:116-125`). The guide describes `behaviors` as `{ "Name": { param overrides } }` (`agent-core.ts:262-263`), which makes the destructive call the natural one. No recorded case of it happening yet. |
| 7 | "Undo Claude's changes" reverts the user's own edits made during the turn; Claude is never told (opus-2 #2) | **Confirmed; slightly overstated** | Before-checkpoint at turn start (`claude.ts:134-141`), after-checkpoint at reply end (`store/agent.ts:527-535`), restore covers every file that differs (`checkpoints.ts:484-513`). Nothing reaches the session (`store/agent.ts:550-564`). It needs an edit during the turn and can be brought back, so Medium-high. |
| 8 | Lock guard puts whole scene files back, reverting user edits (opus-3 §4.7) | **Mechanism confirmed; impact overstated** | `shell-file-check.ts:114-138`. Needs three things at once: the scene holds locks, Claude's shell command broke one, and the user edited that scene during the command. |
| 9 | Two undo models leave Ctrl+Z pointing at states that don't match the files (opus-1 #8) | **Overstated** | A restore arrives as an undoable "External change" step (`store/persistence.ts:5-9`). The real gap is one Ctrl+Z step per AI call rather than per reply. |
| 10 | `check_game_code` is syntax-only; no types shipped (opus-2 #3) | **Confirmed** | `engine-tools.ts:201`; templates contain only `scenes/`. |
| 11 | Play test sees no game state (opus-2 #4); runtime errors don't fail it (sol-1 §8) | **Confirmed** | `shared/play.ts:140-155`; `play-test.ts:60-91` sets `failed` only on start failure or a thrown call. |
| 12 | 53 tools, 68,196 characters, budget raised four times (opus-2 #5, opus-3 §4.9) | **Not re-run; consistent** | Two reviewers measured the same figure. Ratchet history at `tool-budget.test.ts:19-32`. There are 8 `pixel_*` tools (opus-3 said 9). |
| 13 | Core prompt "about 13k characters" (opus-3 §4.9) | **Stale** | That is the README's figure (`README.md:65`); opus-2 measured 16,596. |
| 14 | `ENGINE_TOOLS_GUIDE` and `ART_TOOLS_GUIDE` are dead (opus-2 #6) | **Confirmed** | Only their definitions exist (`agent-guide.ts:184`, `:773`). |
| 15 | No tool sets `environment.sound`; the AI can run undo (opus-2 #7) | **Confirmed** | Strict schema without `sound` (`engine-tools.ts:70-79`); undo advertised (`editor-tools.ts:22`), not blocked (`editor-handlers.ts:42-60`). |
| 16 | "Finish" runs on every route (opus-2 #7) | **Partly overstated** | It sits inside the "finished place" playbooks and says "every scene" (`agent-core.ts:110-127`). It can still inflate small requests. |
| 17 | Engine tools skip approval in "Ask first" (sol-2 §1) | **Confirmed; low severity** | `permissions.ts:17` versus the label at `Composer.tsx:23`. |
| 18 | No save, pause, menus or touch (opus-3 §3, sol-1, sol-2) | **Confirmed** | No storage use in `src/runtime` beyond two caches; no title, pause or win behavior among the 31 built-ins. The export note still tells players "Saved progress is kept in your user folder" (`export/manifest.ts:110`). |
| 19 | No installer, linter, CI or UI tests (opus-3 §4.2-4.3) | **Confirmed** | `package.json`; `vitest.config.ts:15-16` runs only `*.test.ts` in node. |
| 20 | Chat and session are not kept across restarts (sol-2 §4) | **Confirmed** | Only preferences persist (`store/agent.ts:343-369`); the thread map is in memory (`claude.ts:85`). |
| 21 | Viewport gets about 28% of the window, 18% on a laptop (opus-1 #2) | **Confirmed by arithmetic** | Docks 248 + 300 + 400 wide and 216 high, all open (`layout-store.ts:29-33`, `store/editor.ts:79`). |
| 22 | Discovery re-probes every 15 s with two CLI spawns (opus-2 #11) | **Confirmed** | `discovery.ts:82`, `103-109`. |
| 23 | Suggestion chips miss AI-written players (opus-1 #7) | **Confirmed** | `learn/suggest.ts:24`. |
| 24 | One flaky test (opus-3 §4.11) | **Not re-run** | — |

---

## 2. Where the reviewers are wrong, overreach or disagree

### Recommendations that would hurt the vision

The owner's recorded product notes (13–14 November) change how several "cut" recommendations read. Worth confirming they still hold, but as written:

- **Pixel Studio, layered characters and 3D-to-pixel are owner-requested**, described as "a massive marketing point" and to be "more than good enough on its own". So opus-3's "cut the hand editor down to touch-up" and "merge four art editors into one Art screen", and opus-1's "Aseprite exists", argue against a stated goal. The merge is also a rewrite with no user-visible gain.
- **The Plan board was the owner's own idea.** opus-3's "replace with `PLAN.md`" deletes it; sol-1's "verified delivery record" grows it. Neither is right. Take it off the title bar and load its four tools only when a board exists.
- **Sliders are in the vision statement.** opus-1's "AI-made only, hide from Make and How-to" contradicts that and the owner's discoverability worry. Keep them findable; add opus-2's rule that a project slider is for cross-object or look values.
- **"Finished games only need to run on PC for now."** Touch as missing fundamental #6 (opus-3) and the mobile work in sol-1 §7 and sol-2 §9 are out of scope.
- **"Defaults, not bans"** is a recorded owner preference. opus-3 §4.7's "deny raw Write and Edit on scene files" is a ban. Keep the current guard.

### Godot-style complexity through the back door

- sol-1 warns against becoming a smaller Godot, then proposes a UI document format with a layout canvas, a general property timeline, typed custom data assets, dependency views, an event-causality debugger and export preflight. That is a year of work for one developer and each item adds a concept for the non-programmer.
- sol-2's rules layer (conditions, states, sequences) is an event-sheet system by another name. Claude writes that logic; the user needs its numbers exposed, not a second programming model.
- sol-2's "Discuss / Preview / Apply" staged transaction (rated P0) means candidate projects and semantic diffs. One undo step per reply plus a correct "Undo Claude's changes" gives the same safety at a fraction of the cost, and fits the owner's stated preference for seeing a concrete result first.

### Rewrites too big for one developer

- **Feature registry plus splitting `ViewportEngine.ts`** (opus-3 #5): correct diagnosis, wrong time. A 2,866-line refactor of the hand-control core with zero UI tests is how hand control breaks. Tool grouping does not need it.
- **One unified history service** (opus-3 §4.6): large; grouping a reply's steps is the small version.
- **"Cut about 50k lines"** (opus-3): line count is a poor proxy here. The real costs are the per-request tool text, the UI surface and change amplification. Hiding and contextual loading fix the first two at small cost.
- **Moving splats to a branch or plugin** (opus-3): 59 touch points of work for something already off by default. Freeze it, and delete it outright later if unused.
- **Playwright for Electron** (opus-3 #4): the repo already has a UI driver. opus-1 drove the whole app through `src/main/dev-automation.ts` (click, drag, key, eval, screenshot). Build the journeys on that.

### Smaller corrections

- opus-2's type check is right but larger than it reads: `package.json` pins `typescript ^7`, and a checker must ship inside the app. Size M.
- opus-2 #12 calls the lock guard heavy. It is about 650 tested lines; leave it and fix the guide's overclaim (`agent-core.ts:25-27`; the file guard only covers scenes, `scene-lock-guard.ts:26`).
- opus-2's "pixel artist sub-agent" adds moving parts; deterministic toolsets are enough.

### Direct contradictions between reports

| Topic | Positions | My call |
|---|---|---|
| Splats | freeze (opus-1) / distraction (opus-2) / extract (opus-3) | Freeze; delete later if unused. |
| Sliders | hide (opus-1) / core (opus-3) / advantage (sol-1, sol-2) | Keep visible, with a rule. |
| Pixel Studio | trim (opus-1) / touch-up only (opus-3) / strength (sol-2) | Keep; hide advanced tabs; load its tools by context. |
| Plan board | demote / delete / extend | Demote and freeze. |
| Approvals | gate engine edits (sol-2) / keep live (opus-1, opus-2) | Keep live; make undo correct. |
| Game UI | WYSIWYG canvas (sol-1, sol-2) / stock screens with fields (opus-3) | Stock screens. |

---

## 3. What all five missed

1. **There is no real-AI evidence for the current build.** The only real in-app session on this machine is from 14 November (project "My Game"), before the tile maps, gameplay kit and "faster AI path" (7337ef0) and before the tool merge (9452693). `scripts/live-bench.mjs` writes to `.shots/live-bench/`, which does not exist, so it has apparently never been run. The `.shots/aispeed` numbers are scripted call sequences. Every AI-side judgment in all five reports, and in this one, is static.
2. **What that one session shows.** For a "knight with a red cloak" Claude took the longest art route: 19 `model_to_pixel_art`, 14 `search_motion`, 27 Bash and 12 Write calls, and zero `update_entity`. The owner's second message was "the movement is super slow", typed into chat. The owner changed a speed by typing a prompt, not by dragging a slider (I could not tell whether Claude's code even exposed one). That is the vision failing at the exact moment it matters, and it supports opus-1's "tune while playing" idea more than any code reading does.
3. **The menu and UI builder was fourth in the owner's approved build order** and was skipped while splats, layered surfaces, 17 blend modes and boards were built. Three reports call game UI the top gap; none noticed it was already promised.
4. **Multiplayer is recorded as required**, and about half the owner's reference games are multiplayer. The runtime blocks all network access (`main/game/protocol.ts:32`). Nobody asked for a decision.
5. **No migration path for project files.** `SCENE_VERSION = 1` is a zod literal (`shared/scene.ts:26`, `:369`) and 15 formats carry a version, with no migration code. The first format change after an outside user exists breaks their project.
6. **First-run for a non-programmer starts in a terminal.** Setup shows a shell one-liner to install Claude Code (`panels/agent/Setup.tsx:19-20`). Nobody tested or sized that funnel. macOS testing is deferred, and the export README marks its macOS path "untested here".
7. **Nobody played a game.** The owner's real complaint was "glitchy movement". No reviewer assessed how the built-in controllers feel, and opus-1's one capture of a playing 3D game came out black and was left unverified.

---

## 4. Prioritized plan

### Now (about 1–2 weeks)

| # | Item | Size | Why it matters | How to know it worked |
|---|---|---|---|---|
| N1 | **Run the real loop and record it.** Run `live-bench.mjs` on the current build (owner-triggered; it uses the subscription). Add 3 runs per prompt, a second "small tweak" turn, a hand-edit trap, and a plain-Claude-Code arm on the same prompts in an empty folder. | S–M | Answers the core question with data; re-orders everything below. | A results table exists for both arms. |
| N2 | **`update_entity` merges.** Deep-merge `behaviors` per name, shallow-merge other components, `replace: true` for the old meaning. | S | An AI tweak must never wipe hand-tuned values. | New test passes; the N1 trap keeps the hand edit. |
| N3 | **Fix the tile-map drag trap.** No body drag on tile maps or terrain (start a marquee instead); rail defaults to Paint. | S | Main 2D hand surface; trust. | opus-1's repro no longer moves the map; a dev-hook script asserts it. |
| N4 | **Make reply undo honest.** Restore only paths Claude touched; list files the user also changed as a conflict; send "the user undid reply N" in the next context. | M | "Undo Claude" must not undo the user. | Test: a user edit made during a turn survives the undo or is shown as a conflict. |
| N5 | **Tell Claude what the user changed by hand** since its last reply, plus one sentence saying those values are the user's. Refuse AI undo unless the top step is an `Agent:` step. | S–M | Protects creative control in the data path. | Follow-up turns in N1 keep the hand edits, and Claude says so when it has to change one. |
| N6 | **Context diet without new architecture.** Toolsets by project mode and open screen; boards only when one exists; delete dead guide text; one default route per request type; "Finish" only for new places and never over a look the user set; add `sound` to `set_environment`. | M | Less to read, fewer wrong routes; the 14 November session shows the wrong-route cost. | A 3D project sends under about 40k characters of tools; N1 time and tool calls drop. |
| N7 | **Give the world its room.** Bottom dock closed by default; AI panel about 320 px until the first message; collapse Objects under about 1500 px; one key to hide all docks. | S | The user came to see the game. | Viewport is at least 45% at 1600x980 and 35% at 1366x768. |
| N8 | **Truth fixes.** Remove the "Saved progress" line from the export note; fix the player check for chips; make the "Ask first" label match; cache discovery for the session. | S | Small lies cost trust. | Strings and behaviour match. |

### Next (about 1–2 months)

| # | Item | Size | Why it matters | How to know it worked |
|---|---|---|---|---|
| X1 | **Finish-a-game kit**, as built-in pieces with inspector fields, not a canvas: `game.save`/`load` with a Save point and autosave option; `game.pause()`; stock Title, Pause, Options, Game over and Win screens with editable text, colours and button order; a Goal behavior; scene change with a fade that keeps the player. | L | The promised menu builder, in the smallest shape; lets a game actually end and resume. | Lantern Hollow gets title → play → win or lose → restart → continue after quitting, with no custom code, and the owner changes the title text by hand. |
| X2 | **Real verification for Claude.** Ship `engine.d.ts` and type-check in `check_game_code`; add behavior state, inventory, an event log, `expect` and time scale to `play_game`; runtime errors fail the test. | M | Game code is where plain Claude with `tsc` would currently win. | N1 rubric uses `expect`; "says it works but doesn't" becomes a measured rate. |
| X3 | **Tune while playing.** A small floating strip of the player's key sliders during Play. | S–M | Turns "movement is slow" into a drag. | In a user test, speed is fixed without typing. |
| X4 | **One reply, one undo step**, labelled "Claude: …", with the changed objects briefly outlined in the world. | M | Makes AI work visible and reversible in place. | Ctrl+Z after a reply reverts all of it. |
| X5 | **Keep the conversation.** Persist threads and session id per project; reach restore points without a surviving chat reply. | S–M | Projects last longer than one sitting. | Reopen the app: chat and undo are still there. |
| X6 | **Installable.** Windows installer first; one macOS smoke run; a friendlier Claude Code setup step. | M | It cannot reach a user otherwise. | A clean machine installs and reaches Quick Start. |
| X7 | **UI journeys on the existing dev hooks** (about 8: quick start, move and undo, tile paint, slider, play, export) plus ESLint `react-hooks`. | M | Guards hand control before any refactor. | `npm run verify` fails when N3 regresses. |
| X8 | **One catalogue.** Merge Make into Add and Find with pictures; Plan and Make off the title bar; dedupe how-tos; rebuild Ring Runner on the kit or drop it. | M | Fewer concepts, still discoverable. | One place answers "how do I add X". |
| X9 | **Project-file migrations.** A version check and a migration hook per format. | S | Must exist before the first outside user. | An old scene opens after a version bump. |

### Later or never

- **Freeze (no new work):** splats (stay experimental; delete if unused in two months), terrain depth, layered surfaces, 2D blend modes and retro effects, sound synth, weather, PixelLab.
- **Hide, don't cut:** Pixel Studio's Scripts, Checks and Polish; advanced rig timeline controls; the Plan board's title-bar slot.
- **Keep:** Pixel Studio, layered characters, 3D-to-pixel, Plan, sliders.
- **Later, if evidence asks for it:** a minimal emitter card for effects (M); web-only export with an itch-ready zip (S); 3D body drag and box resize handles (M); `describe_scene` filters (S).
- **Not now, and say so:** general property timeline; WYSIWYG UI canvas; visual rules layer; staged preview/apply transactions; feature registry and viewport split (revisit after X7); merging the art editors; unified history service; touch and mobile; localization; multi-provider; dependency and event-causality views; asset provenance registry.
- **Owner decision needed:** multiplayer. My recommendation is not before a single-player game ships end to end, and to record that decision.

---

## 5. The core question

**Is Foliage on track to be better than plain Claude?** Not proven, and today the honest answer is split:

- **Better in kind** for the world: live undoable scene edits, gizmos, tile and terrain painting, parameter cards, per-reply restore. Plain Claude cannot offer any hand control at all.
- **Roughly equal or worse** for game logic: no types, a play test that cannot see state, 53 tools and overlapping routes on every request.
- **Unmeasured** overall. The last real session (13 minutes, glitchy movement, a prompt to change a speed) predates the work meant to fix it.

**The single thing that would prove it:** one recorded round trip, run against plain Claude Code on the same three prompts.

1. Claude builds the game.
2. The owner changes five things by hand without typing a prompt (move an object, resize one, change a speed, repaint some tiles, retune an enemy).
3. The owner asks Claude for one more feature.
4. All five hand changes are still there, and the game plays.

Foliage wins if step 1 takes no longer than plain Claude, each hand change takes seconds, and step 4 holds in at least 8 of 9 runs. Plain Claude needs a prompt for every item in step 2, which is the difference the engine exists to make. If Foliage loses step 1 or fails step 4, stop adding features and fix the AI path first. Items N1, N2, N4 and N5 are exactly what makes this test runnable and passable.

# Foliage: independent senior review

**Snapshot:** `9452693c83dbe7316ed1e1a75c7dc2188b8c109c` (17 November 2026 review).  
**Decision:** keep the engine and its editable content; stop expanding it until the AI–human revision loop is trustworthy.

## Executive judgment

**Foliage is pointed toward something better than plain Claude, but it has not demonstrated that advantage reliably.** Its strongest differentiator is not an embedded chat panel, tool count, or generator collection. It is the ability to turn Claude's work into ordinary game objects, editable source assets, and meaningful controls—and then let the owner change their mind without losing their work.

That foundation is real. The code has live scene operations, parameter-driven inspector cards, reusable objects, deterministic builders, editable art documents, and runtime observation. The most serious deficiencies are at the boundaries between those systems: ownership of edits, safe small updates, save/checkpoint boundaries, cancellation, and meaningful verification. These deserve priority over both new features and a wholesale architectural cleanup.

The five reports are useful, but accepting all their recommendations would create another scope explosion. In particular, **do not remove hand-editable art, make sliders AI-only, build a Godot-sized general UI/rules/timeline stack, or undertake a universal plugin/history rewrite now.** Hide specialist workflows and freeze their growth. Fix the common loop first.

One important correction: **the recorded “critical empty-sky tile-map drag” is not the experiment its author thinks it is. Its drags start on the map's gizmo handles.** There is still a body-drag usability hazard, but the evidence does not establish the claimed whole-map empty-sky picking bug.

## Method and evidence boundaries

I read all five reports in full, including their appendices and source lists. References below abbreviate them as:

- **O1:** `opus-1-hands-on-ui.md`.
- **O2:** `opus-2-ai-integration.md`.
- **O3:** `opus-3-scope-architecture.md`.
- **G:** `sol-1-godot.md`.
- **A:** `sol-2-ai-engines.md`.

Code paths are repository-relative. Report sections are named rather than assigned unstable line numbers.

I inspected the current code, the saved UI automation inputs/results, and the supplied laptop/tile-map screenshots. I independently counted tracked TypeScript, ran both existing TypeScript configurations with `--noEmit`, and ran small **in-memory, headless probes** of scene updates, play-test result handling, gizmo picking, and tool metadata. The probes bundled source with `write:false`; no engine RPC, model query, Blender execution, or app launch occurred. For tool metadata only, Vite's unrelated demo-file glob was stubbed empty; execution callbacks were blocked.

Both repository typechecks passed. I did **not** rerun the full test suite or claim to reproduce the other reviewers' live sessions. No repository file was changed. The only deliverable written is this report. Public-product claims in G/A are treated as their research, not independently reverified facts; no web searches were made. Their vendor claims and anecdotes cannot establish comparative reliability.

## 1. Claim audit

**Confirmed** means the inspected implementation supports the claim, not that I observed every failure live. **Overstated** means a real issue is generalized beyond the evidence. **Wrong** means contrary code or test evidence exists.

| Claim and source | Verdict | Independent finding |
|---|---|---|
| About 278k TS/TSX lines; 1,417 files (O3 §1) | **Confirmed** | Counting LF characters in every tracked `.ts`/`.tsx`: **277,953 lines, 1,417 files**, including **223 `.test.*` files / 30,850 lines**. That convention gives **247,103 non-test lines**, not exactly 246k. There are **236 TSX files / 52,841 lines**. Declaration files, demos and configuration are included in these totals; this is not all executable product logic. |
| The engine was written in five days; bisect is useless (O3 §4.1) | **Overstated** | Git records ten commits dated November 12–16, with very large snapshots. That establishes poor review granularity, not when all the work was authored or whether it was previously reviewed. Bisect still narrows a regression to a large commit; it is less useful, not useless. |
| Dragging anywhere in a tile map's empty sky moves the level (O1 problem 1, Critical) | **Overstated; the proposed bounds explanation is wrong** | Actual tile hits can body-drag the map (`ViewportEngine.ts:1450–1464,1596–1609`). But the saved reproduction hits gizmos, not arbitrary sky. Picking raycasts meshes, not the map's whole bounding rectangle (`viewport/engine/picking.ts:85–108`; `runtime/tilemap/view.ts:339–358`). Detailed reconstruction below. |
| Default docks starve the viewport (O1 problem 2, High) | **Confirmed** | All four panels default on (`store/editor.ts:79`); widths are 248/300/400 and bottom height 216 (`shell/layout-store.ts:29–34`). Supplied `shots/small-laptop.png` visibly has about 415×455 of world at 1366×768, approximately 18% of the window. This is a sound usability priority, not a missing-engine-feature argument. |
| Multiple entry points prove duplicate systems; keep exactly one catalogue (O1 problem 3, O3 inventory) | **Overstated** | The clutter is visible, but shared actions and one how-to catalogue already feed several presentations (`learn/README.md:3–18`; hierarchy uses shared Add actions). Contextual “Ask AI” fills a draft; it is not a separate agent. Reduce prominent destinations and duplicate entries, not all contextual access. |
| Effects lack a hand editor for emitter design (O1 problem 4, O2 editability table) | **Confirmed, with scope** | `effects/EffectSection.tsx:125–183` exposes substantial component-level tuning, not emitter composition, bursts or force curves. “No effect editing” would be false; “no emitter authoring UI” is accurate. This does not automatically outrank edit preservation. |
| Board cards are another JSON-only editing gap (O1 problem 4) | **Wrong** | `panels/board/DetailPanel.tsx:147–225` directly edits title, status, feedback, description and kind; subsequent sections edit other card data. This also contradicts O1's own positive description of Plan. Sliders likewise have a real mapping/range editor (`sliders/SliderEditor.tsx:1–75` and following), although it is not a universal arbitrary-data editor. |
| `update_entity` replaces whole supplied components, including all behaviors (O2 problem 1, High) | **Confirmed** | `shared/scene-ops.ts:253–268`; `engine-rpc/handler.ts:138–157`; tool contract `main/agent/engine-tools.ts:191–196`. My probe changed `{Enemy:{speed:2,damage:8},Health:{max:25}}` into **only** `{Enemy:{speed:5}}`. Validation does not restore the omitted behaviors. Light defaults also make an intensity-only replacement silently reset other fields (`shared/scene.ts:77–87`). |
| Create and update have inconsistent merge semantics (O2 problem 1) | **Confirmed** | Creation merges fields over preset components (`handler.ts:116–125`); update replaces the supplied component. However, creation's merge is shallow—not a general nested merge. Do not fix this by blindly changing the shared update primitive used by unrelated editor callers. |
| “Undo Claude's changes” also includes hand edits made during the turn (O2 problem 2, High) | **Confirmed** | Before checkpoint: `main/agent/claude.ts:134–140`. After checkpoint: `store/agent.ts:527–535`. Restore paths are the entire before/after file difference (`checkpoints.ts:484–511`), with no author provenance. A user-only file changed during that interval is included even if Claude never touched it. The later-edit warning compares against the after checkpoint; it cannot identify these concurrent edits. |
| Claude is not told its reply was undone (O2 problem 2) | **Confirmed, not a prediction of inevitable behavior** | `store/agent.ts:550–564` updates restore UI state, not the resumed model session. The next send constructs ordinary context at `:447–465`, with no undone-reply notice. Claude can rediscover reality through tools; stale belief is a risk, not proof it will recreate everything unasked. |
| File restore leaves Ctrl+Z pointing at unrelated stale states (O1 problem 8, O3 §4.6) | **Overstated** | The models differ, but scene reload explicitly creates an **External change** undo step (`store/scene.ts:176–189`; `persistence.ts:140–157`). Ctrl+Z is not simply unaware of the restored scene. The unresolved problem is project-wide/selective semantics across documents, not total absence of integration. |
| Lock guards put entire files back and can overwrite concurrent hand work (O3 §4.7) | **Confirmed** | Shell guard restores the saved bytes when a locked-field difference is detected (`shell-file-check.ts:114–138`); direct-write fallback does likewise (`scene-lock-guard.ts:143–155`). Event holds delay notifications, not editor writes (`project/file-event-hold.ts:17–45`). A user's legitimate change to a locked object during the command can itself trigger the guard: it does not know who caused the difference. This is a code-supported race, not a live reproduction here. |
| Locks broadly protect human creative decisions (G comparison table; A strengths) | **Overstated** | They meaningfully protect scene state and some engine-tool edits. Direct file guards select `.scene.json` (`scene-lock-guard.ts:26,74–81`), not referenced behavior/material/image contents. A notes this dependency limitation correctly. It is inconsistent to describe the whole system as protected co-authoring without that qualification. |
| `check_game_code` is syntax/import checking, not type checking (O2 problem 3, High) | **Confirmed** | The tool explicitly says so (`engine-tools.ts:201`). The builder uses esbuild, ignores project tsconfig and returns bundling errors (`main/game/builder.ts:108–124`). Bare templates have no generated engine declaration package. The **engine repository** typechecks; this is a different claim from generated **game code** typechecking. Ordinary numeric types would not automatically catch degrees versus radians. |
| Play testing cannot observe meaningful gameplay state (O2 problem 4, High) | **Confirmed gap; absolute wording overstated** | `shared/play.ts:140–155` has transforms, velocity, enabled state, behavior names and animation—not health/inventory/event state. It can sometimes observe a door moving or an object disappearing; it cannot reliably verify the semantic cause. G's additional finding is important: nonzero runtime errors do not themselves fail `playTest` (`play-test.ts:60–91`). A stubbed run with **3 runtime errors** returned no `isError`. |
| Every request pays for 53 tools / 68,196 characters (O2 problem 5, High; O3 §4.9) | **Overstated** | I reproduced **53 / 68,196** with splats and the test's Blender/PixelLab extras; **50 / 66,267** with extras and splats off; **47 / 62,823** for base tools without those extras. `alwaysLoad` is real (`engine-tools.ts:179–226`), but extras are conditional (`connections/service.ts:210–230`). System guide **16,596** and full guide **92,776** characters were reproduced. Character totals are not measured tokens, latency, or subscription consumption. Cached-context economics and the causal effect on task quality need measurement. |
| The routing guides are dead code; Claude has no defaults (O2 problem 6) | **Partly confirmed / overstated** | `ART_TOOLS_GUIDE` and `ENGINE_TOOLS_GUIDE` have no importers beyond definitions. But active `agent-core.ts:76–94` already names default character, level, placement and art routes. Improve those defaults; do not claim there are none. The active Finish instructions at `:110–127` are broad enough to encourage unwanted scope, but no live experiment here proves they caused the owner's slow turn. |
| No component/browser interaction tests, no configured lint/CI (O3 §4.2–3) | **Confirmed within the checkout** | `vitest.config.ts:15–16` selects `.test.ts` with Node; package scripts have no linter, and `.github` is absent. There are pure renderer/model tests and automation scripts; “the renderer has zero tests” would be false. The reported 1,900 passes and timeout are O3's run, not mine. The tree-budget test does explicitly create 5,001 files with its own 15-second timeout (`main/project/service.test.ts:310–316`). |
| No saved-game service, stock editable menus, or public pause operation (O3 §3; G/A completion gaps) | **Confirmed as missing first-class facilities; impossible-game wording wrong** | `runtime/api.ts:874–960` has no save/load slots or game pause/resume, but does have HTML UI and scene loading. Host pause is in `runtime/game.ts:668–675`. Custom game code can build menus or persistence; the problem is reliable, hand-editable standard support. A five-minute arcade game need not save progression. “Every export forgets everything” is not established for arbitrary custom code. |
| No installer means the editor cannot reach anyone (O3 §3.5) | **Overstated** | No configured installer/signing/update pipeline is confirmed by `package.json` and README Packaging. That blocks normal nontechnical distribution, not a supervised developer pilot. Ship one supported editor platform first, not simultaneous NSIS/DMG/updater ambitions. |
| Web export exists but is coupled to desktop; touch support is absent (G/A; O3 §3) | **Confirmed with narrower language** | Desktop runtime is copied first (`export/run.ts:176–180`); web is then copied at `:257–261`, while ZIP packaging is desktop at `:266–277`. `runtime/input.ts:653–661` binds keyboard/mouse, not a built-in multitouch action layer. “Every web game is unplayable on phones” overstates this: custom DOM/tap games are possible. Mobile must not be advertised as supported gameplay by default. |
| Ask-first approves all mutations (A lesson 1 identifies mismatch) | **Wrong as a UI promise; A's criticism confirmed** | `Composer.tsx:23` promises approval for every file edit and command, while `permissions.ts:16–18` exempts ordinary engine tools. Connection-specific consent remains. Fix the wording/contract; a universal staged-review engine is not necessary to fix that mismatch. |
| The current benchmarks establish superiority (O3 verdict; implicit strategic conclusions elsewhere) | **Wrong / not demonstrated** | O2 correctly distinguishes scripted ideal paths from model performance. `scripts/live-bench.mjs:117–125` uses weak text regexes, not gameplay assertions. The 13-minute/73-call session is a hard-coded historical reference at `:135`, not a reproduced baseline. Neither it nor a 16-second scripted tool route establishes a causal comparison. |

### The tile-map reproduction, reconstructed

This matters because it is the only claimed hands-on Critical and became O1's first recommendation.

1. The saved input `foliage-review-2/tools/t2d.json:11–12` drags **(350,330)→(800,330)** and **(350,360)→(800,360)**.
2. In `shots/t2d-framed.png`, the map's transform origin is approximately **(353,357)**. The first press is on the vertical move-axis shaft. The second is on its center square. The resulting screenshot shows the origin moved horizontally and x changed from −128 to 93.
3. In 2D, `ViewportEngine.ts:1459–1463` tests gizmo handles **before** body picking. The center square is intentionally a free screen-plane move handle (`gizmo.ts:268–278`); the axis has a generous invisible picker (`:240–245`).
4. A headless probe of the actual `TransformGizmo`, using the screenshot origin and its real 100-pixel scale, returned **`y`** for (350,330), **`view`** for (350,360), and no gizmo at a separate sky point (600,330). This is geometry evidence, not a rerun of the app.
5. Tile meshes are actual tile quads. `Picker.pickEntity` raycasts them. The report's “bounds cover the whole level” explanation does not describe this picking code. Bounds exist for framing/snapping, which is a different path.

**Conclusion:** confirmed movement, unconvincing diagnosis. Actual tile-body dragging is allowed and can separate sibling props from the ground; fix that ergonomic hazard and make the active tool unmistakable. But do not prioritize a fictitious empty-sky bounds bug over confirmed data-loss cases. A proper regression test must start away from gizmos and backgrounds, distinguish empty sky / opaque tile / gizmo / active brush, and inspect which handler ran. Do not automatically enable Paint just because a map was selected: that exchanges accidental movement for accidental painting.

## 2. Where the reports conflict or would steer the product wrong

### Preserve the control surfaces that make this an engine

O3 calls the pixel/rig hand editors scope creep while A praises their preservation of editable source, and G explicitly warns against flattening generated outputs. **A/G have the better vision fit.** The owner explicitly includes assets and animation in Claude's work. “Aseprite exists” does not remove the beginner's need to repair a generated sprite or pose inside this app.

Freeze specialist expansion and hide advanced entry points. Do not replace a functioning rig timeline with only speed knobs, or merge four distinct editors into a new universal Art application just to reduce the screen count. A thin shared asset landing page is much smaller than rewriting their data models, selection and histories.

Likewise, O1's **“Sliders become AI-made only” is the wrong direction**. A hand-created macro that controls a group of objects is a differentiator, not merely a duplicate number field. Keep both behavior-local parameters and cross-object controls, make their roles clear, and retain manual creation/editing. G's project-level-controls assessment is better grounded.

### Simplify navigation, not the user's ways of expressing intent

Contextual Ask AI, Find, an Add button and an asset browser are not inherently competing products. They meet different user intents. The problem is simultaneous top-level competition and inconsistent recommendations. Hide Plan from the default switcher if necessary; keep its documents readable and editable. Do not substitute a programmer-facing `PLAN.md` workflow as if it preserved the same beginner experience.

Keep “Yours to change by hand.” O3's proposal to reduce help to Find plus “?” discards one of the few surfaces explicitly connecting AI work back to manual control. Improve it with selection/highlighting rather than replacing it with another explanatory layer.

Do not delete Ring Runner solely because it uses custom behavior code. Its plain hero may need visual improvement, but custom `PlayerController` with exposed parameters demonstrates a core promise the built-in-kit demo cannot. Fix suggestion detection and preserve a custom-code acceptance case.

### Do not turn “freeze breadth” into another architecture project

O3's feature registry, viewport plugins, universal history, art-editor merger and splat extraction are **several large migrations**, not a cleanup sprint. Shared formats and existing projects make deletion expensive. A registry does not make a deeply wired feature removable in one line.

Extract a seam only while fixing an observed failure or enabling a second real consumer. Do not replace the checkpoint object store with Git on speculation: Git also does not solve attribution, concurrent writers, large binary recovery or selective undo.

O2's proposed filtering of `Agent:` history entries is also insufficient. Those entries hold **whole scene snapshots**, not inverse field patches (`store/scene.ts:255–269`). Skipping the human labels can still restore a snapshot that erases a later human edit. Likewise, grouping an entire reply into one before/after snapshot would bundle interleaved human work. Path attribution helps for separate files, but cannot resolve two writers of one scene.

### Adopt finishing principles, not Godot's entire feature set

G is strongest on designer-facing data, visibility of shared values, and evidence-based testing. Its general UI canvas, custom-resource editor, generic sequence timeline and rich persistence schemas are sensible directions, but collectively too large for the next cycle. A's rules layer, candidate shelf, recipe schemas and staged subset approval would add still more editors.

Start with stock, configurable title/pause/result screens for one complete game, not a universal layout engine. Add a small gate/counter condition to the existing gameplay kit if that game needs it, not a generic visual programming language. Add save slots only when the selected game actually needs durable progression.

The same applies to time scaling in automated tests: accelerated time is not automatically equivalent physics/input behavior. First make short tests deterministic and semantically observable.

### Do not optimize prompt size by breaking capability discovery

The tool surface is large, but neither report establishes that it is the dominant cause of poor results. Use shorter descriptions and one preferred route first; then measure contextual tool profiles. A hard 3D/2D split can hide pixel textures, billboards, 3D-to-pixel baking or mixed workflows users actually request. If profiling tools, provide a reliable path to expand the profile. A specialist sub-agent is not free: it adds context handoff, coordination and edit-ownership problems.

Most importantly, the three very different conclusions—O1's “credible tool,” O2's “about equal or worse for code,” O3's “already beats no engine”—are **judgments about different slices**, not comparative evidence. None measures the repeated create–hand-edit–revise–undo–export loop.

## 3. What all five missed: concrete boundary failures

These are additional findings, not rebranding missing saves, types, provenance or runtime assertions as new discoveries. Unless noted, they are static control-flow findings whose frequency remains unmeasured.

### M1. A successful save barrier does not mean the files were saved — High

`store/flush-editor.ts:17–19` awaits `Promise.allSettled(...)` and discards every result. Worse, the scene saver records errors and resolves normally (`persistence.ts:67–85`), and `flushPendingSave` returns on `failedDoc`, an active gesture, blocked reading or pending reload (`:246–257`).

Yet the agent sends, checkpoint creation, and restore all treat `await flushEditorSaves()` as a successful durability boundary (`store/agent.ts:443–447,531–535,554–557`). Consequently, a write failure can leave the user looking at an edit that the “before” checkpoint never captured, while the AI is allowed to proceed. The errors may be visible elsewhere; **the control-flow gate is missing**.

**Fix:** return structured per-document save results, and inspect dirty/error/gesture state after completion. Refuse checkpoint-dependent operations until the relevant revision is durably saved or the user explicitly resolves the problem. A blanket conversion from `allSettled` to `all` is not enough because some save functions resolve on failure.

**Test:** inject a failed scene write and a rejected asset save. No agent send or destructive restore occurs; the user sees which document prevented it. A dragged-but-unsaved revision cannot be presented as checkpointed.

### M2. Two chats can write one project; a reply's end checkpoint is not a scheduling boundary — High

The composer checks only the active thread's `running` flag (`panels/agent/Composer.tsx:86–87`), as does `store/agent.ts:420–424`. Main checks only `thread?.turn` for that thread (`main/agent/claude.ts:103–116`). There is no project-wide mutating-turn gate in the send path. Switching to a new conversation can therefore create overlapping writers and overlapping whole-project checkpoint intervals.

Even one conversation has an end-boundary gap: `reduceThread` marks it not running (`store/agent.ts:282–290`) before `startAgentEvents` fire-and-forgets the asynchronous `finishReply` (`:603`). The final snapshot can still be pending when another conversation begins work. Store serialization orders checkpoint calls; it does not freeze project mutations between them.

**Fix:** for now, allow one mutating turn per project, with an explicit finishing phase that lasts through saves and after-checkpoint completion. Multiple read-only conversations can be a later refinement. This is much smaller than concurrent-agent conflict resolution.

**Test:** start A, open B and send; B waits or receives a clear busy result. Delay A's save/checkpoint, then send B; A's after checkpoint cannot include B's edit.

### M3. In-flight engine mutations can outlive Stop, a timeout, or the scene they targeted — High

The provider checks cancellation and project identity **before** calling `invokeEngine` (`claude.ts:151–154`). The emitted renderer request has `{id, method, params}`, not a turn token, expected scene or revision (`main/engine-rpc.ts:116–117`). Timing out merely deletes the waiter and rejects its promise (`:103–107`); it does not cancel renderer execution.

Renderer dispatch can wait for a user gesture, then invoke the mutation without rechecking a turn or target identity (`engine-rpc/handler.ts:390–395`). `requireDoc` uses whatever scene is now open (`:68–71`). Opening another scene is allowed independently of the agent (`store/project.ts:222–228`). Stopping aborts the model transport, not a renderer transaction already dispatched (`claude.ts:333–346`).

A concrete scenario: a `create_entity` request is waiting behind a drag, the turn is stopped or the active scene changes, then the waiter resumes. Its root-level creation has no original-scene identifier to reject against. A later retry after a timeout can also duplicate a mutation whose first result was merely late. **These are supported failure paths, not an assertion that every tool exhibits them.**

**Fix:** give mutations project/scene/turn identity, cancellation state and an operation ID. Revalidate after waits and immediately before commit. A reported timeout must mean “outcome unknown; reconcile,” not permission to blindly retry. Long operations need their own pre-commit checks. One project writer does not by itself solve this.

**Test:** fake a delayed request, stop or switch scenes, release the delay; no commit occurs in the new scene or canceled turn. Reusing an operation ID must not duplicate creation.

### M4. The restore confirmation can be stale when it is applied — High

`ReplyUndo.tsx:48–60` previews a plan, but `apply(plan)` passes only thread/item IDs to the store. No preview hash or expected current revision is submitted. `CheckpointStore.restore` creates another snapshot and **recomputes** the plan (`checkpoints.ts:524–531`), then applies it without requiring renewed consent when new conflicts appear.

Example: preview Undo, hand-edit one of the affected files, then press Undo in the still-open card. The new plan can identify that edit as a later change, but the old confirmation never showed it. A recovery snapshot may preserve a way back; that is not informed approval of the changed operation.

**Fix:** bind confirmation to file hashes/revisions and reject/re-preview when the affected state changed. Use a brief mutation barrier during restore so autosave and pending editor work cannot race its individual file writes.

**Test:** mutate an affected file after preview. Apply returns “changed since preview”; no file is overwritten until the updated warning is accepted.

### M5. The lock safety mechanism can fail open without telling the user — Medium–High

The direct-write prehook catches guard failures and converts them to `null`, allowing the call (`claude.ts:192–195`). Post-write and shell checks likewise catch and suppress failures (`:198–219`). `ShellFileCheck.start` tolerates a failed snapshot (`shell-file-check.ts:150–160`); `finish` returns no problem if before/after snapshots are missing (`:165–175`).

This is different from the already-reported dependency coverage gap: **even the advertised scene coverage can become unavailable silently**. The broad hook configuration cannot block an exception that has already been swallowed by an inner catch.

**Fix:** distinguish “no locked changes” from “could not establish protection.” For protected scene mutations, fail closed or require an explicit degraded-protection decision. Emit a visible diagnostic. Keep harmless reads working.

**Test:** force a guard read/scan failure. A protected write is denied or explicitly escalated; it must not be reported as safely checked.

### A shared root cause

The system lacks an explicit, end-to-end **edit transaction identity**: author, target document, base revision, lifetime and durable outcome. It infers author from a global async depth and browser event (`store/ai-edits.ts:13–28`), target from the currently open scene, and ownership from differences between time-window snapshots.

This does **not** mean “rewrite the engine around event sourcing.” It means adding those facts at the existing mutation boundary, initially for scene edits. Keep the existing stores, undo UI and recovery objects. Introduce stronger semantics one path at a time.

## 4. Prioritized plan for one developer with AI

**Sizing:** S = up to one focused developer day; M = roughly 2–5 days; L = roughly 1–3 weeks, including tests. These are scope estimates, not promises. Do not parallelize migrations that touch the same save/history boundary. Freeze new feature areas immediately.

### Now — one 8–10 developer-day containment slice, approximately 1–2 weeks

The goal is **safe small edits and honest recovery**, not a complete transaction platform. Tests are part of each item, not a later cleanup phase. If the slice overruns, preserve the ordering and defer layout polish rather than weakening safety.

| Priority / size | Bounded change | Why it matters to this vision | How to know it worked |
|---|---|---|---|
| **N1 — M, ~2 days** | Add a safe, validated parameter/component-field patch path for AI tools. Merge behavior overrides by behavior name and parameter, preserving unrelated values. Preserve explicit replacement/deletion semantics separately; do not silently change all shared `updateEntity` callers. Block AI invocation of generic global undo/redo until author-aware undo exists. | “Make this faster” must not destroy the mechanic or the user's tuning. A one-field request should be one safe local operation. | Enemy speed changes while Health, other Enemy overrides, collider and material stay byte/semantically unchanged. Test null/delete, arrays, invalid fields, locked targets and a batch failure. Existing explicit replace callers retain their behavior. |
| **N2 — M, ~3 days** | Make whole-file recovery honest: call it **Restore files to before this reply**, warn that the interval includes hand work, and notify the next agent turn of restores. Fix save-result propagation and hash-bound confirmation (M1/M4). Fail visibly when lock checking is unavailable (M5). Contain concurrent rollback: never silently restore old scene bytes across a known intervening editor write; retain both versions and surface a conflict. | Honest, recoverable limits are better than a falsely selective Undo button. Protect work before promising elegant co-authoring. | Fault-injected save failures stop restore/send; stale confirmation refuses; an intervening editor write cannot be silently overwritten by guard rollback. Current files remain recoverable. The next model context explicitly identifies the restore. This does **not** yet claim selective undo. |
| **N3 — M, ~2 days** | Serialize mutating turns per project through their finishing/checkpoint phase. Carry scene/turn identity for scene mutations and reject stale/canceled queued commits. If a long tool cannot honor this yet, gate it out of the safe concurrent-edit path rather than pretending it can. | The user may change scenes or press Stop without inviting invisible late edits. One writer is enough for the current product. | Mock two threads, delayed checkpoints, a stopped queued create, and a scene switch. No cross-scene or post-cancel scene commit; no overlap in before/after turn boundaries. Track unsupported long-tool paths explicitly. |
| **N4 — S, ~1 day** | Make `play_game` report failure on observed runtime errors and explicit failure when a requested watch target is unavailable. Replace benchmark success regexes with structured outcomes. Narrow Finish to scene-creation requests; add preserve-hand-values guidance. Correct Ask-first wording and the export README's unconditional saved-progress promise (`export/manifest.ts:110`). | “Done” must mean more than a tool returned or a scene looked finished. Small prompts must stay small. | A stub with runtime errors fails; a nonexistent watched player cannot pass; a speed-only request does not prescribe atmosphere/sound changes. UI/release text matches actual guarantees. Semantic gameplay verification remains Next. |
| **N5 — S, ~1 day** | Close the bottom dock by default; narrow empty chat and add a focus-world toggle with layout restoration. Make tile tool state unmistakable and prevent accidental map body-drag outside explicit transform manipulation. Add a targeted coordinate-independent interaction test that distinguishes gizmos from sky/tiles. | Reclaims the canvas and removes a predictable editing trap without changing the interaction model of the whole engine. | At 1366×768 the user can inspect/play a substantially larger world; toggling focus restores prior panels. Empty-sky drag does not move the map, tile-body behavior is deliberate, gizmos still move it, Paint edits cells, Escape exits painting. |

**Containment caveat:** arbitrary shell commands are not a per-file sandbox. Do not claim that denying `Write`/`Edit` closes shell access to scenes. Until safe arbitration exists, raw scene-file mutation must be an explicit exclusive/recovery workflow rather than simultaneous silent co-editing. If N2's conflict handling exceeds its budget, restrict that workflow for the pilot; do not simply remove the lock guard or allow a destructive fallback.

Do not add 3D body dragging or force snapping on in this slice. Those are interaction changes requiring user testing, and could reproduce the same accidental-movement problem in another dimension.

### Next — approximately 1–2 months, in this order

Do not interpret this as five teams working simultaneously. Finish each acceptance gate before beginning the next major surface. The upper end of the schedule excludes optional emitter, complex save, and generic UI work.

| Priority / size | Deliverable | Why it matters | Acceptance gate |
|---|---|---|---|
| **X1 — L, 1–2 weeks** | Scene-first authored patches with operation IDs, author/turn ID, base revision and conditional inverse patches. Revert only fields still equal to that operation's after-value; flag overlapping later edits. Track file operations separately; retain checkpoint recovery for unsupported/binary changes. Persist minimal conversation/session/checkpoint metadata and expose recovery without requiring a surviving reply. | This is the product's central promise: Claude and a person can revise one game without fighting over ownership. | Interleave two AI edits and three hand edits, including one same-field conflict. Undo only the AI operation: unrelated hand edits survive; the overlap asks; restart preserves accessible recovery. Ctrl+Z and reply actions have documented, tested semantics across supported paths. |
| **X2 — M, 3–5 days** | Ship version-matched runtime declarations and a project typecheck; integrate diagnostics into `check_game_code`. Add lightweight validation that generated behaviors expose intended controls and preserve existing parameter keys/overrides. Start with flat fields, not a general schema language. | Generated code should be easier to validate here than in an ordinary typed project, and should remain designer-facing. | Deliberately wrong API calls fail before Play. A valid custom behavior typechecks and displays tunable fields. Renaming a parameter cannot silently abandon a tuned override. Do not claim unit checking unless units are actually encoded. |
| **X3 — M, 3–5 days** | Add bounded read-only inspection for a few kit states (Health, inventory, pickup/door state), event evidence, and structured assertions. Establish a small mocked-agent UI regression suite and CI around create, tune, undo, reopen, Play and export. Measure route/retry/latency before altering tool profiles. | Reliable feedback and ordinary-use tests matter more than another generator. | Tests prove coin count increments once, damage changes health, a gate opens, and no runtime errors occur. Deliberately broken mechanics fail. At least the core human-edit/AI-edit journeys run automatically without a paid model call. |
| **X4 — L, 1–2 weeks** | Finish **one** remixable five-minute game, in the dimension where the owner has the best existing content. Add only its necessary stock title/pause/result/restart UI, public pause/audio behavior, and configurable labels/layout presets. Retain one custom-code system with sliders. Add a bounded save/settings service only if the chosen game needs persistence. | Proves starting, tuning and finishing are one experience. Not every game needs an inventory designer or save migration framework. | A novice changes menu text, key gameplay values and one asset/animation by hand; another person understands controls and can win/lose/restart. Pause stops game simulation appropriately while menus remain usable. If saves are included, quit/reopen restores declared state and handles a failed save clearly. |
| **X5 — M/L, ~1 week** | Decouple a web-only build/ZIP, smoke-test the exact release over HTTP, and provide a simple sharing checklist. Package the editor for **one** supported desktop OS with required runtime/resources and clear install/upgrade instructions. Expand signing/updater/platform support after the pilot warrants it. | The promise is a game somebody else can play, not a screenshot or an out-folder known only to the developer. | Clean-machine tester opens the editor without the repo; a friend opens the exported game without Foliage/Claude. Assets, audio, menu focus, entry scene and relative paths work in the actual release. No publishing happens without explicit user action. |

**Optional substitution, not additive scope:** if the selected game exposes a concrete emitter-design blocker, spend **M** on a minimal emitter inspector instead of another optional improvement. Acceptance is changing rate/lifetime/color without JSON or a model turn, followed by correct save/reload. Do not let “full hand editability” expand into an immediate editor for every possible generated data structure.

### Later or never — explicit boundaries

| Decision / size | What to do | Vision rationale | Success / reconsideration trigger |
|---|---|---|---|
| **Freeze splats — S to enforce; extraction would be L** | Keep experimental/off the default path; no new splat providers, reconstruction features or core expansion. Do not undertake a 20k-line extraction now. | Avoid a large niche maintenance commitment without breaking existing projects. | No new splat coupling or default-prompt exposure; old projects still open. Extract only when there is a real packaging/performance problem or an external maintainer. |
| **Preserve art formats and hand editors; hide specialist workflow — S/M** | Keep pixel painting/animation, layered posing, sprite import and bake recipes. Hide scripts/checks/polish and specialist entry points behind relevant asset context. Freeze deep authoring expansion. | Editable generated assets are part of the vision, not an optional imitation of an art app. | Beginners use the main path without choosing among ten pipelines; existing assets remain editable. No new universal Art-editor rewrite. |
| **Freeze Plan; de-emphasize, do not replace — S** | Remove default top-level prominence if user testing supports it; keep the board editor and links. No executable-board graph or new project-management suite. | Preserve useful non-programmer planning without letting it compete with making the game. | Main workflow needs no board knowledge; users who use boards lose no work or manual controls. |
| **Keep macro sliders manual and AI-authorable — S for product rule** | Clarify local behavior settings versus multi-target project controls; expose “what this drives.” | Creative direction must not require asking permission from the model. | A user makes, changes and removes a macro without chat; driven settings are explainable. |
| **Freeze terrain/surface/synth/layer breadth — S** | Keep existing useful tools and presets; fix bugs and performance, but no larger worlds, new compositor family, or synth-workstation ambitions. | Depth already exists; reliability is the missing value. | New work is justified by the chosen game's demonstrated blocker or measurable regression. |
| **Defer generic rules graphs, sequence editor, universal UI canvas, arbitrary generated editors — L each** | Use kit additions and existing parameter cards first. | Otherwise “simplify” becomes four new engines within the engine. | Reconsider only after multiple finished projects independently hit the same uneditable limitation. |
| **Defer native mobile, multiplayer/backend/runtime-AI, marketplace and social platform — L each** | Explicitly support small single-player desktop/web games first. Keep offline runtime isolation. | These are separate products and operating burdens, not prerequisites for proving AI-first authoring. | Expand only after repeatable completion/sharing success and demonstrated target demand. |
| **Never do a big-bang engine/undo/plugin rewrite for line-count optics — L avoided** | Refactor only a tested, encountered boundary. Preserve project compatibility; do not delete old formats without migration. | One maintainer cannot maintain the current product and a replacement architecture indefinitely. | Each extraction removes a measured risk and lands with a passing compatibility fixture. |

## 5. The one proof that would answer the owner's question

**Prove a complete, reversible human–AI revision loop on a shipped small game.** Not a one-prompt generation, tool-speed demonstration, or beautiful capture.

Use the same model/version, comparable starting assets, fixed task budget and matched requested outcomes. Compare Foliage with plain Claude in a competent typed browser-game starter with preview/build tooling—not a deliberately empty folder. Let the baseline generate controls too; count that time. As a secondary diagnostic, a files-only Foliage arm could isolate the value of its live tools, but that is not required for the first pilot.

One task sequence:

1. Claude builds a small playable objective: movement, collectibles, hazard, win/lose and restart.
2. The novice **without another prompt** changes jump height, moves an obstacle, changes a visual choice and adjusts a generated control. Record the expected values and representation.
3. The novice asks Claude to add a new mechanic. During the turn, the novice changes a different setting by hand. The new mechanic works, and all unrelated choices survive.
4. Undo the AI revision. The human edits remain. Make a conflicting same-field edit in another trial: it produces an understandable conflict, not silent overwrite. Redo, save, close and reopen.
5. Export the exact game; a second person plays it without the editor or an explanation from the developer.

**Predeclare the pass conditions:** no lost hand edits, no wrong-scene/post-stop changes, working requested mechanics, understandable controls, accessible recovery after reopening, and a successful external playthrough. Record wall time, model turns, retries, total usage, expert interventions, and the percentage of requested changes achievable by hand. Zero unexpected resets is a hard gate; average speed cannot compensate for erased work.

Run a small repeated pilot—e.g. five novice sessions, with matched baseline tasks and at least three repetitions of the key model task. Set time targets before seeing results. This is evidence for the intended narrow use case, not a statistical claim to beat every engine or agent. No real turns were run for this review.

**My answer:** yes, Foliage has the right ingredients and a credible advantage. But its present strength is *editable construction*, not yet *trustworthy co-authorship*. The single thing that would prove it is a non-programmer finishing that revision-and-export loop faster, with less expert help, while losing none of their own decisions. Invest the next cycle in making that result boringly repeatable.

## Verification record

- HEAD confirmed as `9452693c83dbe7316ed1e1a75c7dc2188b8c109c`; working tree clean when inspected.
- All five supplied reports read in full; three pertinent supplied screenshots inspected; original tile automation commands and result inspected.
- Tracked TS/TSX line/file counts independently computed as reported above.
- `tsc --noEmit -p tsconfig.node.json`: **exit 0**.
- `tsc --noEmit -p tsconfig.web.json`: **exit 0**.
- In-memory scene update probe: confirmed removal of unrelated behavior/override data.
- In-memory play-test stub: 3 runtime errors, no `isError` returned.
- Headless gizmo picker: recorded drag origins hit `y` / `view`, not arbitrary sky.
- Metadata-only tool listing: base **47 / 62,823 chars**; extras, splats off **50 / 66,267**; extras, splats on **53 / 68,196**; guide **16,596 chars**.
- No app launch, actual game execution, full test-suite run, model call, web research, or repository modification. The passing probes/typechecks do not establish UI or shipped-game correctness.

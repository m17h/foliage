# Foliage build plan: course correction

**Start here · 2026-12-21.** Current work is [section 4m](#4m-as-good-as-plain-with-far-more-control).
Before that, the owner approved the full roadmap in [section 4l](#4l-finish-and-share-a-game).
That section sets the current order and gives the next session its starting point. Sections 1–3 describe
the original review and decisions. Check the dated work and the log before treating an old finding as open.

The working plan for Foliage. **Check items off (`[x]`) as they are finished**, and
add the date and commit when known. Anything new that gets discovered goes into the
right section here, so this file stays the single source of truth across sessions.

- Started: 2026-11-17, after the full review (5 reviewers + Fable and Astra)
- Full reports: `docs/reviews/2026-11-17/` (opus-1 UI, opus-2 AI, opus-3 scope,
  sol-1 Godot, sol-2 AI engines, fable-review, astra-review)

---

## 1. Where Foliage stands

**Foliage is not a mistake.** All seven reviewers agree the core idea works:
Claude builds things, then you move, resize and tune them by hand. Plain Claude
cannot do that. But the engine has **not yet proven** it is reliably better than
plain Claude, and it can still lose hand-made work in a few specific ways.

**Direction:** stop adding features, make Claude-and-you collaboration dependable,
then prove it with one real side-by-side test (section 8).

**What sets Foliage apart** (other engines now have built-in AI too): whatever
Claude makes, you can always understand it, change it by hand, and trust it is
checked and protected.

### What works well (keep and protect)
- Gizmos, snapping, multi-edit, scrubbable number fields
- Behavior cards with sliders, including on code Claude wrote
- Terrain sculpt and paint, the tile painter, the character timeline
- Quick Start: a playable hero in about 10 seconds
- The hands-on reviewer called hand control "the strongest case that Foliage is
  more than plain Claude"

### Verified findings (after Fable and Astra checked them against the code)

| Problem | Status |
|---|---|
| When Claude tweaks one setting, it can wipe your other tuned values on that object (`update_entity` replaces whole components) | Confirmed, top fix |
| "Undo Claude's changes" also reverts edits **you** made during the reply; Claude isn't told the undo happened | Confirmed |
| Lock guard can restore a whole scene file, including your edits during the same command | Confirmed (rare combination) |
| Code check is syntax-only, not type-checked; play tests don't fail when the game throws errors | Confirmed |
| Viewport gets 28% of the window (18% on a laptop) | Confirmed |
| Too many ways to do the same thing (~9 ways to add, ~10 ways to get a character, 8 screens) | Confirmed |
| No player save, pause, menus, scene transitions, editor installer; chat lost on restart | Confirmed |
| Exported games say "Saved progress is kept", but nothing saves | Confirmed, misleading |
| AI-made particle effects only changeable by editing JSON or asking Claude | Confirmed |
| "Critical: dragging empty sky in 2D moves the whole level" | **Overstated**: the test drag grabbed the move handle. Accidental tile-map drag still worth a small fix |
| "53 tools every request" | Overstated: 47 by default, 53 with splats on |
| 278k lines, 31k tests, 10 commits in 5 days, no UI tests or CI | Confirmed |

### What all five reviewers missed (from Fable and Astra)
- No real Claude session has been measured on the current build. The only one is from
  Nov 14, before tile maps and the gameplay kit. The benchmark script has never run.
- In that session Claude took the longest route, and "the movement is super slow" was
  typed into chat instead of fixed with a slider.
- Your approved build order had a menu/UI builder fourth; it was skipped for splats.
- Concurrency gaps: swallowed save failures, two chats editing one project, Stop not
  cancelling queued edits, stale undo confirmations, lock checks failing open.
- No upgrade path for old project files when the scene format changes.

### What the outside research says
- Built-in AI is no longer unique (Godot, Unity, Roblox, GameMaker, GDevelop all have it).
- Users of AI game tools mostly complain about unreliable iteration: ignored changes,
  broken mechanics, burned credits, and having to ask the AI to change simple settings.
- From Godot, adopt: code exposes tunable values as editable fields. Don't adopt: its
  node-heavy interface.
- Real gaps: menus and HUD laid out by hand, player saves, itch.io-ready web export.

---

## 2. Decisions

- [x] **Freeze new features, not creative control.** No big rewrites (plugin registry,
  ViewportEngine split, merged art editors, unified undo system, general timeline,
  visual scripting), no mobile, no multiplayer for now.
- [x] **Keep:** Pixel Studio, layered characters, 3D-to-pixel, sliders, Plan boards.
- [x] **Multiplayer:** deferred until one single-player game ships. (Owner agreed, 2026-11-17.)
- [x] **Keep list** above confirmed. (Owner, 2026-11-17.)
- [x] **All calls below approved by the owner** (2026-11-17): every point where Claude
  agreed or disagreed with Fable, Astra and the reviewers, and all suggestions.

### Where I (Claude) disagreed with the reviewers
1. Opus-3 "shrink Plan to a markdown file": keep Plan, but load its 4 tools only when
   a board exists.
2. Opus-1 "make sliders AI-only": rejected; sliders are the vision.
3. Research "Preview and Apply for every change": too heavy now. But fix the "Ask first"
   label, since engine edits currently skip approval.
4. Touch and mobile: not now. Web-only ZIPs are available as of 2026-12-11. See §4l P2c for host testing.
5. Multiplayer: not before one single-player game ships (owner's call).

### Where Fable and Astra differed (and the call made)
- Reply undo: do both. Limit it to files Claude wrote and show conflicts now; full
  selective undo later, only if the benchmark shows it matters.
- Loading tools by project type: do it, but only with before/after benchmark numbers.
  Loading by 2D/3D type is safer than on-demand loading.
- Concurrency and lock fixes: Now (Astra's view). They are silent data-loss paths.

---

## 3. Phase 1: Bug fixes (doing first)

Every fix needs a regression test. IDs are referenced in commits and reports.

### A. Your work must not be lost or overwritten
- [x] **B1** (done 2026-11-17) `update_entity` replaces whole components. Make it merge: behaviors per
  name and parameter, other components shallow; `null` still deletes; explicit
  `replace: true` for whole replacement (`scene-ops.ts:262-268`, `handler.ts:138-143`,
  `engine-tools.ts:55`).
- [x] **B2** (done 2026-11-17) Claude can run undo/redo on the shared stack and undo **your** last step.
  Refuse AI undo/redo unless the top step is Claude's (`editor-handlers.ts:42-60`,
  `editor-tools.ts:22`).
- [x] **B3** (done 2026-11-17) "Undo Claude's changes" reverts your edits made during the reply. Limit
  it to paths Claude actually wrote (Write/Edit, shell-changed files, engine RPC
  writes); show files both of you changed as conflicts; honest wording
  (`checkpoints.ts:484-513`).
- [x] **B4** (done 2026-11-17) After a reply undo, Claude isn't told. Tell the next turn what was undone
  (`store/agent.ts:550-564`).
- [x] **B5** (done 2026-11-17) Undo confirmation can be stale: bind it to file hashes and refuse with
  "changed since preview" if files moved on (`ReplyUndo.tsx:48-60`,
  `checkpoints.ts:524-531`).
- [x] **B6** (done 2026-11-17) Lock guard restores the whole scene file, losing your concurrent edits.
  Never silently overwrite an intervening editor write; restore only locked
  objects or keep both versions and surface a conflict (`shell-file-check.ts:114-138`).
- [x] **B7** (done 2026-11-17) Lock checks fail open when the guard errors. Refuse protected writes and
  show a visible diagnostic instead (`claude.ts:192-219`, `shell-file-check.ts:150-175`).
- [x] **B8** (done 2026-11-17) Save failures are swallowed before checkpoints/sends. Return real save
  results; block send/checkpoint/restore until saved or the user resolves it
  (`store/flush-editor.ts:17-19`, `persistence.ts:67-85, 246-257`).
- [x] **B9** (done 2026-11-17) Two chats can change one project at once; the reply's final checkpoint
  runs after the thread looks idle. One mutating turn per project, with a finishing
  phase (`Composer.tsx:86-87`, `store/agent.ts:282-290, 420-424, 603`,
  `claude.ts:103-116`).
- [x] **B10** (done 2026-11-17) Stop/timeout doesn't cancel queued engine edits, and a queued edit can
  land in a different scene. Give mutations a turn/scene identity and revalidate
  after waiting (`engine-rpc/handler.ts:68-71, 390-395`, `main/engine-rpc.ts:103-117`,
  `claude.ts:151-154, 333-346`).
- [x] **B11** (done 2026-11-17) Direct file writes are lock-guarded only for scene files, but the guide
  says tile maps, terrain and sliders too. Make the guide match reality (or extend
  the guard if small).
- [x] **B12** (done 2026-11-17) A removed terrain's picture can stay on screen until the scene drops
  the object.

### B. Claude must be able to tell whether the game works
- [x] **B13** (done 2026-11-17) Play tests don't fail on runtime errors, and a missing watch target
  passes. Report failure (`play-test.ts:60-91`).
- [x] **B14** (done 2026-11-17) Benchmark success is loose regex ("0 errors", "moving"). Use structured
  outcomes (`scripts/live-bench.mjs:125`).

### C. Claude's instructions contradict themselves
- [x] **B15** (done 2026-11-17) `place_objects` says never compute positions in a script; the core guide
  says write a script for layouts. Settle on one rule (`agent-core.ts:87-88`).
- [x] **B16** (done 2026-11-17) "Finish" runs on every request and can overwrite your hand-set look/mood.
  Run it only for new scenes; never change look fields you set unless asked
  (`agent-core.ts:110-127`).
- [x] **B17** (done 2026-11-17) Finish requires "sound on", but `set_environment` has no sound field.
  Add it (and 2D layer presets if small) or drop the step (`engine-tools.ts:70-79`,
  `handler.ts:338`).
- [x] **B18** (done 2026-11-17) Dead guide exports (`ART_TOOLS_GUIDE`, `ENGINE_TOOLS_GUIDE`) never reach
  Claude. Delete, or fold one decision table into the core (`agent-guide.ts`).
- [x] **B19** (done 2026-11-17) Nothing tells Claude to keep values you tuned by hand. Add one core
  sentence.

### D. Misleading text and UI glitches
- [x] **B20** (done 2026-11-17) Exported game README promises "Saved progress is kept"
  (`export/manifest.ts:110`).
- [x] **B21** (done 2026-11-17) "Ask first" says it approves every edit, but engine tools are
  auto-allowed. Make the wording match (`permissions.ts:16-18`, `Composer.tsx:23`).
- [x] **B22** (done 2026-11-17) Suggestion chips: say "Make a player…" when a custom player exists; name
  only one of several selected objects (`suggest.ts:24`).
- [x] **B23** (done 2026-11-17) Make card "Make the world bigger" shows a blank picture and 2D
  instructions in a 3D project.
- [x] **B24** (done 2026-11-17) View menu has two items for the same AI panel; Welcome's "Play a demo"
  duplicates the Lantern Hollow card.
- [x] **B25** (done 2026-11-17) The E key means both Rotate and eraser.
- [x] **B26** (done 2026-11-17) Accidental tile-map body drag in 2D; tile tools appear whenever a map is
  selected (`ViewportEngine.ts:1448-1464, 1596-1609`, `TileOverlay.tsx:127-131`).
- [x] **B27** (done 2026-11-17) Claude's `create_entity` steals your selection; `capture_viewport` with
  `view` moves your camera (`handler.ts:191`, `engine-tools.ts:84`).

### E. Performance and reliability
- [x] **B28** (done 2026-11-17) `describe_scene` output is unbounded. Add a cap with "… N more" and
  include behavior names (`handler.ts:80-89, 161-171`).
- [x] **B29** (done 2026-11-17) The Claude Code install check expires after 15 s, so almost every turn
  starts three extra processes. Cache it longer.
- [x] **B30** (done 2026-11-17) Flaky test: `src/main/project/service.test.ts` "caps the returned tree at
  5000 entries" times out under load.
- [x] **B31** (done 2026-11-17) `mv a.scene.json b.scene.json` past a lock restores `a` but leaves `b`
  as a copy (minor).

### F. Added after the bug pass (owner request, 2026-11-17)
- [x] **B32** (done 2026-11-17) Every Claude action carries an identifier. Each reply gets an id, and
  every action inside it (engine edit, file write, shell command, Blender run) gets
  an action id tied to that reply. Undo steps, saved files and the reply ledger record
  it. Goal: "what did Claude change?" is answered by lookup, not by guessing from
  timing, so reply undo, conflict detection and (later) highlighting what Claude
  changed become exact. Only changes made by outside programs remain unknown.
- [x] **B33** (done 2026-11-17) Lock-guard leftovers: when Claude's change to a locked object can't be
  merged cleanly, Claude's attempted file is saved to `.foliage/refused/` so nothing
  is lost, but those copies are never cleaned up. Clean them up automatically (keep
  the last few or about 7 days), and mention in the chat when one is saved.

---

## 4. Phase 2: Now (about 1–2 weeks, after the bugs)

| # | Change | Size | Done when |
|---|---|---|---|
| [x] N1 (done 2026-11-17) | Tell Claude what you changed by hand since its last reply (compact diff in editor context) | S–M | Follow-up turns keep your edits |
| [x] N2 (done 2026-11-17) | Viewport space: bottom panel closed by default, narrower empty AI panel, a hide-panels key | S | Viewport ≥45% at 1600×980 |
| [x] N3 (done 2026-11-17) | Rebuild the benchmark: 3 runs per prompt, a tweak turn, a hand-edit trap, a plain-Claude-Code arm | S–M | A results table exists for both arms |
| [x] N4 (done 2026-11-17) | Run the benchmark (section 8) and record results here | M | Numbers recorded below |
| [ ] N5 | Load tools by project type (no pixel/character/bake tools in 3D unless those screens are open; Plan tools only when a board exists) | M | 3D project sends < ~40k chars of tools, and the benchmark shows no regression |
| [ ] N6 | One default route per request type in the guide | S–M | Quality review shows equal or better games (fewer tool calls is a bonus, never the goal) |
| [x] N7 (done 2026-11-17) | Quality review of every benchmark game: Opus reviewers play and screenshot each game from both arms and grade it on a fixed rubric (visual polish, bugs, game feel, completeness vs the prompt, fun), without being told which arm made it | M | Quality scores recorded in section 8 for both arms |

## 4b. Pilot fixes: 2D quality (from the 2026-11-17 platformer pilot)

Reports: `docs/reviews/2026-11-17/pilot-foliage-visuals.md`, `pilot-foliage-feel.md`.
Verdict: the art, level generation and controller are good; the problems are engine
bugs where things touch (ground art vs colliders, corners, enemies) plus missing poses.
Every 2D game inherits these, so they come before the rest of the pilot.
**Rule (owner):** fixes must be engine-wide, not tuned to the pilot level: verify on
several setups (other generators, hand-made maps, custom art, demos; top-down and 3D
unaffected), keep existing projects working, keep new behavior tunable by hand.

| # | Fix | Size | Done when |
|---|---|---|---|
| [x] P1 (done 2026-11-17) | Side-view ground art drawn to the cell's top and open sides, so the drawn surface matches the collider (fixes hovering hero/enemies/props, slope joints) | M | Nothing hovers; slope ends meet flat grass |
| [x] P2 (done 2026-11-17) | Corner-proof grounding: grounded only when falling/still with contact under the feet; rounded-box collider for 2D platformer characters | S–M | No "landing" while rising beside a wall; no perching mid-air on corners |
| [x] P3 (done 2026-11-17) | Corner correction and ledge assist (near miss at a wall top pops up, keeps speed) | M | Scripted near-miss jumps clear the ledge |
| [x] P4 (done 2026-11-17) | Kit sprites get the kit's own collider size (not the placeholder capsule) | S | Collider matches drawn hero |
| [x] P5 (done 2026-11-17) | Jump/fall poses: leaning run frame as fallback; then jump, fall, land, climb frames in the kit | S then M | Hero never shows idle in the air |
| [x] P6 (done 2026-11-17) | Hits that read: short knockback with no braking (~1 m), pass-through enemies, defeated enemies stop colliding | S | Can't be pinned or stand on enemies; stomp doesn't re-bounce |
| [x] P7 (done 2026-11-17) | Pre-warm effects and sounds at scene start (first coin froze 73–78 ms) | S | No first-pickup hitch |
| [x] P8 (done 2026-11-17) | Side-view tree/bush art: trunk to bottom, no mid-air shadow; backdrop strips filled below base | S | Trees stand on the ground |
| [x] P9 (done 2026-11-17) | Level generator: trees only on flat solid ground, places off trees/slopes, walkable step rhythm, reachability check, edge walls, wired exit | M | Generated level has no unreachable coins or open edges |
| [x] P10 (done 2026-11-17) | Camera: `tilemap_create`/`set_up_character` move the camera to the start (and say so truthfully); side-view lead/look-ahead defaults; landscape play view | S–M | No "blank world" detour (cost Claude ~20 calls) |
| [x] P11 (done 2026-11-17) | Ground/water art: slope crest/foot pieces, flat-topped side water, seamless shading, earth-to-cave transition | M | No stair-step seams or water gaps |
| [x] P12 (done 2026-11-17) | Verification: capture mode with collider outlines; lint "not resting on a surface"; guide line for close captures along the path in 2D | M | Claude's checks would have caught P1/P8 |
| [x] P13 (done 2026-11-17) | Tool text: `describe_scene` lists layers; lock messages say who locked (engine vs user); `play_game` ignores harmless extra fields; guide says use `node`, not Python | S | The pilot's 4 tool errors can't recur |

## 4c. Quality fixes (from the blind quality review, 2026-11-17)

Reviews: `docs/reviews/2026-11-17/quality/` (platformer, village, arena + KEY.json).
**Result: Foliage games look clearly better but play worse.** Overall average Foliage 5.2/10
vs plain 5.7/10 (platformer 5.7 vs 5.0; village 4.8 vs 6.2; arena 5.0 vs 5.7). Foliage
wins visual quality in every game type (8–9 vs 3–7.5) and loses on gameplay bugs (village
2,2,2 vs 9,8,8). Every Foliage 3D game had the same engine-level failures, so these are
engine fixes, not Claude's choices. Same rule as 4b: engine-wide, verified on many setups.

| # | Fix | Size | Done when |
|---|---|---|---|
| [x] Q1 (done 2026-11-18) | 3D world bounds: walking/jumping off the world falls forever with no reset (all 3 Foliage villages, arenas). Default fall-reset/kill plane for 3D characters; generated/kit arenas have walls you can't jump over and no corner gaps | M | No Foliage 3D game lets the player fall forever |
| [x] Q2 (done 2026-11-18) | 3D third-person camera collision: camera ends up inside the hero's head, roofs, props and walls; opening view starts inside a wall; tilt limits | M | Camera never clips into the hero or geometry in review runs |
| [x] Q3 (done 2026-11-18) | 2D hero random freezes: hero stops moving while the key is held (on a bush 2.5 s, top of a slope 17 s, mid-jump); likely from the new rounded box / step-up / ledge help | M | 0 freezes across scripted runs on many levels |
| [x] Q4 (done 2026-11-18) | Uncrossable gaps after "undo the moving platform": two Foliage platformers had a gap only a moving platform could cross, and a script referring to a platform that no longer exists. Check whether "Undo Claude's changes" restored everything the follow-up changed, or the build already relied on it | M | Undo restores a fully playable build; reach check covers it |
| [x] Q5 (done 2026-11-18) | Game loop by default: plain's best games had lives/timer/game over/win/restart; Foliage's had less. Make the kit's default games have a clear goal, lose state and restart (ties to the Phase 3 finish-a-game kit) | M–L | Every generated game has win/lose and restart |
| [x] Q6 (done 2026-11-18) | Smaller: coin counter shows a total ("3 / 10"); interaction prompt ("E") drawn near the object, not in the dirt; door interaction radius; enemies that start chasing before the player moves; one enemy merging into another | S each | Fixed in review runs |

## 4d. Quality fixes, round 2 (from the blind review of the fixed engine, 2026-11-18)

Reviews: `docs/reviews/2026-11-18/quality-r2/` (platformer, village, arena + KEY.json).
**Result: Foliage now makes the better games.** Foliage 6.8/10 vs plain 4.9/10
(platformer 8.0 vs 4.75; village 7.0 vs 4.7; arena 5.3 vs 5.2). The top platformer and
village are Foliage's. Arena is still a tie and the weakest type (best: plain C 6.5). Same rule as 4b/4c:
engine-wide, verified on many setups, existing projects keep working.

| # | Fix | Size | Done when |
|---|---|---|---|
| [x] Q7 (done 2026-11-18) | 3D third-person camera still ends up inside walls, houses and bushes (arenas A, F; villages B, E: 16 s inside a bush with the hero wedged); hero hidden behind a cliff corner ~10 s after turning the camera | M | No review run has the camera inside geometry or the hero hidden for more than 1 s |
| [x] Q8 (done 2026-11-18) | Tell the player what to do and how. Controls hint at the start and on the title card, from the game's controls and what the hero can do (the arena heroes could attack with a click, but nothing said so). The "defeat" goal shows "★ 0/2" with no words: give it an enemy icon and a label. Lives are hidden automatically when nothing in the level can hurt the player (peaceful village) | M | Reviewers know the goal and the controls in every game; no unexplained counters |
| [x] Q9 (done 2026-11-18) | A hand edit that opens a way out (the bench moved an arena wall 1.5 m, so the player falls through the corner and loses a life) gets one editor notice, "The player can leave the arena here", with Show me. Claude mentions it and keeps the edit. Lint also flags walls the player can climb from nearby crates | M | The bench's wall move produces the notice; no false notices on demos or generated levels |
| [x] Q10 (done 2026-11-18) | 2D polish: pickup sparkles that never clear; ↑ also jumps (W/↑ climb on ladders); hero drawn in front of water; coins drawn under the HUD; sheer steps; a pond pit a standing tap-jump can't leave (reach check counts standing jumps out of pools) | S each | Fixed in review runs |
| [x] Q11 (done 2026-11-18) | 3D village: hero wedged on hedges/house corners; invisible world edge in open land (show the edge: hills, fence or fade); one unexplained life lost near a cliff foot (village B) | M | Investigated, fixed, and not seen in review runs |
| [x] Q12 (done 2026-11-18) | Benchmark: reviewers are told the 5 scripted "user" hand edits per game (they include a hot-pink recolor and a moved wall) so they're noted separately from build quality. Both arms get the same kind of edits, so the comparison stays fair | S | Review prompt lists the edits |
| [x] Q13 (done 2026-11-18) | Screen banding the owner saw in the 3D games. Find which artifact it is (gradient steps, shadow acne, z-fighting, dither patterns, post-effect stripes), fix the root cause engine-wide, and check 2D too | M | Before/after crops show no banding on many setups (starter, fog, night, interior, water, imported models); the look is otherwise unchanged; the frame-time cost is measured |

## 4e. Pixel art: ideas brought in from pixel-art-gen (2026-11-30)

The owner's separate prototype (`pixel-art-gen`, ~2k lines) was
compared with Pixel Studio (~14k lines). Pixel Studio is ahead almost everywhere; three pieces
are worth porting. Not ported: dual-grid tilesets (tile maps just stabilised), the Unity
importer (Foliage is the engine), the QuickJS sandbox (ours is stronger), its exporters and history.

| # | Change | Done when |
|---|---|---|
| [x] X1 (done 2026-11-30) | AI "fake pixel art" images become real sprites: drift-tolerant grid recovery, robust cell size, per-cell confidence, background cut that keeps enclosed dark areas. Measured before: the owner's wizard image not detected (face lost in fallback); synthetic mean 22.8% vs prototype 59.6% | Benchmark test well above both; wizard recovered 1:1; no false grids on paintings/photos; plain-words import flow |
| [x] X2 (done 2026-11-30) | Enforced limits on Claude's pixel edits (selection = scope for that reply; refused outside it), user approvals of frames/animations, user locks Claude can't remove | Every AI write path checked by a test; scope chip in chat; Approve on the timeline |
| [x] X3 (done 2026-11-30) | Motion checks: missing in-between, part jumps, twitch, no follow-through, nothing held; motion picture for Claude; key-pose workflow in the guide | Few or no findings on good kit/demo animations |

## 4f. Engine depth: gaps from the Godot 4.7 comparison (2026-11-30)

Review: `docs/reviews/2026-11-30/godot-gap-update.md`. **Filter (owner approved):** a feature
goes in the engine only if it (1) replaces something Claude gets wrong or does differently
each time, (2) gives the user a hand-editing surface, or (3) lets Claude check its own work.
Everything else Claude writes in game code when a game needs it. Same rules as 4b: engine-wide,
verified on many setups, existing projects keep working, the in-app AI is told what is built in
but stays free to write its own. Touch controls: not now (owner, 2026-11-30).

| # | Change | Done when |
|---|---|---|
| [x] G1 (done 2026-11-30) | **Type checking** of game code: ship the engine's `.d.ts` + tsconfig into projects; `check_game_code` and the file check report type errors with file:line | A wrong field or method name in a behavior is reported before Play; demos and templates check clean |
| [x] G2 (done 2026-11-30) | **Tweens**: `game.tween(...)` for any number/vector/color, easing, chains, parallel, callbacks, cancelled with the entity | Kit behaviors that ease by hand can use it; guide shows it |
| [x] G3 (done 2026-11-30) | **Paths**: a Path object with points dragged in the viewport (2D and 3D, closed/open, curved); "follow path" on MovingPlatform, Patroller, Enemy/Wanderer and cameras | Claude places a route, the user drags its points, the follower uses it live |
| [x] G4 (done 2026-11-30) | **3D navigation**: baked navmesh from colliders (recast-navigation-js, MIT), rebaked on change, crowd avoidance; Enemy/Companion use it; grid A* stays as fallback and for 2D | Enemies route around obstacles, don't merge or wedge, on arena, village, interior and terrain setups |
| [x] G5 (done 2026-11-30) | **List and table parameters** on behavior cards (lists of numbers/strings/entities/objects/sounds, lists of records) | A wave list or loot table is editable on the card without code; old saved values keep working |
| [x] G6 (done 2026-11-30) | **Settings in the pause menu**: volume per sound group, fullscreen, key rebinding; kept between plays | Every GameRules game has them; rebinding shows in control hints |
| [x] G7 (done 2026-11-30) | **Effects editor**: edit a Claude-made particle effect on its card (shape, rate, color/size over life, speed, gravity, lifetime) | No JSON needed for the common settings; live in Play |
| [x] G8 (done 2026-11-30) | **Event trace**: during Play, what fired, who received it, what the action did or why it failed; shown in the editor and to Claude | "Why didn't the gate open?" answered from engine state |
| [x] G9 (done 2026-11-30) | **Built-in screens and HUD editable by hand** (limited): move, resize, restyle and relabel the GameRules screens and HUD parts | Title/pause/HUD changes made in the editor survive Claude's edits and show in exports |
| [x] G10 (done 2026-11-30) | **Sequences** (limited timeline): keyframe position/rotation/scale, visibility, light, camera and sound cues for doors, cutscenes, camera moves; built on G2/G3 | A door opening + camera move + sound made and retimed without code |
| [x] G11 (done 2026-11-30) | **Joints** as a component: hinge, fixed, rope/distance, slider (Rapier), with gizmos | Swinging door, chain and rope bridge made and tuned by hand |
| [x] G12 (done 2026-11-30) | (cheap) **FBX/OBJ import** converted to glTF through Blender | Dropping an .fbx gives a working model when Blender is set up, a clear message when not |
| [x] G13 (done 2026-11-30) | (cheap) **See the code**: read-only code view from Assets and behavior cards, "Open in my editor" | Any project code file opens read-only in the app |
| [x] G14 (done 2026-11-30) | (cheap) **Lighting check, then build if needed**: indoor 3D and night 2D visual review; light probes/baked ambient for interiors, light occluders for 2D only if scores are low | Before/after scores recorded |
| [x] G15 (done 2026-11-30) | (cheap) **Model LOD**: automatic simpler versions of heavy imported models at distance | Frame time measured on a large scene before/after; no visible popping up close |

**Skipped (owner approved):** reflections, depth of field, shader editor, custom audio routing,
video playback; Godot features that only help a human programmer (script editor, debugger,
visual shaders, import/plugin systems, multiple renderers, native code).

---

## 4g. NOW: Point at it and change it (decided 2026-12-08)

**Why:** the owner's core problem is still open. While testing a game they see something
(a menu button a bit too big, a color, a building to turn slightly) and still have to
describe it to Claude in words. Today you can pause a game but can't click anything in it,
and menus Claude writes as code can only be changed by asking Claude. Foliage's reason to
exist is **Claude does the hard work, and you can point at anything and change it.**

**Feature freeze until 4g is done:** no new feature areas. Bug fixes and the items below only.

**Design calls (made 2026-12-08):**
- Changes made while paused are **kept** in the scene file, not thrown away on Stop. Look
  and settings changes go to the object's saved values; moving something makes the new spot
  its start position. A small "Saved to scene" note says so, and undo works as usual.
- Something the game made while running (a spawned enemy, a shot) shows what made it (the
  spawner object or the code file); edits go there, or "Ask AI about this" names it for Claude.

**Stages, in order:**
- [x] **G1. Click to select in the paused game** (3D and 2D; done 2026-12-08, chunks 1 and 3). The game answers what is under
  the pointer (new `pick` message in `src/shared/play.ts`), the editor selects it, outlines
  it in the game view and shows its card in the inspector. Edits reach the paused game at
  once (new live set message for transforms, look and components) and save to the scene. (M)
- [x] **G2. Handles on the paused game**: move, rotate and scale drawn over the paused frame
  with the game's own camera. (M) (done 2026-12-08, chunk 3, with Look around and drops from Assets)
- [x] **G3. Click the game's UI**: HUD parts, title, pause and game-over screen buttons are
  clickable while paused and drag/resize like "Preview screens". (M) (done 2026-12-08, chunk 4:
  whole piece first, snapping guides, Make this screen my own, code UI place and size)
- [x] **G4. Menus as data (UI builder)**: screens and menus Claude makes are a layout file
  the editor can show and edit by hand, not code only. Claude's guide sends custom menus
  here. (L) (done 2026-12-08, chunks 2 and 4: UI documents, edited by hand in the paused game
  and in Preview screens, undo with the world, Claude's writes keep hand-set fields)
- [x] **G5. "Ask AI about this"** (done 2026-12-08, chunk 3) on anything selected in the game, so a request carries
  exactly what was clicked ("make this glow", not "the second building on the left"). (S)

- [x] **G6. Tuning panel works really well** (owner, 2026-12-08; done 2026-12-08: implementation notes at the end of the design): custom sliders, switches,
  choices, colors and buttons Claude makes on request, game-wide across scenes, live in Play and
  the paused game, custom screen filters, a verify loop for Claude. Plan:
  `docs/design/2026-12-08-tuning-controls.md`. (L)

- [x] **G7. Live numbers** (owner, 2026-12-08; done 2026-12-08, branch `wt/live-numbers`): the numbers,
  colors, switches, texts and vectors Claude writes into code are hand controls (behavior cards' "Numbers in
  its code", draggable values in the code view, "Make a slider for this"), live in Play and the paused game,
  written back into the file as an undoable edit Claude is told about. Design:
  `docs/design/2026-12-08-live-numbers.md`. (L)
- [ ] **G7 follow-up:** text values in code ("Game over") can't become Tuning controls yet. Tuning gained a
  `text` kind on a parallel branch; connect `liveAddress` (`renderer/src/live-numbers/LiveControls.tsx`) and
  `makeSliderFor` to it. (S)
- [ ] **Next review round:** a hands-on blind review of the Game/Here views, Live numbers and round-2
  rough-edge fixes (merged 2026-12-08 without a separate reviewer pass). (M)

Full design for G1–G5: `docs/design/2026-12-08-pause-edit.md`.

**Status 2026-12-08:** G1–G6 built, reviewed hands-on by three independent Opus reviewers, all their
findings fixed; 3036 unit tests and 16/16 UI scenarios pass. Waiting on the owner's own test (below) and
the proof-test rerun. Build 0.2.0.

*Done when:* in Lantern Hollow and Ring Runner, the owner can pause, click 10 different
visible things (including a HUD part and a menu button), change each in seconds without
typing, and every change survives Stop and a restart.

**Then:** rerun the proof test (section 8) on the new build, with one added step: "fix 5
things you noticed while playing, without typing".

**Owner, meanwhile:** make one small game yourself and write down every moment you had to
type something you would rather have grabbed. That list orders G3–G5 and what follows.

---

## 4h. Effects that are yours (owner approved 2026-12-08: build all of it)

**Why:** built-in effects alone won't satisfy people; they want effects made for their game
(with Claude or by hand) that stand out, plus good built-ins. The owner lifted the freeze for
this area. Design and findings: `docs/design/2026-12-08-effects-yours.md`.

**Step 0 (protect and connect):**
- [x] (done 2026-12-08) E0.1 Hand edits saved in the effect file (`hand` record + write guard) (S)
- [x] (done 2026-12-08) E0.2 Click a particle in the paused game selects what plays it (S–M)
- [x] (done 2026-12-08) E0.3 Effect picker for behavior settings (`effect` param type) (S)
- [x] (done 2026-12-08) E0.4 Small fixes: thumbnails refresh, "once" badge, part copy on built-ins, one copy route (S)

**Step 1 (effects that are yours):** all done 2026-12-08/09
- [x] E1 Effect workbench, sharing its renderer with `view_effect` (`renderer/src/effects/workbench/`)
- [x] E2 Your own particle pictures + pixel art done right (stepped fps, quarter turns, pixel ribbons, palette lock)
- [x] E3 Project effect style (`effects/style.json`) + guide rule: signature moments get custom effects
- [x] E4 Full hand controls in the workbench (parts, chains, bursts, every field); inspector keeps ~7 rows
- [x] E5 Claude's eyes: motion/swing, bloom, real pixels per unit, game-size cell, numbers, `check`, budget, craft guide, `play_game` frames
- [x] E6 Impact feel: shake, flash, hit-stop (own clock channel) + player "Shaking and flashing" setting
- [x] E7 Starter kit (12 game moments) + built-in pixel pictures; behaviors use them as new defaults
- [x] E8 Takes: variation strip, pins, Claude's takes (`view_effect` `variants`)

**Step 2:** [x] 2D ground and top-down height · [x] Beams: laser, lightning, loot beam ·
[x] Object trails (dash, sword swing) · [x] Tags, families, search, disk-cached thumbnails

**Step 3:** [x] Library: 79 built-ins with families, a quality gate (`library-gate.test.ts`) and a
gallery (`scripts/effect-gallery.mjs`) · [x] My effects across projects + `.effect` import/export

**Status 2026-12-09:** built by Opus agents in 6 waves, reviewed hands-on by two independent Opus
reviewers (UI, and Claude's path/robustness), all their important findings fixed. 4006 unit tests and
23/23 UI scenarios pass. Older projects get a one-time upgrade (`upgrades` stamp in the project file)
that keeps their old behavior effect defaults, so their timing doesn't change.
Known small gaps: the behavior-settings summary line shows an effect's file name; "Plays" squeezes
at the narrowest inspector; 2D "skid sparks" and pale additive effects on light 2D backgrounds are weak.
Next: the owner tries it (make a hit, a pickup and a spell for one game, with Claude and by hand).

---

## 4i. 2D comes alive (owner approved 2026-12-09: build all of it)

**Why:** a look at advanced 2D techniques (2026-12-09) found Foliage already has most of them
(layers, 2D light with automatic normal maps, glows, outlines, moods, weather, fitting tiles,
layered characters with springs, effects workbench). These are the gaps worth filling. Each one
gets a hand control and a path for Claude (scene/effect/rig fields, guide text, a way to check),
works in 2D on several kinds of game, and leaves existing projects looking as they did unless
noted. The owner lifted the freeze for this area.

**Wave 1:**
- [x] (done 2026-12-09) C1 **Smooth pixel camera**: measured first: the camera already scrolls in whole
  screen pixels (a code comment said art pixels; fixed). The real problem was a followed player wobbling
  ±1 px; fixed in C9 (steady follow), with an optional "Pixel-art motion" camera setting (M)
- [x] (done 2026-12-09) C2 **Bending effects and breaking sprites**: a distortion part in effects (heat haze, shockwave
  ring, swirl, wobble) drawn in 2D (whole art pixels) and 3D; sprites that break into their own pixels
  and dissolve away (with an edge glow); workbench controls and library entries (L)
- [x] (done 2026-12-09) C3 **Colour cycling**: palette ramps (Pixel Studio) and any sprite's colours can cycle over time
  (waterfalls, lava, runes), loop or back-and-forth, with a speed; tile maps too (M)
- [x] (done 2026-12-09) C4 **Scene transitions**: fade, pixel dissolve, iris (to a point such as the player), wipe and
  pixelate for scene changes and the finish-a-game screens, with colour and time (S–M)
- [x] (done 2026-12-09) C5 **Creatures that animate themselves and painted characters that bend**: rig chains (tails,
  tentacles, snakes, scarves) that follow and wave, legs that step on their own, and smooth (non-pixel)
  rig parts that bend at joints like Spine meshes (L)

**Wave 2:**
- [x] (done 2026-12-09) C6 **Wind and touch**: 2D sprites and plant tiles sway with the scene's wind and bend when
  something walks through, in whole art pixels; hanging things swing (M)
- [x] (done 2026-12-09) C7 **Water that reflects**: 2D water (side view and top-down, tile maps and a plain water area)
  reflects what is above it, ripples, has surface waves that react to things entering, and wobbles
  what is under it (L)
- [x] (done 2026-12-09) C8 **Shadows from 2D light**: sprite shadows that lean away from lights, and walls, solid tiles
  and marked sprites that block 2D light with soft shadows (L)
- [x] (done 2026-12-09) C9 **Painted 2D depth**: layer blur and atmospheric haze for non-pixel 2D art (pixel art stays
  crisp) (S–M)

**Then:** two independent hands-on reviews (UI, and Claude's path/robustness), fixes, the full checks.

**Status 2026-12-09:** all nine built by Opus agents in two waves (each in its own worktree), merged
with the overlaps combined by hand, reviewed hands-on by two independent Opus reviewers (UI and look;
Claude's path and robustness), and all their findings fixed by three more agents. 4291 unit tests and
24/24 UI scenarios pass. Found on the way: the sprite/tile pixel-snap shader patch had never applied
(three.js names the chunk `project_vertex`), fixed in C9; tile map changes never reached a running or
paused game (painting, settings, Claude's edits), fixed in the review round with a new `settings` op
for Claude and hand edits merged on file reloads. Older projects render the same except the snap fix
(sprites at in-between positions now land on whole screen pixels).
**Gaps closed the same day (owner approved):** a sprite that "doesn't reflect" is left out of side-view
water too; new dungeons are lit by the torches you see (none behind pillars or in doorways, a brazier in
deep rooms, light that reaches across the room, so shadows show), new castles and cave runs by farther
torch tiles (new map setting Light reach). The visual pass over everything not yet seen on screen is
done; it found older bugs, fixed for every 2D game (see the Log).
Left until a game needs them: parallax layers neither cast nor receive 2D shadows; animations can't key
single chain segments; glow halos in blurred layers stay sharp. Not run on macOS.
Next: the owner tries it (a night level with torches, water, swaying plants, a dissolve and an iris).

---

## 4j. Feels good to use: motion and many conversations (owner request, 2026-12-10)

**Why:** after a first real test ("newtest", great results) the owner asked for smooth opening and closing
everywhere, and for several Claude conversations at once that know about each other.

- [x] (done 2026-12-10) **Motion:** every panel, window, screen and floating layer opens and closes smoothly, from one shared
  set of tokens and kit pieces; reduced motion respected
- [x] (done 2026-12-10) **Several conversations at once**, each aware of the others: told who works on what
  with a message and in the middle of a reply, `other_conversations` tool, the first change to something
  another is working on is held, engine calls never overlap, the game is one test at a time, the open scene
  is not pulled away, undo leaves the other's files alone (`src/main/agent/README.md`, "Several conversations")
- [x] (done 2026-12-10) **Conversations easy to manage:** tabs with live status, a list of all of them
  (working, open, earlier) with search, rename, stop and delete; kept with the project on this computer
  and continued after a restart, queue and undo included
- [x] (done 2026-12-10) **Reasoning level** per conversation, with the model in one menu
- [x] (done 2026-12-10) **Steer or queue** while Claude works (Enter / Alt+Enter); waiting messages can be
  edited, moved, sent now or dropped, and wait for the user after a stop
- [x] (done 2026-12-10) **"Claude is working…"** in flowing color, a glow around the box, the same look in
  the chat, tabs and list
- [x] (done 2026-12-10) **Working on the same thing** (owner's idea): asked for twice, the first conversation
  keeps it and the later one passes on its wishes; hand edits reach working conversations at once; any number
  that changed the same things are checked together by a fresh Claude when all are done, which fixes small
  clashes or asks. Always visible (a card in each chat), nothing to do for the user
- [x] (done 2026-12-10) **Duplicate** (owner's spec, 2026-12-10): in the world, another of the same (shares its asset) or as
  unique (its own copies); in Assets, always an independent copy
- [x] (done 2026-12-10) **Which asset is this?** Under an object's name the inspector shows the asset it uses, where it
  is and who else in the scene shares it; several objects selected say whether they use the same one
- [x] (done 2026-12-10) **Loading box** with real progress for every project opened, made or copied
- [x] (done 2026-12-10, as 4k Experiments) Later, only if wanted: **Try it separately** (a conversation works in a copy of the project; compare, keep or drop)
- [ ] **Proposed, for the owner to decide: skins for 2D characters** (UV-mapped sprites: each animation pixel
  stores which pixel of a small skin picture it shows, so one animation set wears many skins). Best first step
  is characters baked from 3D models, where the mapping can be made automatically; optional, never the default

---

## 4k. Beyond newtest, experiments, game data and equipment (owner approved 2026-12-10)

**Why:** the owner's one-prompt game "newtest" is the new floor for graphics and animation, and the
goal is always to go past it ("there is no ceiling"). Foliage is a real engine for every kind of game;
while it is built the focus is 2D pixel art: top-down, side view and 2.5D (a 3D world seen at an angle,
all of it in pixel art; the owner's Space Game 2 and 2.5D MMO in `Documents/AI Projects/Games` are
references). Everything gets a hand control and a path for Claude, as always.

**Order** (decided by me, the owner left it to me; three Opus agents work in parallel, each in its own
copy, merged and reviewed here):

- [x] (first pass done 2026-12-10, branch t3/pixel-art-game-quality) **Beyond newtest:** fresh one-prompt games in all three views, judged against newtest and the best
  pixel-art games, and engine-wide fixes to what holds them back (art, animation, the guide, the tools).
  Measured before and after; never tuned to one game. Review: `docs/reviews/2026-12-10-beyond-newtest/`.
  Done: 3D pixel look (`environment.pixels`, Look › Pixel art), AngleCamera (fixed angle, see-through
  blockers), art-direction topic and higher-aiming playbooks, richer built-in backdrops, flying enemies,
  own tilesets (added once, solid, colliders after loading), `scripts/quality-bench.mjs`.
  Second pass done 2026-12-10 (branch t3/improve-pixel-art-views, `docs/reviews/2026-12-10-beyond-newtest-2/`):
  stepped light in every material (`shades`, default 4), clean textures and a painted texture
  (`texture`) for the 3D pixel look, background unchanged when it is turned on; lives readout pops
  instead of the "×2" box; murky pictures said in numbers; placement check fixed on own tiles; Claude's
  play tests keep their own save. 2.5D and side view clearly better; top-down environment art not.
  Third pass 2026-12-10/11 (branch t3/improve-game-art-quality, `docs/reviews/2026-12-10-beyond-newtest-3/`,
  cut short by the owner's weekly usage: 6 before, 5 after builds, 2 stopped, 2 not started). In and verified:
  game palette (`art/palette.json`, presets or a color per group; View › Game palette, Colors row on tile maps;
  `set_environment`/`tilemap_create` `palette`; new projects start with one, old ones unchanged, checked on the
  knight) used unprompted by Claude in 3 of 3 top-down builds; painted ground art (grass tufts, warm pebbles,
  laid cobbles, flower clumps, drooping pines, leafy crowns); 2.5D painted texture without camouflage, round
  foliage (`pixels.round`), Crisp (`pixels.crisp`: sharpened art pixels, hard terrain-layer edges, crisp color
  textures), new looks 0.7 / 0.35, saved looks 0 (jungle after-build verified; mine not); own tilesets: interior
  variants now drawn (engine bug: only the first was), `pattern` + seamless field in `pixel_generate` autotile
  (fox after-build: no grid); landscape bench. Why top-down stayed kit-like: own ground took 6+ calls and no tool
  said the map had every game's colors; the palette is one call and `tilemap_create` now says so.
  Follow-ups from that review (see [December 12 results](docs/reviews/2026-12-12-live-art/README.md)
  and §4l P1c for current status): (1) re-run the unmeasured prompts (`--only topdown-desert,iso-mine,iso-castle,side-hedgehog`)
  and check the mine's camouflage fix and Crisp + Texture grain (maybe crisp 0.25); (2) top-down buildings and
  layout: richer kit buildings (tones, wear, roof shapes, porches, signs), denser start dressing in clusters by
  doors and walls, and find out why Claude skips the guide's signature-buildings step (0 of 3); (3) shore foam
  (per-pair edge art drawn by the terrain over water); (4) painted-ground edge tiles that keep the field's tuft
  density; (5) side view: level framing (the fox's further frame was a narrow shaft)
- [x] (done 2026-12-10; `docs/design/2026-12-10-experiments.md`) **Experiments** ("Try it separately"): a conversation can work in a copy of the project kept out
  of sight. A flask on its tab; a switch at the top between "My game" and the experiment, both playable;
  "Bring into my game" lists what changed in plain words (objects, art, code and settings, with before
  and after), every part can be left out, what the user changed meanwhile is marked, Claude finishes the
  merge and the overlap check runs; one undo step. Keep or throw away; several experiments of one idea
  can be compared. Claude may suggest one before a big change; the user decides
- [x] (done 2026-12-10) **Game data** (like RPG Maker's database, but every part the user's own): tables of anything the
  game has (items, weapons, armor, enemies, skills, classes...) with fields the user names and types
  (stats and more), rows to fill in, change and try out; starting tables offered, never required.
  Inventories with item types and slots the user creates, renames and deletes. Read and changed by game
  code and by Claude
- [x] (done 2026-12-10; `docs/design/2026-12-10-gear.md`) **Equipment on characters:** slots on a character (made, renamed and deleted by the user) and
  whether and where each one shows on it (which part, in front of or behind, what it hides); items drawn
  once per facing that move with the part they are on; a "try on" view; Claude makes items that fit a
  character's size, style and colors and checks them in every animation; recolors for variants; 3D
  items on the model's bones. Players swap gear while playing
- [x] (done 2026-12-10; `docs/design/2026-12-10-baked-gear.md`) **Gear on characters baked from 3D:** each item is a small
  3D piece on the model's skeleton (rigid on a bone, or skinned to the character's own bones), baked with the same
  frames, facings, camera, size, light, style and outline as the character into its own layer that knows per pixel
  where the body is in front; worn layers are composed over the sheet in the game (equip, swap, saves, recolors,
  `sprite.wear`); only changed items re-bake, in the background; the pixel-art screen's Gear section tries things on
  and fits them on the skeleton; Claude looks with `baked_pixel_art` `gear`
- Skins (UV-mapped sprites) stay an open idea for later
- [x] (done 2026-12-10; owner's yes 2026-12-10; `src/main/blender/README.md` "Foliage's own copy") **3D tools built in:** Foliage gets its own copy of Blender 5.2 LTS the first time a 3D
  model is needed (official build from Blender's mirrors, checksum checked, ~390 MB once, asked before, run only while working); an installed Blender is used instead, never a second copy.
  The composer's Blender chip goes; Settings › 3D tools keeps "Use my own Blender", ask-before-running, off and the
  license note. GPL headers on `src/main/blender/python`. Research: `docs/research/2026-12-10-blender-for-everyone.md`

---

## 4l. Finish and share a game

Approved by the owner on 2026-12-11, including all seven feature proposals. Keep the creator in control
from the first prompt through shipping. A change made by hand must survive a new prompt, undo, reopening
and export. Keep the current stack. Give each creative feature a hand control and an agent path, keep
existing projects working, and measure quality alongside latency and usage.

**Handoff · 2026-12-12, Windows playtest build.** P0a–c, P1d, P2a–b, P2d and P3a–b are in place.
All three reference games have complete playable loops. The local Windows and browser
checks now include relaunch and reload. Read the [live art review](docs/reviews/2026-12-12-live-art/README.md),
[web test procedure](docs/WEB-EXPORT.md) and [Windows export checks](src/main/export/README.md).
The [new comparison and resume instructions](docs/reviews/2026-12-12-finish/README.md)
cover nine completed sessions, the Blender Undo fix and the blind picture review.
Open proof includes the other nine trials, fresh art, repeat Play latency, long-session
process growth, real ChatGPT sign-in and switching, the intended public host,
lower-end hardware and another person's playthrough.
The owner deferred macOS. For scope see
[the implementation brief](docs/design/2026-12-11-finish-and-share.md), [Windows measurements](#windows-baseline--2026-12-11)
and [the benchmark guide](README.md#measuring-performance).

**Next for Codex.** Experimental editor-tool chat and switching are wired in dd479c3.
Read [the host notes](src/main/agent/README.md#codex-integration-status) and
[switching criteria](docs/design/2026-12-11-finish-and-share.md#codex-and-claude).
Use one dedicated Codex home with official ChatGPT sign-in. Personal CLI settings
can load unrelated instructions even with project documents disabled. Keep the
terminal profile unchanged. The [local provider test](src/main/agent/README.md#testing-the-installed-client-without-a-subscription-turn)
covers a new process and resume. Always clear and recheck a restored environment.
The installed client passed the two-process local fixture on Windows again on
2026-12-12. Two real Claude replies passed the disposable
[provider test](src/main/agent/README.md#live-subscription-checks) including restart, a hand
edit and exact Undo. Foliage's dedicated Codex profile was signed out. Once ChatGPT sign-in
is complete, run the readiness check, then the three-turn mode for both switch directions.
Keep native shell and file writes off. Test expired sessions,
workspace restrictions, usage limits and experiment-specific model conversion.
Keep using the local fixture for routine changes while live verification is pending.

**Next for performance.** See [tracing and build memory](#tracing-and-build-memory)
and [Honeybell Farm first Play measurements](#honeybell-farm-and-2d-kit-startup).
See the [latest Play and Stop measurements](#play-and-stop-after-the-windows-fixes).
Fresh Honeybell Farm copies open in about 3.5 s on this Windows machine.
Use `--startup-memory` to measure opening the 111-frame farmer and atlas on a
lower-core machine. The four-logical-processor run below still used the desktop GPU.
Play reuses the engine across compatible projects. See [the code edit timings](#play-after-a-code-edit)
and the [hour-long memory test](#memory-during-play-and-switching).
Measure click to first draw and first interaction separately. Keep the fallback for unsupported
imports. Investigate 2D startup, frame initialization and the first Ring Runner Tuning update
with `--trace`. Keep restart isolation, live values, stack mapping and paused editing intact.

**Next for art.** Open Honeybell Farm from Welcome. Use a fresh copy after any demo
changes, since a returning user can choose an existing copy. Scenario 53 plays the
two orders with movement and interaction keys, including Stop, Continue and replay.
The marked gate leads back to the farmhouse. The roof fades on the rear approach.
The market cart, both approaches and the actual delivery have narrow and wide test pictures.
Scenario 52 covers village placement, Populate and undo. Check new generated scenes at
the player start and from the game camera. See the [independent review](docs/reviews/2026-12-12-live-art/README.md) for the live builds and separate targeted replays.

**Play checks.** See [the creator guide](README.md#repeat-a-gameplay-test). Use fresh
copies of Ring Runner and Honeybell Farm. Scenarios 55–58 exercise authoring, failure,
repair drafts, private saves, Continue, conflict recovery, recording and replay. A check
reopens the game within the editor. Windows export tests now quit the actual player
and relaunch its extracted executable. For P3a, use [Gameplay replay](README.md#inspect-a-gameplay-recording).
Scenario 64 compares a deliberately broken game with its original and a repair. Choose
**Play from here** to take over in a private game after the recorded samples match.
Scrubbing alone only changes the picture.

**Next for visual review.** See [Review an AI reply](README.md#review-an-ai-reply)
and [the checkpoint notes](src/main/agent/README.md#reviewing-a-completed-reply).
Scenario 59 reviews a mixed Codex reply, including two later edits. Scenario 9
reviews a Claude reply in 3D and undoes it. Both use scripted editor tools.
Scenario 59 also rejects selected independent properties, checks stale selections and
undoes the group. For a completed reply with clean ownership, choose objects and files
in a copy. The main process backs out the reply in the copy only. Selection begins
empty. Direct references can prevent removing a linked image or behavior.
Review warns about files loaded by the last Play, even through aliases or computed paths.
Exercise relevant routes before review. Whole-file Undo stays separate.

**Recovery.** [Project history](README.md#open-an-earlier-version) opens the saved
files as an experiment. Use the Experiments menu → Bring into my game. A branch
from history leaves the AI check off by default. Scenario 61 recovers just one name
and checks the exact saved bytes after Undo. Test failures during writes separately
from crashes and power loss. A checkpoint survives a failed merge. Scenario 69
restores a deleted sprite and its entire sheet → PNG chain, then undoes all three.

**Next for web release.** File → Export game → Web only → Preview web game.
Scenario 54 checks the exported game in a fresh Chromium partition at a nested path.
Test the ZIP on an actual static host in other browsers, including embedded play,
input, sound and saves across reload. Publishing remains a separate creator action.
Scenarios 67 and 68 repeat the nested-path, asset, input and reload checks for the
platformer and 3D game. The [three-browser matrix](docs/WEB-EXPORT.md) passed in
clean profiles on loopback, with delayed responses and cross-site frames. The [asset warnings](src/main/export/README.md) are advisory.

For P0d, repeat the memory and stress runs separately on integrated graphics and
a modest laptop. Keep macOS deferred. For P1b, use the same multi-step edit and hand change on the same demo for
each provider. Compare elapsed time, retries, usage and the saved game. Scenario 65
measures one part of that workflow with scripted calls. Recheck the open prompts in
4k and the release checklist in section 8. Record evidence and risks in section 9.

### P0 · Protect work and make performance reproducible

- [x] **P0a** (2026-12-11, b5e3f92) Block incomplete saves. Exercise failed HUD and game-data writes, retries, deletes and
  independent files. Check Play, export, project switching and AI restore points.
- [x] **P0b** (2026-12-11, e4a0e94) Query watched objects directly in play tests. Cover the 200-object boundary and large worlds.
- [x] **P0c** (2026-12-11, 39c8291, tested on Windows) Check in a Windows/macOS benchmark for both demos, first and repeated Play, editor idle,
  frame timing and increasing object counts. Publish commands and a local baseline.
- [ ] **P0d** Broaden performance coverage.
  - [x] 2026-12-11, f83108f. Scroll 524,288 tiles, animate 256 lit sprites and render 48 seeded
    campfires with pooled lighting. Verify draws and activity. Isolate each workload from ordinary Play.
  - [x] 2026-12-11, 9f97b50. Fly over a 2,048 × 2,048-cell 3D terrain in a separate Ring Runner
    Play. Check main-camera draws, travel and changes in the distribution of detail levels.
  - [x] 2026-12-11, c37ad06 and 7a215e3. Measure 900 chat rows and two simultaneous scripted
    experiments. Check scrolling, older edits, separate editors, saved changes and undo checkpoints.
    Reserve each experiment's hidden editor before it starts (8ce83ba).
  - [x] 2026-12-12, 8dc1ef6. Add `npm run bench:perf -- --memory` for one hour or
    `--memory-smoke` for a short check. Verify isolation of edits, frame removal,
    disposal, World objects, heap after collection and process working sets.
  - [x] 2026-12-12, dde39cf. Isolate the cost of sampling, playing twice in one
    project and switching twice without Play. Measure the editor process and its
    backing storage independently. See the [Windows runs](#memory-during-play-and-switching).
  - [x] 2026-12-12, 9c1238e and 013dc1d. Separate collection frequency from
    switching. Compare retained response objects and release unread optional
    responses, including missing palettes and sliders. See [the measurements](#memory-during-play-and-switching).
  - [x] 2026-12-12, dba1664, 2196951 and ba9978d. Bound character previews,
    release unused responses and WebGL contexts, wait for shader linking before
    disposal and sample each process through 12 seconds of idle without attaching
    the editor debugger.
  - [x] 2026-12-12. Repeat the previous hour's 1,128 measured cycles without
    attaching the editor debugger. The Play renderer accounts for the largest
    increase and exits during the quiet window. See [the process measurements](#play-and-stop-after-the-windows-fixes).
  - [ ] Explain the remaining 141 MiB idle difference. Compare repeated long and short
    runs without other activity, including longer idle periods and a switch-only control.
  - [ ] Compare on integrated graphics and a modest laptop. macOS is deferred.

### P1 · Make iteration fast and check the game

- [ ] **P1a** Profile builds, load less at startup and speed up Play. Track cold/warm times independently.
  - [x] 2026-12-11, a2a415f. Share engine module lookups within each build. Keep project resolution
    independent and clear the cache on rebuild. Test import vs require and freshness.
  - [x] 2026-12-11, 0637e7d. Use native esbuild paths for shared modules in Play and exports.
    Retain engine-only access and package checks. Verify matching output on both demos.
  - [x] 2026-12-11, f83108f. Separate save checks, build wait, navigation, module evaluation, physics,
    runtime, project files, scene loading and first draw. Time automatic code restarts and live Tuning.
  - [x] 2026-12-11, 52a422e. Pack rig sheets once, yield between clips by elapsed work, and fetch
    sprite colors and normals together. Test output parity and missing normals.
  - [x] 2026-12-11, 59880e7. Time game script response preparation separately from the remaining
    trip to bundle entry. Retain the compiler's UTF-8 bytes and give each frame its own stream.
  - [x] 2026-12-11, d35b264. Use the starting game's behavior registry during automatic
    restarts. Fall back to a separate inspector if needed. Test pause, cancellation, errors,
    waiting callers, stale responses and project closure.
  - [x] 2026-12-11, 9ee583e. Load Pixel Studio on first picture. Preserve the shared styles,
    store and save lifecycle. Paired production builds differed by 259,374 fewer initial
    JavaScript bytes (58,466 gzip) and four more initial chunks. The new studio chunk
    was 263,504 bytes. Scenario 8 verified opening, drawing, undo, redo and autosave.
  - [x] 2026-12-11, d4df73f. Trace Play before the game frame exists. Measure WebGL and
    the studio reflection map separately. Capture first Play, repeat, editing and Tuning.
  - [x] 2026-12-11, 2bfefa4. Skip studio reflections for plain 2D and sky-lit scenes
    while keeping the map for lit meshes, including a 3D portal in a 2D game and a
    late spawn. Check custom game code. A real WebGL context loss still needs testing.
  - [x] 2026-12-11, 15f1018. Keep Play source maps in UTF-8 and avoid re-encoding the
    game to compare live values. Check byte parity, non-ASCII text, real stack locations,
    adjusting a speed without restarting, paused editing, undo and export.
  - [x] 2026-12-11, f9ae7c5. Record draw, lighting and program counts on each Tuning
    change. Verify the report during a combined trace and stress run.
  - [x] 2026-12-11, 04a5523 and 75858d2. Benchmark Honeybell Farm and reuse rendered
    2D kit sheets on Play when art version and palette match. Cut the measured first click
    to first frame from 7,944 to 2,551 ms. Repeat median went from 317 to 339 ms.
  - [x] 2026-12-11, 26e74d3. Reuse one ready built-in tile atlas on a cold cache miss.
    Two fresh farm runs measured 866 and 880 ms to first Play. No transfer on six restarts.
  - [x] 2026-12-11, 4adacf6. Draw 2D shapes by scanline and let scenery build alongside
    animations on editors with at least four hardware threads. Verify identical pixels,
    lighting maps and metadata on five samples. Measure two fresh farm opens below.
  - [x] 2026-12-12, 18ebd9c. Defer eight editors until first use. Measure the scripts
    and preloads in the renderer entry, then test screen switches and focus.
  - [x] 2026-12-12, 01ffc6b and 6b18048. Reuse the Play engine build and resolve
    generated behavior imports eight at a time through the ordinary resolver.
  - [x] 2026-12-12, 4d01dc4. Build particle pictures once alongside the editor.
    Verify all bytes against the generated version and test local fallback.
  - [x] 2026-12-12, 676d2eb. Share one immutable engine build across projects.
    Keep per-project module bindings, error handling, source maps and fallback.
    Invalidate on changes to the engine and its dependencies.
  - [x] 2026-12-12, e519575, 718335f, aeed8f5 and 2492582. Measure Tuning
    creation and first drag, submit lighting shaders together, strip Play-only
    whitespace and load compatible physics bytes separately. Keep maps and fallback.
  - [x] 706e6fb, 3aa41a7 and 96c393a. Measure first input separately. Load tool
    implementations on the first request, build validators once and reject stale calls
    during loading. Resolve each Windows path ancestor through the native API.
  - [x] 2026-12-12, 88ac815, 747a6cc, d3050ea and ac57c80. Remove three
    ineffective dynamic imports, resolve game files asynchronously within the
    project, reuse atlas data, upload pixel sprites directly and defer cloud noise.
  - [ ] Bring repeat Play under 150 ms, keep first Play below 500 ms across runs
    and measure startup and first use on more hardware.
    Reduce navigation and initialization further. Targets remain 500 ms first and 150 ms repeat.
- [ ] **P1b** Let creators choose Claude or Codex and reduce AI round trips and context.
  - [ ] **P1b.1 · Subscription access.** Detect the local Codex installation and ChatGPT sign-in,
    guide setup and recheck readiness. Keep credentials with Codex. Never silently use a paid
    API key or another provider. Show understandable errors and a way to recover.
    - [x] 2026-12-11, c11b01f. Settings → AI accounts and chat → More → AI accounts. Detect
      the local client, check ChatGPT sign-in on request, explain setup and allow rechecking.
      Do not send a prompt. Tested with installed clients on Windows and simulated failures.
    - [x] 2026-12-11, c8a06c5. After ChatGPT sign-in, offer **Check editor tools**.
      Test registration in a disposable folder with no model turn or editor calls.
      Clear the result on account refresh. Keep sign-in, compatibility and usage separate.
    - [x] 2026-12-11, f4e9e50. Warn in Settings if extra instructions loaded. Never display
      file paths or contents. Keep successful tool registration separate from chat availability.
    - [x] 2026-12-11, dd479c3. Use a Foliage-only Codex profile with browser sign-in,
      cancellation, sign-out and model discovery. Test with synthetic callbacks. The
      installed client returned an expected browser host and accepted cancellation.
    - [ ] Complete real browser sign-in and verify the signed-in profile across restart.
    - [x] 2026-12-12, 4d7a630. Recognize workspace, expired account, quota and
      rate-limit errors during setup or a turn. Return fixed advice and keep raw
      server details out of chat. Synthetic errors only. Unknown cases stay generic.
  - [ ] **P1b.2 · Editor integration.** Connect Codex to the same project context, engine tools,
    permissions, streaming, Stop, steering, checkpoints and undo as Claude. Keep experiment
    boundaries, file protections and changes made by hand intact.
    - [x] 2026-12-11, e45bc1f. Share turn ownership, project gates, editor tool handlers,
      permissions routing and checkpoints. Verify Codex streaming, steering, cancellation,
      tool validation and experiment routing with a scripted server. Check the installed
      app server accepts a temporary thread with editor tools without starting a model turn.
    - [x] 2026-12-11, cd1f673. Save provider attribution, preserve legacy Claude records and
      verify that a scripted Codex edit in a 3D project undoes to the exact original scene.
    - [x] 2026-12-11, c8a06c5. Disable configured MCP servers for the compatibility check.
      Verify sandbox, environment, approval policy, feature flags, hooks and server status
      for new and resumed sessions. Stop on incomplete results or unexpected tools.
    - [x] 2026-12-11, f4e9e50. Verify tool exposure during a local mock turn with the
      installed Windows client. Block inherited instruction sources before prompting.
      Test multi-step token totals and avoid recounting previous replies on resume.
    - [x] 2026-12-11, f4e9e50. Route validated editor calls through local program consent
      without loading remote services. Verify allow, deny, stop, disconnection and early
      completion. Exercise a declined 3D tools download in the editor.
    - [x] 2026-12-11, dd479c3. Connect the provider to the editor host. Bind each session
      to its game and conversation. Exercise a resumed turn with a fresh CLI process and
      local mock provider. Restore empty environments and check before sending.
    - [ ] Verify live turns, recovery, isolation across clients and per-provider session
      resumption after an editor restart.
    - [x] 2026-12-16. Sub-agents for both providers, with a live count in chat (working, done)
      and the list in the reply's details. Claude replies now wait for background sub-agents,
      which were cut off before, and give them the Foliage guide. Codex starts up to six with
      the editor tools. Codex also gets the game's own notes and a correct list of its tools.
      Claude in an experiment is told so. Tested with both installed clients on loopback
      services and an editor scenario with exact Undo. No live subscription turn yet.
    - [x] 2026-12-16. Codex reads, searches, writes, edits and deletes project files (game code)
      through Foliage's own tools, with Claude's locks, approvals, file and type checks and
      Undo, and makes 3D models with Blender. Its sub-agents too. Older Codex chats get new
      tools by themselves. Tested with the installed client on a loopback service and in the
      editor (write, catch a mistake, fix, play, exact Undo). No live subscription turn yet.
    - [x] 2026-12-16. Undo covers `build`, `dist`, `target` and the like for both providers and for
      commands, up to 5,000 files or 200 MB a folder. Both providers' file tools refuse what
      Undo can't cover. Older restore points never take these folders for deleted.
    - [x] 2026-12-16. Codex searches the web, runs commands and uses PixelLab. Both providers add npm
      packages (`install_packages`), as does File › Packages by hand. Not tried in a live
      subscription turn or on macOS yet.
  - [x] **P1b.3 · Easy switching.** (2026-12-11, dd479c3, scripted scenario 50) Put the provider picker beside the model in chat. Remember
    the choice and each provider's model. Support switching either way in an existing conversation
    between replies. Show what context goes to the new provider. Keep private session IDs separate.
    Preserve old Claude projects, chat history and an easy return to Claude.
  - [x] 2026-12-12, 9aaac30. Show time, tool calls, failures, retries and available
    provider usage under each new reply. Compare full scene summaries with changes
    since a revision. Group creation and updates in one undo. Scenario 65 measured
    9,326 versus 1,057 JSON bytes on 80 props and one new box. Bytes are not billed tokens.
  - [x] 2026-12-12, 0d17826, 8bf8f82 and e95d43a. Separate cached input where
    supplied. Omit overlapping reference sections in one answer. Check real Claude
    edits and restart with a disposable project. Both Opus 5.5 turns used two tools
    with zero errors in 5,108 and 4,398 ms. A hand rename and the first box survived
    byte-for-byte Undo of the second box. No live Codex comparison yet.
  - [ ] **P1b.4 · Prove parity.** Test both directions on Windows and macOS, including sign-out,
    limits, missing installs, restart, cancellation, undo and an edit to a real game. Compare time,
    tokens, tool calls, retries, hand-edit survival and reported usage by provider. See the
    [acceptance criteria](docs/design/2026-12-11-finish-and-share.md#codex-and-claude).
- [x] **P1d · Public releases and updates.** (2026-12-16) The repository is public. Foliage checks its
  GitHub releases 1 second after opening and shows a toast; Settings › Updates checks again,
  downloads and installs. Work is saved before it closes. `npm run release` publishes a version and
  `scripts/check-update.mjs` updates a real installation. Open: code signing, a Mac download.
- [ ] **P1c** Finish 4k's art follow-ups and improve composition across genres. Start the three reference
  games below and use their real production problems to prioritize fixes.
  - [x] 2026-12-11, 0083989. Pick from the actual fitting buildings, keep residential plots
    for homes and respect explicit landmarks. Skip doorstep props if placement fails.
    Check 64 seeds and real Populate with undo and redo. Existing objects stay in place.
  - [x] 2026-12-11, 5bae6df and b84d40a. Add a cross-gabled farmhouse and pumpkin
    blossom and fruit to the kit. Keep storage beside the corner of a house where space
    allows. Check the opening and harvest views, then walk the full path to the stall.
  - [x] 2026-12-11, 845354c. Connect front steps to generated village roads. Keep props
    and fences out of the route. Check the seed 7 brick house and undo in scenario 52.
  - [x] 2026-12-11, b373544. Extend the path through the wheat gate, require a front
    approach to bake and check Continue while carrying the pie in scenario 53.
  - [x] 2026-12-12, f681fd6. Mark the wheat gate, fade the obstructing farmhouse
    and verify the approach from behind and delivery at narrow and wide sizes.
  - [x] 2026-12-12, f98d519. Start a fresh farm by the front door and gate at
    Honeybell's camera scale. Frame the starting point in the 2D editor. Keep
    96 editable crops in the default fields instead of 508, paint the decorative
    rows, and verify an imported two-tile porch rug in both Play views.
  - [x] 2026-12-12. Four real Claude builds, 17 captures each, independent
    Astra review. See [live games and separate replay experiments](docs/reviews/2026-12-12-live-art/README.md).
    Reproduced and fixed blank frames during Continue (61ba584) and false errors
    from automatic restarts cancelled by Stop (b2238ef). 7b0ccd8 bounds waits
    while the editor is hidden and allows longer cold character setup.
  - [x] 6f7e460 and f367572. Estimate projected character size for new angled
    pixel scenes. Allow optional X/Z limits that keep the hero in frame.
    4510aaa adds painted shore foam and matches adjacent grass density.
  - [x] 5e59dec and 2cfd4bb. Let creators label counters, preserve hidden totals
    in a custom HUD and choose a picture for remaining lives. Verified a delivery
    before and after in copies of the live oasis game.
  - [x] 2026-12-12, 737c0d8 and ac57c80. Add visible stock and signs to shops
    and flag possible low contrast or HUD cover in game captures. Check two
    Blender models and replay four archived games. See [pictures](docs/reviews/2026-12-12-finish/README.md).
  - [x] 2026-12-12, 382cc5c. Trace stray sparks in the knight scene to looping
    effects starting before their parent transforms were applied. Compare 48
    [castle frames with three spark settings](docs/reviews/2026-12-12-finish/README.md#why-the-castle-paving-sparkled)
    and test particle positions before the first draw.
  - [ ] Check repeatability on fresh creations. Watch for dark enemies on noisy floors,
    blank storefronts and hazards behind the HUD.
- [x] **P1d** (2026-12-12) Reusable no-code play tests with assertions on game state, events and persistence (section 5).
  - [x] 2026-12-11, 393896d. Author and reorder timed input and checks for the scene,
    objects, health, inventory counters, score and events. Report the first failure.
    Isolate progress and settings. Limit each run to 50 steps, 60 s of input and waits,
    and 90 s overall. Keep test files out of exports.
  - [x] 2026-12-11, 7bf07bf. Rerun saved checks with `play_game` and include a working
    example in Ring Runner. Test broken mechanics and repairs with the same checks.
  - [x] 2026-12-12, bedafae. Serialize editor writes to the same file, compare after
    staging and on retries, then offer Save as copy if another edit changed the file.
    External processes can still write between the last filesystem check and rename.
  - [x] 2026-12-12, c14ccf1 and c3a162c. Verify saves, restart with in-memory
    progress, and count stacked and equipped items without creating inventories.
    Record overlapping keyboard input as editable steps. Run at 1×, 1.5× or 2×.
  - [x] 2026-12-12, 7e27615. Include a first-harvest check in Honeybell Farm.
    Verify Continue and deliberately skip it. Record and replay a sprint in Ring Runner.

### P2 · Give creators better decisions and an easier release

- [x] **P2a** Visual AI change review with per-change acceptance, conflicts, previews and undo.
  - [x] 2026-12-12, a8bff5f, 3f93eb3, 9e43a03 and b4261d4. Review completed
    Claude and Codex replies in chat. Compare properties and code, preview small PNGs,
    follow direct JSON references, see later edits and focus objects or former locations
    in the open scene. Scenarios 9 and 59 passed.
  - [x] 2026-12-12, b191a22 and b1de07e. Preview independent properties on existing
    objects, reject a selection, recheck after later edits and undo the group.
    Include World pictures when the active scene matches the saved file.
  - [x] 2026-12-12, a2134d5. Try a reply without its changes in a separate copy, select whole objects,
    art, scripts and settings, and undo the group. Skip this route if files changed
    again or ownership is uncertain. Check direct JSON dependencies on removal.
  - [x] 2026-12-12, 4533654. Follow declared behavior names, local module imports and direct game file
    calls across the reviewed files. Refuse removal of a script still linked by
    a retained object. Explicitly flag some computed paths for manual testing.
  - [x] 2026-12-12, 9fd05a6. Record successful project reads in the latest Play
    frame. Review and recovery flag loaded paths, including computed ones. Up to
    4,096 paths in each of four recent projects. This is advisory. Unvisited paths
    can still matter. Shared-file conflicts remain manual.
- [x] **P2b** 2026-12-12, b1de07e and de3e571. Save and preview art direction,
  check pixel art against the guide and tell both providers about it. Try the
  distinct guides in Honeybell Farm and Kitepost. Scenario 62 checks reopening
  and a conflicting edit. The notes do not automatically repaint the project.
- [ ] **P2c** Standalone web export with local preview, validation and an upload-ready ZIP (section 5).
  - [x] 2026-12-11, eaadf6a. Desktop, Web only and Both in the dialog and agent tool.
    Root-level index.html, separate ZIPs and byte counts, direct art warnings, loading
    screen and isolated local preview with a nested path. Scenarios 13 and 54 passed.
  - [x] 2026-12-12, c5f18fc and f681fd6. Inspect nested assets, filename case,
    common dynamic references and large downloads. Test the actual 2D and 3D assets,
    movement and reload under a subdirectory for Kitepost and Tidechime.
  - [x] 2026-12-12, e8f1b31, 7c06549, 3649e11 and 45790d4. Check itch.io limits
    while counting the archive. Isolate exported games from editor messages.
    All 18 direct and embedded tests passed on Chrome, Edge and Firefox on
    Windows, including audio output in the browser, input and checkpoint reload.
  - [x] 2026-12-12, a01f1e8. Compare downloaded script and art with the ZIP,
    including [a separately served URL](docs/WEB-EXPORT.md#check-an-existing-upload-against-a-tested-zip).
    Test the URL mode on loopback directly and embedded.
  - [ ] Check acceptance and delivery on the intended public host. Publishing stays a separate creator action.
- [x] **P2d** 2026-12-12, b1de07e. Explain measured frame stages, draft an AI request,
  compare redraw time and pictures at two quality settings, cancel or apply on
  the next Play, then undo. Scenario 60 covers the editor and game tool.

### P3 · Make it easy to revisit a moment

- [x] **P3a** Record gameplay, replay failures, rewind and verify a fix against the same input.
  - [x] 2026-12-12, 9aaac30. Bounded keyboard input, private progress, a seeded
    replay, a 15-second timeline, collision and event inspection, editable checks
    and a selected picture for a draft. Test failure and repair in scenario 64.
  - [x] 2026-12-12, 117065b. Compare sustained differences even when the ending
    matches, identify contacts by object, record the scene revision and build, and
    include up to two relevant code excerpts in an editable question.
  - [x] 2026-12-12, a440baa. Schedule consecutive recorded inputs against one clock. Replay through
    a selected moment from a private save. Keep the full clip and its check.
  - [x] 2026-12-12, cfdd5eb. Record and replay keyboard input on fixed 60 Hz ticks.
    **Play from here** replays up to a minute, checks revision, build, events and
    periodic game samples, then lets you try a new move in private. It preserves the
    original and regular saves. Hidden state, wall clocks and custom random sources
    can still diverge. This does not restore an arbitrary JavaScript heap.
- [x] **P3b** Visual project history, selective recovery and branching from a checkpoint.
  - [x] 2026-12-12, b1de07e and bc58033. Show previews, storage and retention.
    Verify saved blobs before branching and recover an object through the merge
    screen. Check both folders for stale changes, group map chunks, protect newer
    edits on undo and roll back a simulated disk failure.
  - [x] 2026-12-12, a2134d5. Offer to include the restored parent, sprite sheet and image. Keep
    conflicts manual. Verify a deleted object, its art and grouped Undo in
    scenario 69. Test interrupted writes and separate changes during rollback.

### Shipping proof

- [ ] Finish a top-down farming/adventure game, a side-view platformer and a small 3D exploration game.
  Use the release checklist in the brief for each. Repeat section 8 with the current engine.
  - [x] 2026-12-11, b84d40a. Honeybell Farm is the first playable top-down reference.
    One short order with title, pause, sound, checkpoints, an editable HUD and replay.
    Windows and web exports created. Windows executable launched locally.
  - [x] 2026-12-11, f6b0c50. Take the second order, cut wheat, bake at the farmhouse
    and carry the pie to market. Change the wheat target or set it to zero for one order.
    Stop and continue both harvests, deliver and replay in scenario 53.
  - [x] 2026-12-12, 0071674. Kitepost has three deliveries, optional stamps, a
    double jump and a checkpoint after each delivery. Scenario 63 falls, continues,
    wins and replays. Platformer characters now honor the latest checkpoint on falls.
  - [x] 2026-12-12, de3e571. Tidechime uses 19 original models. A route through
    three islands writes a song to play at the harbor. Scenario 66 stops, continues,
    retries the wrong song, calls the ferry and starts over. Both games include
    menus, audio, editable HUDs, game plans and example Play checks.
  - [x] 2026-12-12, 66e7971. Export all five demos to desktop and web on Windows.
    Check ZIP contents and launch each extracted executable in its own player
    profile. Exercise the offline network restrictions separately. See the
    [export test instructions](src/main/export/README.md).
  - [x] 2026-12-12, 87da79f and 16ab38a. Quit and relaunch all five extracted
    Windows games in their own profiles. Recover the farm crop, Lantern Hollow gem,
    Kitepost stamp and Tidechime marker. Ring Runner resets its score by design.
    Export a list of optional files to avoid unnecessary 404s.
  - [x] Recheck the final five Windows ZIPs and the three reference web ZIPs.
    Keep copies after successful relaunch with `FOLIAGE_KEEP_TESTED_ZIPS=1`.
    [Playtest notes](docs/PLAYTEST.md) cover first actions, recovery and endings.
  - [ ] Test a hosted web copy and have another person play through the Windows ZIP on
    a clean machine. Record any confusion, especially the first action and how to return
    to a watered plant. A passing editor test only covers the route it walks.
- [ ] Ship a complete single-player game before reconsidering multiplayer, framework rewrites or new
  large editing systems. Refactor shared responsibilities incrementally during the work above.

### Windows follow-up · first draw and first input

The measurements below use the same i9-14900KF desktop and RTX 4070 Ti SUPER.
Use `npm run bench:perf -- --restarts 5` for an ordinary run. The figures here
are observations of individual runs. Tracing, memory sampling, UI tests and
subscription builds can change timings. Keep separate copies of the results.

- aeed8f5 reduced the eager engine JavaScript from 11,953,640 to 9,374,485 bytes
  before the physics change. 2492582 serves the same 3,082,103 WebAssembly bytes
  without base64 decoding on every new page. In runs secCXo and gMo8rp, the
  median time navigating to the entry script for five repeats moved from
  66 to 49 ms in Lantern Hollow, 65 to 45 ms in Ring Runner and 65 to 48 ms
  in Honeybell Farm. These two runs overlapped other work.
- 96c393a kept the path checks on every read and write. In alternating Windows
  builds with ten unchanged restarts per variant, the Lantern Hollow median
  moved from 373 to 326 ms. Asset preload fell from 125 to 80 ms. Honeybell's
  preload moved only from 74.6 to 73.2 ms. Keep the narrower claim.
- 718335f submits the lighting passes together when the first HDR control
  changes the scene. A small three-run comparison went from 451 to 389 ms
  median. The first move can still wait for rendering. Check `--trace`.
- 3aa41a7 defers the tool implementations and builds request validators once.
  Production renderer entry and module preloads went from 14,013,770 bytes
  in 77 scripts to 13,746,635 in 101 before later HUD and terrain work.
  Watch the extra requests and first tool latency on slower machines.

Run iacqjT used `--startup-memory --restarts 2` with the process restricted
to four logical processors. It shared the desktop with the hour test. This
exercises limited CPU concurrency but cannot substitute for an integrated GPU.

| Game | Open (ms) | Click to draw (ms) | Click to observed action (ms) | Probe to action (ms) | Sampled private MiB, open / first Play |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lantern Hollow | 2,254 | 768 | 924 | 10 | 797 / 1,052 |
| Ring Runner | 1,137 | 1,494 | 1,570 | 12 | 701 / 1,007 |
| Honeybell Farm | 4,454 | 896 | 1,208 | 240 | 1,319 / 2,021 |

The action is dismissing the title or moving in Ring Runner. Click to action
includes driver polling and arranging the input. Honeybell's editor private
memory reached 665 MiB in the 56 opening samples. Combined working sets peaked
at 1,494 MiB during open and 2,251 MiB across 17 first Play samples. These
samples can miss brief peaks and cannot attribute every byte to an atlas.

**Final standalone timings.** Runs x7RID1 and T5UcwQ, in that order, after
the hour test and other suites exited. Each repeat value is the median of
five unchanged restarts. Each first value is one click in a fresh process
and demo copy. Background compilation can overlap opening.

| Game | Open (ms) | First Play (ms) | Repeat (ms) | Code edit to draw (ms) |
| --- | ---: | ---: | ---: | ---: |
| Lantern Hollow | 2,494 / 2,482 | 477 / 485 | 264 / 268 | 646 / 644 |
| Ring Runner | 1,110 / 1,123 | 451 / 478 | 172 / 161 | 528 / 524 |
| Honeybell Farm | 3,470 / 3,464 | 779 / 802 | 259 / 274 | 580 / 601 |

Lantern Hollow and Ring Runner reached the 500 ms first-Play target here.
No repeat median reached 150 ms. All six gameplay samples measured 240 fps
with no counted hitches. The farm still recorded 11 idle draws in both runs.
First Ring Runner Tuning creation took 509 / 536 ms and the initial move took
454 / 480 ms. Later moves were 13 / 14 ms at the median. The small earlier
shader experiment does not establish a reliable end-to-end improvement.

### Play after a code edit

Windows, 2026-12-12. Fresh copies on the same machine, `npm run bench:perf -- --restarts 3`.
Each run includes one code edit per game. Milliseconds below include the editor detecting
the edit and the game drawing again. First and repeat measure pressing Play. Repeat is
the median of three restarts. These local samples describe this machine only.

| Demo | Previous edit | Reuse engine | Also batch imports | Final compiler time | First Play | Repeat |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lantern Hollow | 1,409 | 841 | 725 | 100 | 587 | 379 |
| Ring Runner | 1,201 | 651 | 554 | 87 | 515 | 205 |
| Honeybell Farm | 1,219 | 652 | 656 | 65 | 844 | 339 |

A separate trial preloaded static engine chunks. The three repeat medians rose from
402 / 204 / 340 to 406 / 209 / 354 ms, so we removed that change. All three final runs
measured 240 fps during active gameplay and zero sampled hitches. The 500 / 150 ms
Play goals remain open. Compiling is only part of the remaining wait.

For the editor split measured at 18ebd9c, initial JavaScript fell from 14,779,394 to
14,005,172 bytes (3,802,598 to 3,632,374 with gzip). Count unique JS sources and
module preloads in the built renderer index. This measures bytes, not launch time.

With the prebuilt particle atlas (4d01dc4), `npm run bench:perf -- --restarts 5`
gave 554 / 499 / 817 ms on first Play and 309 / 202 / 289 ms median on repeat
in the same order as above. Editing took 713 / 555 / 619 ms through the new
frame. All 524,288 emitted bytes matched the engine painter. All 12 starts of
Lantern Hollow and Honeybell Farm used the atlas. Their repeat effect warm-up
times were 7–8 ms and 2 ms respectively. Ring Runner requested no atlas.
All three games reached 240 fps with no hitches in the samples. The editor drew
0 / 0 / 11 frames in the idle second, consistent with the earlier farm runs.
First use of Tuning in Ring Runner still varies (150 ms in this run).

A final five-restart run with 676d2eb (run `1CXlzb` in the local archive) gave
543 / 492 / 839 ms on first Play, repeat medians of 328 / 193 / 299 ms and
685 / 556 / 626 ms from editing to the first updated frame. Compare the
original run `cbdtRp` with three restarts. Both runs measured one edit per game.
Ring Runner's first Tuning change took 552 ms including dispatch, with only
1.8 ms in the measured render and no additional programs. Trace the interval
before the render. The following changes took a median of 12 ms.

### Play and Stop after the Windows fixes

December 12, Windows, i9-14900KF and RTX 4070 Ti SUPER. Three independent runs
of `npm run bench:perf -- --restarts 5` on fresh copies after the atlas and
sprite changes. The same order applies to both columns. Numbers measure click
to first frame, in milliseconds. Each repeat number is the median of five.

| Game | First Play | Repeat Play |
| --- | ---: | ---: |
| Lantern Hollow | 484 / 448 / 481 | 256 / 282 / 235 |
| Ring Runner | 440 / 458 / 442 | 166 / 168 / 157 |
| Honeybell Farm | 489 / 476 / 500 | 232 / 217 / 218 |

All nine samples reported 240 fps and zero hitches during the sampled play
window. Eight first starts beat the strict 500 ms target. None of the repeat
medians beat 150 ms. The farm previously took 779 and 802 ms on first Play.
Keep tracking runtime creation, the studio lighting map in 3D, scene preload,
shader compilation and the first draw. The three runs were aYzMAg, jMKe8J
and HhCc6o. These timings predate the particle placement correction.

After 382cc5c with all other tests stopped, cYJjAH recorded 470 / 446 / 500 ms
on first Play, 251 / 159 / 217 ms on repeat and 606 / 518 / 525 ms from a
code edit through the next draw, in the game order above. All three samples
reported 240 fps and zero hitches. The first Ring Runner Tuning move took
509 ms, then 11 ms on repeat. That initial delay still needs attention.

Ring Runner control 1F4ZPX used `--memory-control mixed --cycles 90 --no-editor-gc`.
All 186 stops and switches passed including three warm-up cycles. No WebGL
warnings appeared in the game log. Combined private memory directly after
switching had medians of 1,290 / 1,379 / 1,399 MiB across the three blocks.
After the final frame left, samples at 0, 3 and 12 seconds were 1,442 / 1,259 /
803 MiB. The game renderer left between the last two samples. The editor
dropped from 349 to 184 MiB. A separate 24-cycle run (jPoiCA) settled at
799 MiB after 12 seconds. These runs overlapped other tests. The samples
show why immediate Stop readings alone overstate what remains while idle.

**Longer run vqeEqW.** Same passive settings, 1,128 measured cycles to match
the earlier hour's workload. The measured portion took 3,173 seconds. All
2,262 disposals and experiment switches passed including warm-up. No WebGL
warnings were logged. The first portion overlapped editor and export checks.
This build preceded the effect placement fix. The previous hour used forced
collections, so its memory totals are not directly comparable.

| Private MiB | First third | Middle third | Last third | Immediately idle | After 3 s | After 12 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Play renderer | 257 | 357 | 489 | 580 | 580 | exited |
| Editor | 350 | 371 | 380 | 404 | 388 | 246 |
| GPU | 470 | 549 | 562 | 548 | 398 | 343 |
| Browser | 326 | 342 | 355 | 359 | 354 | 278 |
| All processes, including utilities | 1,458 | 1,704 | 1,863 | 1,968 | 1,796 | 944 |

Thirds are medians and each idle value is a snapshot. The 12-second total was
141 MiB above the 90-cycle run. The editor accounted for about 62 MiB of the
difference, the browser about 41 MiB and the GPU about 37 MiB. The Play renderer
exited in both. Check whether those three processes settle further or retain
more after another block of activity before concluding that growth is bounded.

### Memory during Play and switching

Windows, 2026-12-12. Run `npm run bench:perf -- --memory` on Ring Runner with
other tests stopped. The driver edits and plays both copies and returns to the
main game in every cycle. It checks edits, the number of Play frames, disposal
and World cleanup. The initial run used three warm-ups and 987 measured cycles
in 3,600.415 seconds. All 1,980 stops and switches including warm-up succeeded.
The editor had median counts of 1,567 DOM nodes, 1,381 listeners, 20 textures,
nine geometries and 46 programs in each third. The editor heap after collection
had medians of 34.51, 35.98 and 36.39 MiB. Total private memory across the app
processes had medians of 1,427.59, 1,705.69 and 1,907.22 MiB. Peak sampled
working sets including active games totaled 2,397.93 MiB. Working sets can count
shared memory more than once.

With `--memory-control idle`, then `play`, then `switch`, 40 measured cycles per
fresh editor, the largest short-run rise came from switching without Play. The
editor reopened projects while the same engine was still being compiled. Holding
one build for the engine reduced the switch-only private memory medians across
the three blocks from 937 / 1,114 / 1,248 to 940 / 966 / 978 MiB. The control
runs have different durations. These samples do not establish a leak or prove
that every source of growth has been fixed.

After 676d2eb, the next hour completed 1,187 measured cycles in 3,602.799 seconds,
plus three warm-ups. All 2,380 stops and switches passed the isolation and disposal
checks. The app completed 20% more cycles per hour. Median total private memory
still increased across thirds (1,455 / 1,688 / 1,882 MiB) and peak combined working
sets reached 2,411 MiB. In the editor process, private memory reached 381 MiB.
The post-collection JS heap ended at 37.08 MiB and backing storage stayed close
to 14.35 MiB. Chromium's reported embedder heap rose from 4.45 to 31.40 MiB.
The final GPU resource counts matched the first. Keep native memory growth open.
The cache helped switch throughput. The two hour runs do not show a clear
reduction in peak memory. On the measurement PC the raw JSON is archived in
`%LOCALAPPDATA%/Foliage/benchmarks/2026-12-12-windows-play.zip`. Compare runs
`SdJK3b` and `uodjXQ`, and switch-only controls `SAy5dz` and `WqOUjO`.

The next switch-only probe used 80 measured cycles and `--gc-every 80`.
Comparing the first and last post-warm-up samples in ieboCe, the editor
retained 18 then 334 FetchRequestData objects and the same counts of
RawResource. Missing optional files were returned without consuming their
response bodies. After 013dc1d, neither type exceeded the reporting
threshold of ten in WnqFVK. The corresponding embedder heap readings
went from 5,191,392 → 6,752,776 bytes before to 4,688,136 → 4,961,800
after. This only diagnoses one path through the editor. Keep checking
the GPU, browser and extra renderer processes separately.

**Hour after the response fix.** Run PoXAqa started with the response fix,
before the later Play and path changes. It overlapped other benchmarks and
tests. In 3,600.660 seconds it completed 1,128 measured cycles and all 2,262
disposals and switches including warm-ups. Peak sampled working sets reached
2,286.73 MiB. The editor retained one document, 1,560 nodes, 1,381 listeners,
20 textures, nine geometries and 46 programs at the median in each third.

| After Stop and editor collection, MiB | First third | Middle third | Last third |
| --- | ---: | ---: | ---: |
| Editor embedder heap | 4.38 | 4.73 | 4.42 |
| Editor JavaScript heap | 34.92 | 36.45 | 36.94 |
| Editor private | 170.58 | 204.71 | 219.15 |
| Browser private | 328.82 | 344.22 | 354.48 |
| GPU private | 485.45 | 507.82 | 517.79 |
| Other renderers, private | 313.16 | 472.97 | 345.85 |
| Combined private | 1,356.67 | 1,566.21 | 1,503.55 |

The embedder heap ended at 4.55 MiB and peaked at 5.13 MiB. Per-process
breakdowns use 4418a91 on the saved samples. There were three distinct
non-editor renderers. One persisted across 585 samples and reached 956 MiB.
The next started near 101 MiB. Renderer reuse and replacement can hide
growth in the combined median. Investigate a long-lived renderer by process
ID **and creation time**, then repeat without competing tests before drawing
conclusions about overall memory. Intermittent Chromium program-query
diagnostics also need a standalone reproduction.

For a shorter control on the final build, compare apnzbA and J0isPk with
`--memory-control mixed --cycles 90 --gc-every 10`. Both runs verified 186
disposals including warm-ups. The median editor embedder heap in successive
thirds changed from 4.50 / 5.67 / 6.49 MiB to 4.57 / 4.75 / 4.80 MiB. The
final control recorded 153 / 160 / 166 MiB of editor private memory. It
did not run simultaneously with the UI suite. Several engine changes
separate these runs. The local evidence archive is
`%LOCALAPPDATA%/Foliage/benchmarks/2026-12-12-windows-followup.zip`.

### Windows baseline · 2026-12-11

Windows x64, i9-14900KF, 64 GiB, RTX 4070 Ti SUPER. Fresh demo copies. One paired editor run with
engine lookup reuse disabled in a temporary copy of the automation build, then enabled. Click Play
as soon as the project opens. Earlier manual timings waited several seconds before clicking, so use
these figures for comparisons with `npm run bench:perf -- --stress`. Times in milliseconds.

| Demo | Build off → on | Click to first frame off → on | Repeat Play median (3, on) | Idle draws in 1 s |
|---|---:|---:|---:|---:|
| Lantern Hollow | 6088 → 2978 | 4255 → 1395 | 414 | 0 |
| Ring Runner | 4817 → 2174 | 4248 → 1876 | 218 | 0 |

Build overlaps project opening. With reuse, click to game frame creation took 647 and 1236 ms,
then game startup through first draw took 748 and 640 ms respectively. Both demos reached 240 fps
in the short active samples. Ring Runner plus 100 / 1,000 / 10,000 static boxes measured
240 / 240 / 165 fps, worst half-second p95 intervals 4.4 / 4.3 / 6.5 ms. No >50 ms intervals
in the measured windows. Warm-up and spawning excluded. A separate run with other activity
reached 142 fps at 10,000. Repeat measurements before setting budgets. Still need weaker hardware.

#### Follow-up with native shared imports and single-pass rig packing

Same PC and command. Isolated Node builds compared the resolver before and after 0637e7d with
source held fixed, two fresh builds and two rebuilds per demo per version. Median milliseconds
fell from 894 to 435 for Lantern Hollow and 884 to 425 for Ring Runner. JavaScript hashes matched
for each demo. These timings exclude Electron. A small sample of unchanged Lantern Hollow restarts
before and after 52a422e put median scene asset preload at 109 and 104 ms. Total repeat Play
was 432 and 435 ms in those runs. Treat the preload difference as tentative.

A full Windows stress run after both changes gave the following times in milliseconds. Both builds
were ready at the click. Opening and building overlap. Do not add the build column to Play or
compare click latency alone against a run where a build was still pending.

| Demo | Open project | Build | First Play | Repeat median (3) | Code edit to draw | Rebuild within edit |
|---|---:|---:|---:|---:|---:|---:|
| Lantern Hollow | 2515 | 1625 | 639 | 424 | 1563 | 664 |
| Ring Runner | 1099 | 1054 | 488 | 215 | 1245 | 583 |

In the median repeat, navigation through bundle entry took 87 / 71 ms respectively, engine
module evaluation 29 / 28 ms, physics 16 / 11 ms, runtime creation 70 / 57 ms and scene loading
164 / 27 ms. Lantern Hollow spent 98 ms within scene loading on assets and 43 ms warming effects
and starting sound preload. On automatic restart after the edit, navigation through bundle entry
took 248 / 226 ms. Save checks took 2 ms each. Preserve save checks.

Both demos, the crowd and the scrolling map reached 240 fps. The camera moved from column 96
to 351. Ring Runner with 10,000 static boxes reached 160.5 fps. The campfires reached 134.9 fps
with 5,965 particles at the final check and four pooled lights. No measured hitches or idle draws.
The first Tuning tool change took 39 / 349 ms. The driver now records three more changes to
distinguish the cost of the first update. These times include local tool dispatch and drawing.

The next full run (3a4e4cb) measured Tuning at 33, 12, 13, 9 ms for Lantern Hollow and 16, 13, 14, 8 ms
for Ring Runner. The 349 ms first update did not recur. Check for occasional slow first updates over
more launches. Repeat Play medians were 401 / 213 ms and edit to draw was 1,525 / 1,240 ms. First Play
took 623 ms with Lantern Hollow ready and 843 ms with Ring Runner still building at the click.
The latter included 174 ms before navigation and 306 ms from navigation to entry.

#### Follow-up on script loading and inspection

Same Windows machine, `npm run bench:perf`, three unchanged restarts. One run per stage.
Both builds were ready at the first click in the initial and final runs. These are observations,
not release budgets. The final edit also changes a description so the benchmark can check that
the editor received the new behavior information from the running game.

| Demo and stage | First Play (ms) | Repeat median (ms) | Edit to draw (ms) | Navigation to script entry after edit (ms) | Hidden inspectors launched after edit |
|---|---:|---:|---:|---:|---:|
| Lantern Hollow, initial | 620 | 445 | 1596 | 241 | 1 |
| Lantern Hollow, retained bytes | 593 | 391 | 1504 | 212 | 1 |
| Lantern Hollow, plus Play discovery | 616 | 403 | 1457 | 126 | 0 |
| Ring Runner, initial | 543 | 221 | 1222 | 230 | 1 |
| Ring Runner, retained bytes | 564 | 212 | 1198 | 219 | 1 |
| Ring Runner, plus Play discovery | 567 | 198 | 1109 | 119 | 0 |

Script response preparation took 23–35 ms per request in the initial run. It rounded to 0 ms
after retaining the compiled bytes. The build duration now includes hashing and creating the
immutable byte buffer. Live-number analysis still reads the text. No browser caching was enabled.
The game origin does not expose script resource timings. Main-process timing measures response
preparation. The remaining interval to entry includes transfer, compilation and scheduling.
In the final run the last two unchanged starts spent 47–52 ms in that interval. After editing,
both demos requested the script once and the new descriptions reached the editor. Before frame
navigation the edits still spent 939 / 801 ms, including 683 / 552 ms rebuilding. First Play
varied and both targets remain open. Ring Runner's first Tuning command again took 340 ms
with a 10 ms repeat median. Capture a trace of the first command before changing it.

The separate stress run over 4,194,304 terrain cells recorded 896 main-camera draws including
warm-up. The camera travelled 959 m horizontally. The scene used five levels of detail at the
end and at most 64 visible chunks. The measured windows reached 240 fps with a worst p95 of
4.4 ms and zero hitches. This measures rendering without terrain physics, horizon or cast shadows.

#### Tracing and build memory

Windows, same PC. With `npm run bench:perf -- --trace`, the background compile task took
97 / 90 ms on first Play and 87 / 95 ms after an edit (Lantern Hollow / Ring Runner).
It overlaps script transfer. Neither final unchanged restart had the same long task.
In the traced repeat, engine initialization took 29 / 23 ms, WebGL construction 8 / 6 ms
and neutral reflections 37 / 33 ms. The latter moved out of the constructor in 2bfefa4.
The new empty 2D project skips the map. Both demos still need it. Lantern Hollow's
glowing portal uses a 3D material. Keep the same lighting for mixed games.

15f1018 keeps the ~18 MB source map as bytes until a stack needs mapping. Each script is
~13 MB. In isolated Node builds with the same game and renderer sources, run the previous,
new, new and previous runners in order, two rebuilds per runner after initial compilation.
Across four warm samples per version, median build time fell from 431.5 to 361 ms for
Lantern Hollow and 424 to 352 ms for Ring Runner. JavaScript, map and live shape hashes
matched in every pair. Times exclude the queue, editor and game.

In separate Windows editor runs (`npm run bench:perf -- --restarts 5`, one before
2bfefa4 and one after 15f1018), code edit to first draw changed from 1,485 to 1,440 ms
and 1,148 to 1,118 ms. First Play changed from 616 to 608 ms and 558 to 672 ms.
Repeat medians changed from 404 to 361 ms and 200 to 204 ms. Both runs reached 240 fps
with zero hitches in steady gameplay and zero idle draws. Opening and first Play still
vary. These short runs do not establish an overall startup gain.

A disposable esbuild experiment added a second entry referencing boot, the engine API
and live values with ESM splitting. In each demo only 13–16 KB of JS output changed per
small edit, but the compiler still produced all chunks. Across six warm edits per variant,
median runner time increased from 325 to 349 ms and 316 to 341 ms respectively.
This only measured building. No chunk loading, browser reuse or project isolation was
tested. Keep the existing single file until a complete prototype wins.

A separate first Tuning trace caught a 499 ms command. The game animation callback ran
for 495 ms, with just 1.1 ms of V8 code compilation recorded. The trace did not identify
the slow rendering stage. After f9ae7c5, `npm run bench:perf -- --trace --stress --restarts 1`
reported first commands of 41 / 17 ms and rendering time of 1.2 / 1.3 ms. Neither first
updated frame changed the program count. Keep measuring before changing how Tuning draws.

#### Honeybell Farm and 2D kit startup

Windows, same PC. Run `npm run bench:perf -- --demo "Honeybell Farm"` with a new
settings folder and project copy per run. Each row is one cold start and three restarts
on an 805 × 884 drawing buffer, with the active game sampled after the title. Times in ms.

| How Play gets kit sheets | Open demo | First Play | Scene preload | Precompile interval | Repeat median | Edit to draw |
|---|---:|---:|---:|---:|---:|---:|
| Build again in Play | 6,654 | 7,944 | 5,723 | 1,812 | 317 | 1,245 |
| Clone rendered sheets | 7,494 | 2,474 | 21 | 1,965 | 393 | 1,251 |
| Transfer pixel copies (75858d2) | 6,834 | 2,551 | 23 | 2,080 | 339 | 1,241 |
| Also reuse the cold tile atlas, first trial | 6,924 | 866 | 315 | 81 | 347 | 1,425 |
| Opening scene only (26e74d3), two orders | 6,875 | 880 | 345 | 87 | 344 | 1,255 |
| Draw by scanline and overlap sheets (4adacf6), first trial | 3,581 | 906 | 346 | 92 | 362 | 1,341 |
| Same change, second trial | 3,485 | 849 | 328 | 87 | 334 | 1,243 |

In the earlier trace a 111-frame farmer sheet occupied the worker for about 5 s.
The other 25 sheets waited. Scanning only the portion of each row covered by each
shape cut the standalone rich farmer build from 6,826 to 3,249 ms. On this machine
a second worker now handles animations while the first draws scenery. Both new runs
reached 240 fps with no recorded hitches and 11 idle draws. The improvement was in
opening the editor. First and repeat Play times stayed close to the previous trial.

Play and the editor have separate storage. The editor sends ready built-in sheets from
the opening scene once per Play session (24 MiB pixel budget). The runtime checks art
version and palette after loading its own project. Imported images, misses and exports
keep their normal loaders. The editor retains the original buffers. Transferring pixel copies
reduced the time waiting for the save message on repeat from 55–66 ms with ordinary
cloning to 19–20 ms. The original restarts ranged from 302 to 352 ms. Repeat before
drawing conclusions about small differences. The original three samples reached 240 fps with
no recorded hitches, and all had 11 draws in the idle second with animated water.
The 500 ms first and 150 ms repeat goals remain open.

The precompile interval includes event-loop waits. On a cold miss in Play's own
IndexedDB, the opening scene can now ask for one existing atlas. Rich top-down pixels
and normals measure 4,096 × 2,048 × 8 bytes (64 MiB). Copies transfer only on a match.
Local generation covers misses, stale palettes or art versions and timeouts. Exports
remain independent of the editor. The last run recorded 218 ms for the request,
no transfer on restarts (334, 346 and 344 ms), 240 fps, no hitches and 10 idle draws.
Preload grew as the work moved earlier. The overall first frame arrived 1,671 ms sooner
than with sprite sheets alone. Neither repeat Play nor opening the editor improved
materially. Compare fresh copies on other machines before generalizing.

#### Long conversations and simultaneous experiments

On the same PC, a 1200 × 800 editor rendered 300 user, tool and assistant exchanges. In three
runs of 60 updates each, median time from a store change to the corresponding DOM update
was 2.4, 2.2 and 2.2 ms initially, then 1.5, 1.5 and 1.5 ms after skipping unchanged groups
of rows. First display still takes 158–193 ms in those runs. All messages stay available
for scrolling, selection and approvals. Timings exclude model latency and painting.

In the combined `npm run bench:perf -- --stress --restarts 1` run, the chat median was
1.5 ms and p95 was 1.9 ms. Two scripted experiments took 1,966 ms together from Send to
both undo checkpoints. Each editor had a different process and copy. The two editors
reported 729 and 732 MB after completion. This sample does not measure peak memory.
The first trial had exposed two concurrent replies sharing a starting editor. The benchmark
now checks process separation as well as both saved scenes and the unchanged original.

---

## 4m. As good as plain, with far more control

Owner approved 2026-12-21, all of it, built by Opus 5.6 agents. **Why:** too many results look bad
(the owner named the Honeybell Farm demo), many games share the same stock houses, barrels and wells,
and a one-prompt shooter came out as 4 scene objects with its level, enemies, guns and HUD out of
reach of the hand tools. The goal in `CLAUDE.md` changed with this: as good as plain Claude Code or
Codex, with far more control.

- [x] **M1 Find what limits quality** (2026-12-26; `docs/reviews/2026-12-21-three-way/README.md`). The same 2D, 2.5D and 3D
  prompts in three arms on the same model: plain Claude Code, Foliage today, Foliage without stock art and recipes. Nine builds.
  The owner's blind picks: farm Foliage, castle plain, shooter plain. That was the engine of 2026-12-21, before M2 to M12.
  The shooter won on dirt, puddles and texture on ground and walls; the castle was almost a tie with Foliage.
- [ ] M1 follow-up (proposed, waits for the owner's yes), 3D surfaces first: puddles that lie in the ground instead of white cutouts of the
  sky; dirt, damp and wear that show at a distance and follow how a thing is built (seams, edges, drips, low spots); variation over
  tens of meters; baked light as a choice. All as layers a person can change by hand; checked on several kinds of 3D game.
- [ ] Then the shooter again with that engine, same words and model, blind against the plain game that won; the castle after it.
  Until then nothing shows that the bar is met for 3D.
- [x] **M2 Fix the instructions** (2026-12-22, c82ed529; `docs/research/2026-12-22-new-instructions.md`). What the player sees is made for
  the game; six general steps instead of genre recipes; judge the wide picture and fix the weakest thing until it holds up. Six games
  from one message each, no stock art in any. Built before the owner's blind picks, at their word; the picks still check it.
- [ ] M2 follow-ups: agents still read as much (220,000 to 380,000 characters a game); try the HUD size advice on another shooter;
  `play_game` can't move a mouse pointer; an object can be reported as moved by the user when nobody did; "the paused camera did not
  reach the requested view"; copied motions not picked up in time; `engine_reference` could answer from the engine's types; square
  steps in tile paths; watch for autumn, pumpkins and lanterns as a new house style.
- [x] **M3 Editability check** (2026-12-21, 17b88a29; `docs/design/2026-12-21-editability.md`). After a
  play-test the agent is told what a person can't reach by hand (a one-piece level, enemies or items built
  in code, a HUD drawn in code, places kept as numbers). The person sees "Not changeable by hand yet" under
  Objects, with Split into pieces, Ask AI to fix this, or Fine as it is.
- [ ] M3 follow-ups: split pieces are called "Piece 1", "Piece 2" (suggest real names); try the findings in a
  live Claude and Codex turn; UI scenario 26 is flaky (3 of 14 runs on the base commit).
- [x] **M4 Tags in chat** (2026-12-21, 319e4512; `docs/design/2026-12-21-tags.md`). Point at something (button or F8),
  right-click › Tag for AI, drag, "@" or any "Ask AI about this" puts a chip in the sentence: objects, things the
  game made, UI parts, assets, spots and code, several at once. Both providers get ids, values and a marked picture.
  Left: things already gone before a pause can't be tagged; code, gear and pixel-art tags have no picture.
- [x] UI scenarios 21, 24, 26 and 57 (2026-12-21). 21 was a real bug: screens and dialogs loaded on first use could say "Opening"
  forever while anything in the editor updated every frame (the 2D light handles always did). They now load through
  `lib/lazy-view.tsx`, and the handles update only when they move. 26: a quick undo and redo of "Make this screen my own" could
  warn about a missing file in the running game, and the test measured a button still changing size. 24 and 57 passed in the
  full run after M8.
- [x] **M5 Music and the Sounds page** (2026-12-21, b9a531aa; `docs/design/2026-12-21-music-and-sounds.md`).
  `compose_song` writes songs as project files (notes, sections, layers) with 33 recorded instruments and 3 drum
  kits (CC0). Data › Music and sounds lists every song and sound: play, length, uses, rename, replace everywhere, put
  back, and change a song by hand. Songs and sounds are tags in the chat.
- [ ] M5: the owner listens (`%LOCALAPPDATA%\Foliage\benchmarks\2026-12-21-music`), then tune levels and instruments.
- [ ] M5 follow-ups: better guitar, choir and kick; `compose_song` renders a song twice; a second audio format for web
  exports (older Safari); a Windows export and macOS with songs are not tried yet.
- [ ] **M7 Sound that stands out** (owner, 2026-12-21, after hearing M5: "not super great"). The floor is the main menu
  theme of Space Game 2, made by plain Opus 5.5 in code; the goal is better than that, for music and for effects.
  What that theme has and Foliage's songs lack: a named genre, instruments built for the song (double-tracked guitars into
  one amp, a gated snare), an arrangement with fills and risers, and a mix measured per instrument and section.
  - [x] a. (2026-12-21, 3143556d; `docs/research/2026-12-21-music-gap.md`) Find the gap: rebuild that theme in Foliage. Merged:
    instruments and whole scores written as code in a sandbox, `loopFrom`, levels per section, a mix table, a new guide.
  - [x] b. (2026-12-21) Research: `docs/research/2026-12-21-sound-sources.md` and `docs/research/2026-12-21-music-craft.md`.
    Effects were prototyped on `t3/sound-effects-research-prototype`, not merged until the owner has listened.
  - [ ] c. One system for music and effects: `docs/design/2026-12-21-sound-system.md` has the decisions and the order. Done
    2026-12-21: fresh agents wrote songs with only the guide, which was rewritten from what they did
    (`docs/research/2026-12-21-music-fresh-agents.md`). Real
    guitar (CC0) through an amp in code, two rock kits, recordings inside code instruments, credits in every export
    (`docs/research/2026-12-21-real-instruments.md`, 16 MB more). Songs are made faster with
    bit-identical sound (first check of a 66 s song with 12 code tracks 16 to 10 s, one volume 9 to 4 s; tracks kept between
    sessions, at most 1 GB), and the Sounds page compares before and now, or up to five versions an agent offers, by ear.
    Next: effects, after the owner has listened.
  - [x] d. **Sound written freely, with control around it** (2026-12-22, 1f83a270; `docs/design/2026-12-22-sound-as-code.md`,
    `docs/research/2026-12-22-sound-as-code-fresh-agents.md`). One program makes a song or an effect however the agent likes; Foliage keeps
    name, loop, takes, sliders, parts, score, swap and compare. The licence of the Internet Archive recordings (Red Library) was
    checked again on 2026-12-26: the archive lists them as CC0 1.0 and nothing found disputes it. Not known: who first recorded each sound (the
    person who saved them says their origins are "mostly lost").
  - [x] The owner listened (2026-12-22): "the music I heard and especially from new 5 courier is so good"; other tracks "really great too",
    but at moments a weird sound or instrument plays too often, or notes feel out of tune.
  - [x] e. Songs in tune, and point at a moment (2026-12-22, 987d9787; `docs/research/2026-12-22-in-tune.md`). Our muted guitar, several recorded
    instruments and `dsp.hit` were off by up to 38 cents; new songs use corrected tuning (`"tuning": 2`), old ones stay bit for bit the same.
    `compose_song` says which part drifts and which odd sound keeps coming back. On the Sounds page a person marks a moment, hears parts alone,
    turns one down just there, changes a note, makes a line come less often, or asks the AI about it.
  - [ ] e follow-ups: the owner listens (`2026-12-22-in-tune`); no agent has met the new remarks yet; two-voice parts and very fast muted riffs
    can't be judged for pitch.
  - [ ] M7 follow-ups: compare recipe effects too; one changed volume under 3 s; memory of plain songs rose to 2.3 GB while they are
    made; a live agent has not offered versions yet.
  - [x] **Does the sound system help at all?** (owner's doubt, 2026-12-22.) Until now only old and new Foliage were compared. Same
    briefs, blind: an agent with plain code against an agent in Foliage. If plain wins, cut or change what gets in the way before
    adding more. Settled: the owner chose the free route (d), and its four quick fixes are in. Measured in
    `docs/research/2026-12-22-sound-plain-or-foliage.md`; the owner has not picked round by round.
- [x] **M8 Engine problems found while testing** (2026-12-21). The AI's pictures show the game in a player's wide view, whatever the
  panel's shape. 3D games build their shaders once, in the background: the longest freeze of one exported shooter went from 72 s to 1 to
  3 s (its loading screen from 8 to 13 s). Fire, smoke and mist show in the pixel look and on Low quality.
- [ ] M8 follow-ups: a tile that is wet only at a corner still blocks walking and starts "Tiles: water" as a whole; a cold editor stalls
  1.4 to 3 s when a project opens; other graphics cards and macOS not tried; shorten the loading screen.
- [x] **M9 Nothing holds the agent back** (2026-12-22; owner, same day: agents can make amazing assets, levels and games now; Foliage must not
  restrict them, but give better tools). Every limit an agent can meet was asked what it protects; about 45 were raised or lifted. Play tests
  have a mouse, waits, code and views from anywhere; near-miss input is read as meant; particles, weather, UI and scene changes take the
  agent's own pictures, shaders and CSS. New: `paint_pictures`, any name in `engine_reference`, `game.preload`, `game.onDraw`,
  `game.addScene`. `docs/research/2026-12-22-what-held-agents-back.md`.
- [ ] M9 follow-ups: failures per call did not go down yet in two new games (fixes came after; try again with fresh agents); lights that come
  and go in 2D stall the game; one broken behavior keeps every scene from playing; corner tile sets get no diagonals; agents still read up to
  318k characters; the owner decides whether games may use `eval`.
- [x] **M10 Deep in the weeds** (2026-12-22; owner, same day: developers must be able to make real manual changes and go deep). 56 changes
  tried in seven agent-made games: 19 were easy, 16 clumsy, 21 not possible; now 51, 3 and 2. A click takes the whole thing first and the
  part next; words and bubble colors that code draws are clicked and changed; things the game made show the settings of their original;
  values in code have names, groups and a search, helper files too; hold Compare. `docs/research/2026-12-22-deep-in-the-weeds.md`,
  `docs/design/2026-12-22-deep-edits.md`.
- [ ] M10 follow-ups, in order: people who never saw the code try the list; sizes and corners in CSS beside the colors; point at a value and see
  what it moves; all words of a game in one list; a tile map clicked in the paused game offers its brush.
- [x] **M11 Smooth, with sound, from the first second** (2026-12-23). The suspect was right: each lamp that came or went rebuilt every lit shader (2 to
  20 s). Lit shaders now have spare places for lights, nothing on screen waits for a shader, and a slow graphics driver is given
  its time. In eleven games, frames over 0.1 s went from 57 to 15 in the editor and from 61 to 13 and 9 in Chrome; eight games have none in the editor.
  Demos carry their rendered songs (8.3 MB). `npm run bench:smooth`, `docs/research/2026-12-22-smooth-play.md`.
- [x] **M12 The very first run is quick too** (2026-12-23, `docs/research/2026-12-23-first-run.md`). A fresh computer opens the two new demos in about 2 s and does not
  freeze: the long times below came from this PC's driver store, filled by our own test runs. Fewer and smaller shaders, scenes open complete, no square foam on any card,
  `bench:smooth -- --first-run`; Direct3D 11 and the protection stay. Found 2026-12-23: the graphics driver keeps shaders between runs, so M11's "empty settings" runs were not first runs.
  With every shader made unique, the two new demos in protected Chrome take 13 to 24 s to the first frame and then stand still for 9 to 32 s more (old and new engine alike;
  known shaders: 2 to 4 s and under 1 s). It is Direct3D 11 + this NVIDIA driver + the protected graphics process: unprotected 2 to 3 s, and Vulkan (`--use-angle=vulkan`, still
  protected) 1 to 2 s. But under Vulkan the sea of A Slight Chance of Me is drawn in hard squares, so it cannot just be switched on. Wanted: a benchmark that is truly a first
  run, the editor and desktop exports on the quickest safe route with a fallback, and web games that open fast and do not freeze after the loading screen.
- [ ] M12 follow-ups: measure AMD, Intel, a weak laptop and macOS; test runs with an empty home folder, so they stop filling the driver's store; rich materials take 0.7 to 1.6 s each to make; compare pictures of one scene with terrain, horizon, rain and indoor light; tile art takes 4 s of the top-down map's web start; the owner decides about clearing this PC's NVIDIA shader cache.
- [ ] M11 follow-ups: the benchmark shooter still freezes for seconds on the owner's PC, and two demos sometimes do in their first seconds: the NVIDIA driver is slow
  over new shaders inside the browser's protected graphics process. The owner decides whether Foliage may turn that protection off (much
  rarer freezes, less safety with projects from strangers). Try a PC with another graphics card, and this one with an emptied shader cache.
- [x] **M6 Better demos** (2026-12-22, 5fb999e4). Honeybell Farm, Ring Runner and Lantern Hollow are gone, at the owner's word; copies people
  already have keep opening, and tests use small projects in `src/test-projects`. New, made by agents with the M2 instructions: What the Water
  Kept (2D, painted, a submarine in a drowned town) and A Slight Chance of Me (3D, a tiny storm over a town in a dish).
- [ ] M6 follow-ups: ~~a demo's song takes 6 to 12 s to prepare the first time~~ (done 2026-12-23, M11); the storm
  game is short; nobody but agents has played either one yet.

---

## 5. Phase 3: Next (about 1–2 months)

- [x] (done 2026-11-30) **Finish-a-game kit** as inspector-editable pieces: save/load, `game.pause()`,
  Title, Pause, Game Over and Win screens, a Goal behavior, scene fades (L).
  *Done when* Lantern Hollow goes title → win → restart → continue after quitting,
  with no custom code.
- [x] (done 2026-11-30, as G1) **Real type checking** for game code (ship engine `.d.ts` + tsconfig; type-check
  in `check_game_code`) (M)
- [x] 2026-12-12, §4l P1d. **Play tests that check game state** (M). Includes keyboard
  recording, health, inventories, events, score, scene, objects, save and reopen, and playback speed.
- [ ] **One Claude reply = one undo step**, and what it changed is outlined in the
  world (M)
- [x] (done 2026-11-30, as G7) **Effects editor**: change a Claude-made particle effect without JSON (M)
- [x] (done 2026-12-10, in 4j) **Chat and history saved per project** (S–M)
- [x] (done 2026-11-30; Mac run still to do) **Windows installer**, plus one Mac test run (M)
- [x] (done 2026-11-30; CI waits for a GitHub remote) **About 8 scripted UI tests** on the existing dev-automation hooks, plus ESLint
  and CI (M)
- [ ] **One place to add things**: Make merged into Add and Find; Plan off the title
  bar (M)
- [ ] **Project-file upgrade hook** (scene format migrations) (S)
- [x] 2026-12-11, eaadf6a. **Web-only export with an HTML game ZIP** (S–M). Hosted verification remains in §4l P2c.
- [ ] Full selective "undo just Claude's part" for scenes, only if the benchmark shows
  conflicts actually happen (L)

---

## 6. Freeze, hide, not now

**Freeze** (no new work; fix bugs only):
- ~~Gaussian splats~~ Removed on 2026-12-08 (owner: no good results, doesn't fit the product).
  Old projects still open: the `splat` component is left out on load (`src/shared/removed-features.ts`)
- Deeper terrain and surfaces, sound synthesizer, weather, blend modes, PixelLab

**Hide behind Advanced:**
- Pixel Studio's scripts, checks and polish
- Advanced rig timeline controls

**Not now:**
- General timeline, rules editor, staged transactions (UI canvas moved to 4g as G4, 2026-12-08)
- Plugin registry, merging the art editors
- Mobile and touch, localization, multiplayer

---

## 7. Already done (before this plan)

- [x] Claude's edits wait for your drag; a late one is its own undo step (commit 0b7f014)
- [x] Disk reloads wait for drags; replaced unsaved edits recoverable ("Bring mine back")
- [x] Claude respects locks (engine tools, direct scene-file writes, shell commands)
- [x] Tile edits atomic and size-limited; undo copies only changed chunks
- [x] Undo order correct past 200 edits (shared history stamps)
- [x] Restore point before each reply + "Undo Claude's changes" + "Bring them back"
- [x] Files changed by shell commands get the file check
- [x] Export game for desktop, web or both through the dialog and `export_game` tool.
- [x] Splats behind Settings › Experimental (off by default)
- [x] Claude's tools merged 69 → 50 without losing capabilities

---

## 8. The proof test

**Quality comes first (owner, 2026-11-17):** "speed is good but quality is by far the most
important thing." A Foliage win means **better games**: visual polish, no bugs, good feel,
complete and true to the request. Hand-edit survival is a hard gate; speed and cost are
secondary and never traded for quality.

Same three prompts in **Foliage** and in **plain Claude Code** (with a decent typed
starter project), 3 runs each:

1. Claude builds a small game.
2. You change 5 things by hand without typing a prompt.
3. You ask Claude for one more mechanic.
4. You undo just that mechanic.
5. You export it and someone else plays it.

**Foliage wins if:**
- the build takes no longer than plain Claude;
- each hand change takes seconds;
- your 5 changes survive in at least 8 of 9 runs.

**Losing even one of your edits unexpectedly is an automatic fail.**

If Foliage loses, stop adding features and fix the AI path first.

### Results

**2026-12-12 rerun in progress.** [Nine of eighteen sessions](docs/reviews/2026-12-12-finish/README.md)
completed before Claude's weekly limit. All 30 Foliage and 15 plain hand changes
survived the new mechanic and Undo. Foliage restored five of six games cleanly.
Fixed the remaining Blender ownership conflict in 256593a and verified it in a
separate live check. Resume from the reviewed report. Keep the original failure
and separate timings from different builds. Human playtesting remains open.

**Section 8 checks (N4, 2026-11-17; round 2 Foliage rerun 2026-11-18): all PASS.**
- Build median: Foliage 1.3 min (1.4 in round 2) vs plain 6.1 min.
- Hand edits kept: 45/45 in Foliage and 40/40 in plain, with 0 lost.
- Every Foliage game plays after each step.
- Undo restores every file: 9/9 in round 2. Round 1 failed this on 3/9; that was fixed in Q4.

**Quality, blind Opus reviewers (1–10, same rubric):**

| Round | Foliage | Plain | Platformer | Village | Arena |
|---|---|---|---|---|---|
| 1 (2026-11-17, before 4c) | 5.2 | 5.7 | 5.7 vs 5.0 | 4.8 vs 6.2 | 5.0 vs 5.7 |
| 2 (2026-11-18, after 4c) | **6.8** | 4.9 | **8.0** vs 4.75 | **7.0** vs 4.7 | 5.3 vs 5.2 |

Round 2 rescored the same 8 plain games, and they came out 0.8 lower on average (5.7 → 4.9).
Single games moved anywhere from +0.5 to −2.5, so a reviewer's score varies by about ±1 per game.
Measured against plain's round 1 scores, Foliage still leads, 6.8 vs 5.7.
Plain had 8 games because plain platformer-1 was lost to a harness error.

---

## 9. Log

- 2026-11-17: Plan written from the full review. Phase 1 (bugs B1–B31) started with
  three Opus agents.
- 2026-11-17: Agent C finished B13–B25 (play-test failures, structured benchmark checks,
  guide contradictions, Finish only for new scenes, `set_environment` sound, one "Which
  way" table, hand-values sentence, honest export/Ask-first text, chips, Make card, menu
  duplicates, E key). B11 guide wording updated (only scene files are lock-checked on
  direct writes); waiting on agent B in case the guard is extended. Follow-ups: unused
  `bigger` picture in `Preview.tsx` and 2D branch of the `bigger` opener (dead code, S);
  B21/B24/B25 tests check source text (brittle, replace with UI tests in Next).
- 2026-11-17: Agent A finished B1, B2, B10, B12, B26, B27, B28. Notes: `update_entity`
  merges only on the AI path (`mergeComponentPatch`; editor callers unchanged); AI
  undo/redo refused unless the top step is Claude's (always refused on Plan/Pixel
  screens); engine calls carry op/turn ids with cancel on Stop/timeout and recheck before
  landing. Known limits: long tile-map/terrain calls recheck scene edits only when no
  other AI call runs concurrently, and their file writes aren't rechecked. "Tile tools
  off" bar and camera restore not yet seen in the running app (verify in UI pass).
- 2026-11-17: Agent B finished B3–B9, B11, B29–B31. Reply undo now restores only files
  Claude wrote (per-reply ledger + editor-write log + renderer attribution); shared
  files show as unticked conflicts; confirmations are hash-bound; Claude is told about
  undos; lock guard merges back only locked objects (fallback copy in
  `.foliage/refused/`); lock checks fail closed; save failures block send/checkpoint/
  restore; one running or finishing turn per project; install check cached per session.
  Also fixed: request schema was dropping `screen`, `play`, `recent`, `consoleErrors`
  from Claude's editor context. Known limits: attribution is partly heuristic (files
  changed by Blender/other programs during a reply count as Claude's if new, conflicts
  if existing); `.foliage/refused/` is never cleaned up; merged lock restores rewrite the
  scene in standard formatting. Full suite 1988 passed, 0 failed.
- 2026-11-17: Agent B finished B32 and B33, plus follow-ups (export stops if saving
  fails; dead `bigger` code cleaned). B32: reply id = turn id; every action (engine
  call, Write/Edit, shell, Blender, connected services) has an action id stamped on
  undo steps, editor writes and the per-reply ledger; attribution now uses stamps, not
  timing. Unexplained changes are offered as "unknown origin" conflicts, never taken.
  Lookup `agent:replyActions(replyId)` exists (no UI yet; use it for "highlight what
  Claude changed" in Next). Limits: background splat jobs that write after their call
  show as unknown origin; merged rapid edits in character/board/controls keep the first
  stamp. B33: `.foliage/refused/` pruned (newest 10 + last 7 days), chat notice when a
  copy is saved. **Phase 1 complete.** `npm run verify`: typecheck clean, 1997 passed /
  0 failed, build OK.
- 2026-11-17: Phase 2 started with three Opus agents: N1 (tell Claude your hand
  changes), N2 (viewport space + hands-on check of Phase 1 UI fixes in the running app),
  N3 (benchmark vs plain Claude Code, dry run + cost estimate only). N4 (actually running
  it) waits for the owner's OK on cost; N5/N6 wait for benchmark numbers.
- 2026-11-17: N1 done. Each message now carries `changedByUserSinceYourLastReply`
  (≤25 lines, net changes only, Claude's own changes excluded via stamps; per
  conversation). Scene changes are detailed (moves, renames, `Enemy.speed 3 → 5`,
  locks); sliders show values; tile maps, terrain, pixel art, characters, boards and
  controls are coarse (undo labels). Limits: window starts at the previous send, so it
  includes hand edits made while Claude replied; a slider change also appears as the
  scene values it drives. Not yet seen in a live turn.
- 2026-11-17: N2 done. Viewport 27.6% → 45.4% at 1600×980, 18.0% → 36.6% at 1366×768
  (bottom panel closed by default; empty AI panel 272 px; Objects 232, Inspector 288;
  old-default saved layouts migrated once). "Hide all panels" = F11 or Ctrl/Cmd+Shift+F
  (90% viewport), View menu and Find. Phase 1 UI verified in the running app: "Tile
  tools off" bar, tile body-drag doesn't move map (gizmo does), camera restored after
  capture, Claude's creations don't change selection. Also fixed: empty AI message box
  re-growing to 176 px after hide/show; composer controls wrap at 272 px. Minor: zoomed
  in, a tile map's move arrows can sit off-screen (F frames it). F11 doesn't reach the
  editor while the game has focus during Play.
- 2026-11-17: N3 done. `scripts/live-bench.mjs` now runs Foliage vs plain Claude Code
  (`claude -p` on `scripts/bench-starter/`: TypeScript + Vite, three.js/Rapier or 2D
  canvas, named tunables, git, full auto, same model). Prompts: platformer (2D, +double
  jump), village (3D, +5 gems), arena (3D, +dash). Each run: build → 5 scripted hand
  edits → follow-up → survival 0–5 → play check → undo the mechanic → recheck. Scores
  against section 8 in `.shots/live-bench/report.md`. Dry run by default; real runs need
  `--yes` + `FOLIAGE_LIVE_AGENT=1`. Pilot (`--runs 1`): 12 turns, ~77 min typical;
  full: 36 turns, ~3.8 h. Not automated: export-and-share step, human time per edit.
  The Foliage `dev:chat` path is untested until the first real run.
- 2026-11-17: N4 pilot, platformer only. Foliage: build 3.5 min (47 tool calls, 13 of
  them play tests, 4 tool errors), double jump follow-up 12 s, plays, and the hand edits
  kept 5/5 after the follow-up and the undo (the report said 3/5 because of a scorer bug:
  edits on copies of reusable objects live in `copyOf.changes`; fixed, and losses are no
  longer double-counted). Plain arm: Claude built the game, then the harness crashed
  (`src/src/` path bug, fixed) before the hand edits, so there are no plain scores yet.
  **Owner played both:** Foliage had the better art and design, but visual bugs
  (floating trees, odd corners) and felt janky; plain was simpler but solid.
  Two Opus agents are diagnosing it (visuals and build path; movement feel). Reports go
  to `docs/reviews/2026-11-17/pilot-foliage-*.md`.
- 2026-11-17: Pilot diagnosis done (two Opus agents). Visual bugs are engine bugs: side
  ground art drawn 1/4 cell below the collider top (everything hovers 0.25 m), top-down
  tree art reused in side view, slope pieces mismatched, generator placement. Feel: the
  controller itself is good (coyote, buffer, variable jump, fixed 60 Hz step all
  measured working); jank comes from the capsule catching tile corners (8 of 23 landings
  fired mid-rise), a placeholder-sized collider, no jump/fall poses, hits that don't
  read, a 73–78 ms first-coin freeze, and a choppy generated level. Claude spent ~20 of
  45 calls on a camera-start problem. Fixes added as section 4b (P1–P13), ahead of the
  rest of the pilot.
- 2026-11-17: Section 4b started with three Opus agents: A = P1, P8, P10 (side-view ground
  art vs colliders, tree art, camera start/defaults); B = P2, P3, P4, P6 (corner-proof
  grounding, ledge assist, kit collider size, hits); C = P5, P7, P13 (jump/fall poses,
  first-use freeze, pilot tool errors). P9, P11, P12 next. Then rerun the platformer pilot.
- 2026-11-17: P1, P8, P10 done (agent A). Side-view tiles and slopes now fill to the
  collider (a test checks every side tile/slope against its collider; top-down art
  byte-identical); side-view trees have their own grounded art; backdrop strips have a
  base fill. The "blank world" was a renderer bug (a repeating backdrop strip and the
  layers after it shared one pass at the strip's repeat offset), now fixed.
  `tilemap_create`/`set_up_character` place the camera at the start; look-ahead now
  reaches its setting (2.5 m, was 1.35 m) plus new `lookAheadHold` (0.5 s). Verified:
  fresh hills project, 4 other generators × 2 looks, hand-painted map, custom tile
  image, top-down map, both demos. Existing projects: side ground/trees look different
  (atlas version 7→8, rebuilt automatically); all side FollowCamera2D lead fully.
  Left: landscape play framing (needs a camera field), 16:9 start assumption, P9
  generator can still place trees inside solid ground, P11 notes in agent report.
- 2026-11-17: P5, P7, P13 done (agent C). Any 2D character without jump/fall art now
  holds its own run (or walk) frame rising/falling; every kit person has jump, fall,
  land and climb frames (sheet art version 8→9; frame size/pivots unchanged). Scene
  start warms the effects and sounds the scene uses (capped 16/32): first sparkle
  29–46 ms + 71–96 ms frame → ~2 ms; worst frame over a 22 s run 77–122 ms → 11 ms;
  scene start +30–73 ms. Layers record `lockedBy` (engine/user); engine backdrops stay
  unpickable but Claude may edit them; `describe_scene` lists 2D layers; `play_game`
  ignores harmless report fields with a note; guide says use `node -e`, not Python.
  Verified: pilot hero, slime-as-hero fallback, Lantern Hollow layered hero, Ring Runner.
  Known: an old project where the user hand-locked one of the default-named generated
  backdrops is now read as engine-locked; effects spawned only from custom code can't be
  pre-found; fall pose sword angle a bit stiff.
- 2026-11-17: P2, P3, P4, P6 done (agent B). Landing counts only when not rising and a ray
  finds ground under the feet; side-view platformer heroes stand on a rounded box fitted
  to their collider; fixed the motor zeroing air speed past a wall top and a float32
  bug that lifted characters 4 cm >16 m from origin (also affects 3D; tests pass). Ledge
  help 0.3 m and head-corner help 0.2 m; 0.2 s unbraked knockback (~1 m); hero and
  enemies pass through; defeated enemies stop colliding; stomp checks one step back.
  Measured: early "landings" 12/7 → 0/0, wall climbing gone, no perching, no ledge sink,
  no wall twitch, knockback 0.19 → ~0.97 m, pinning gone. New PlatformerCharacter
  settings: hurtPush, solidEnemies, ledgeAssist, cornerHelp, bodyShape (each restores
  the old behavior). Kit sprites get the kit collider only when none is set (existing
  heroes keep theirs). Saved games using PlatformerCharacter play with the new defaults.
  Ledge grace default being raised (to ~0.12 s) so small heroes don't lose reach.
- 2026-11-17: Ledge grace default 0.1 → 0.12 s; restores old reach for small heroes (kit/large gain 0.1 m). P1–P8, P10, P13 done.
- 2026-11-17: Platformer pilot rerun after P1–P8/P10/P13. All four section 8 checks
  PASS (1 run each, so not yet conclusive): Foliage build 1.8 min vs plain 1.9 min;
  Foliage 16 tool calls / 0 errors (was 47 / 4 before the fixes), $1.17 vs plain $0.77;
  both kept 5/5 hand edits; both play. Claude in Foliage added the double jump during
  the build, so the follow-up correctly changed nothing and named the user's recent
  edits as untouched (N1 visible). Benchmark note: the platformer follow-up must ask for
  something not built by default (e.g. a moving platform) or the undo step tests nothing.
  First run's projects kept as `*-before` in %TEMP%\foliage-live-bench.
- 2026-11-17: Owner is remote and can't play-test now; play-feel verdict on the rerun is
  deferred (come back to it). Continuing: P9 (generator), P11 (ground/water art), P12
  (collider-outline captures, placement lint, guide line, benchmark follow-ups that test
  undo) started with three Opus agents. After those: full benchmark (N4), then N5/N6.
- 2026-11-17: P11 done. Slopes use the surrounding ground's texture with a continuous
  lip (new foot piece); side water/lava fill to walls with a flat waterline; shading
  computed per cell corner (no seams/dark columns); ragged earth/stone/cave/sand
  fringes; castle windows exact with arched tops; no grass on ceilings at the map top.
  Atlas v9 (existing maps re-render; top-down byte-identical). Edits now redraw chunks
  within 10 cells. Forwarded to P9: level pools per pit, no trees in narrow notches.
- 2026-11-17: P12 done. `capture_viewport({colliders})` and `play_game({capture:
  "colliders"})` draw physics outlines over the art (2D and 3D). A placement lint runs
  on every `play_game` start: floating, sunk, off-map, unreachable pickups (via P9's
  reach.ts), trees off flat ground; opt out with tag "floats"; top-down gets only wall
  and off-map checks. Zero false positives on the generated hills level, top-down
  village (381 things), Ring Runner, Lantern Hollow, empty scenes. Guide: in 2D, close
  shots along the hero's path with colliders, fix every placement line. Bench follow-ups
  now ask for new mechanics (moving platform / villager who talks / jump pad) and a
  follow-up that changes nothing is flagged "undo not tested". Follow-up to log: a kit
  sprite given `collider: auto` gets its whole animation frame as collider (footgun);
  editor outlines approximate the platformer rounded box and mesh colliders.
- 2026-11-17: P9 done. **Section 4b complete (P1–P13).** Generator: trees need flat open
  ground across their width with sky above (no notches); places rest on flat ground,
  never slopes/ladders/water/trunks; hills get flat runs, 45° ramps, small hops (new
  `rough` 0–1 knob; at the pilot's map size jump-rises/100 m 6.3 → 2.3); one water line
  per pool; new `reach.ts` simulates the hero's jumps and moves unreachable things;
  `tilemap_create` reports the reach check; edge walls (`edges` knob); kit exit door's
  Teleport gains opt-in "Ends the level". Castle ladders/doorways and floating-island
  chains fixed. Engine fix: `respawnBelow` default -15 m froze the hero in any level
  lower than that (castle floor -22); now never above the start/map bottom. Saved
  levels and top-down/blank generation unchanged. Verified 48 offline maps (0 problems)
  plus 18 in-app setups. Open: possible lint false positive (floating-islands classic
  seed 8 "Chest 2 inside ground" though it rests correctly); collider:auto footgun.
- 2026-11-17: Follow-ups done. The "chest inside ground" lint line was real but
  mislabeled: the 2D one-click character's starter "Ground" strip (24×1.8 m solid box)
  stayed in the scene after `tilemap_create` and cut through generated levels (likely
  part of the original pilot's oddness too). New maps now remove an unchanged starter
  strip they overlap; lint "inside" lines name what the thing is inside. `collider:
  auto` on sprites now uses the kit's declared body, or the idle frames' drawn pixels
  (adventurer 3.9×3 m box → 0.5×1.5 m capsule). Sweep: 34 side setups 9 lines → 0; 9
  top-down starts and both demos 0. Explicit colliders never touched.
- 2026-11-17 18:05: Full benchmark (N4) started: 3 prompts × 3 runs × 2 arms = 36 turns, detached (log %TEMP%\foliage-bench-full.log). Pilot rerun projects kept as *-run2.
- 2026-11-17 ~20:00: **Full benchmark (N4) done.** 9 Foliage runs, 8 plain runs (plain
  platformer-1 lost to a harness EBUSY before Claude started, no usage spent). All four
  section 8 checks PASS: build median Foliage 1.3 min vs plain 6.1 min; hand edits 45/45
  kept (9/9 runs) vs 40/40 (8/9); 0 lost either side; same model (Opus 5.5). Plays after
  build/follow-up/undo: Foliage 9/9 every stage, plain 8/9 (8/8 after undo). Cost
  $12.16 vs $15.69. No follow-up "changed nothing". **These checks do not measure
  quality**; N7 quality review is next. Report copied to
  %TEMP%\foliage-live-bench\report-full.
- 2026-11-17: **N7 quality review done (blind, 3 Opus reviewers, 17 games).** Foliage
  avg 5.2 vs plain 5.7. Foliage looks better everywhere but plays worse: falls off the
  world forever in 3D, camera clipping into the hero/geometry, 2D hero freezes, gaps
  that can't be crossed after the undo. Best game per type: platformer A (Foliage, 7),
  village D (plain, 7.5), arena F (plain, 6.5). Fixes added as section 4c (Q1–Q6).
- 2026-11-18: Q4 root cause: **"Undo Claude's changes" was at fault.** Claude's
  moving-platform follow-up dug the gap; the undo then kept the tile map's chunk files
  (saved later by the editor, unstamped, so filed as the user's), and in one game a kit
  library rebuild made the user's earlier hand edits look like edits during the reply,
  so the scene became a conflict and was skipped. Fixed: a map's data folder travels
  with its map file (also fixes older replies), steps identified by history stamp,
  later saves of a document belong to whoever changed it (tile map, terrain, pixel
  exports). Verified in-app by replaying game B with a new dev-only scripted reply (no
  Claude spent): project now matches the pre-follow-up checkpoint byte for byte. The
  benchmark missed this (it only checked hand edits and "plays"); adding an "undo
  incomplete" hard failure. Q6 done: coin totals, prompt by the object, door trigger,
  enemy spacing; enemy start delay being limited to newly created enemies.
- 2026-11-18: Enemy start delay now only on newly created enemies (`NEW_BEHAVIOR_SETTINGS`;
  runtime default 0, so existing games keep chasing at once). Benchmark gains a hard
  check "Undoing the follow-up puts back every file it changed" (`scripts/bench-undo.mjs`
  compares with the pre-follow-up restore point); run offline on the saved data it flags
  all 3 Foliage platformers (2–3 files each) and passes the 6 village/arena runs.
- 2026-11-18: Q3 done. The review's 2D "freezes" were mostly the test harness: another
  review window stole focus, the engine released held keys and then ignored the
  keyboard's auto-repeat, so a held direction stayed dead (plain game E "froze" the same
  way). Engine fix: a repeat keydown re-holds a key released by focus loss. The new
  stress test (1,648 runs: all side starts/looks, seeds, 3 hero sizes, both body shapes)
  also found a real rare snag: perched on the exact corner of a one-way platform
  (3/1,648) — fixed (lift onto ledge or slide off; ledge help accepts tops ≤5 cm below
  feet). Now 0/1,648. The review harness now repeats held keys like a real keyboard;
  future blind reviews must also run one window at a time. Open (not fixed): in one
  Foliage platformer the hero could walk off the right end of the world; a pit defeat
  respawned silently with no feedback.
- 2026-11-18: Q1, Q2 done. 3D characters get `fallRespawn` (8 m, 0 = off) back to the
  checkpoint/start; enemies, companions and wanderers go home after a fall; Hazard "send
  back" works in 3D. Arena walls were Claude's choices (no collision, 1.5 m tall vs 1.7 m
  climbable; the bench's hand edit moving a wall opened corner gaps); the placement lint
  now reports where the player can leave the area and walls with no collision; guide
  says walls need collision, ≥2.5 m, overlapping corners. Third-person camera: sphere
  sweep + rays against drawn meshes, pulls in instantly and eases out, rises over the
  shoulder or fades the hero when very close, pitch −10°..60°, filters pointer-lock
  jolts, picks a clear start. Lowest falls went from −462 m to a reset at −4..−8 m.
  Existing projects: heroes respawn after falls by default; narrower pitch; camera may
  pull in more in cluttered scenes. In tight spots the view can sit low over the ground
  (seen against a house in village-1) — watch in the next review.
- 2026-11-18: Q5 done. **Section 4c complete (Q1–Q6).** New `GameRules` card (on the
  camera, next to the Hud): goal (exit / collect all or N / survive T / defeat all /
  none / Automatic), 3 lives, optional time limit, title / "Level complete!" / "Game
  over" screens (Pixel look in 2D, Clean in 3D, text/colours editable), Play again /
  Next level / Continue; world frozen while a screen is up; 0.7 s key guard; life lost →
  dim + "× 2" banner + sound; restart resets inventory and counters. Added by
  `tilemap_create` side levels, Add > Playable character (2D/3D), `set_up_character`,
  and Add > Gameplay > Game rules; one guide sentence. Map ends: Claude's later
  `tilemap_edit` had erased the generated right wall; side maps now get unseen end
  walls rebuilt on resize (`ends` field). Existing projects unchanged unless Game rules
  is added (plus two bug fixes: restarts reset inventory; side maps from a side start
  hold their ends). Leftovers: 2D camera limits not updated after shrinking a map;
  custom-controller games (Ring Runner) don't report falls.
- 2026-11-17 22:37: Round 2 started: Foliage arm only (9 runs, 18 turns), reusing round 1's 8 plain games for the next blind review (plain Claude doesn't use the engine, so its games don't change). Round 1 Foliage projects kept in %TEMP%\foliage-live-bench\foliage-round1.
- 2026-11-18: **Round 2 benchmark done** (Foliage arm, 9 runs, fixed engine). All 9 kept
  5/5 hand edits, all play, and **0 of 9 undos incomplete** (round 1 had 3 of 9 when
  checked offline). Build median 1.4 min. Blind quality review round 2 being prepared
  (new letters; one game window at a time via a lock).
- 2026-11-18: **Round 2 blind quality review done** (3 Opus reviewers, 17 games, one game
  window at a time). **Foliage 6.8 vs plain 4.9** (round 1: 5.2 vs 5.7).
  - Platformer: 8.0 vs 4.75. Foliage B 8.5, C 8 and E 7.5 have a full win/lose loop.
  - Village: 7.0 vs 4.7. Foliage A 7.5 is the best; E 7.0 is the most beautiful.
  - Arena: 5.3 vs 5.2, still a tie.
  - Best game per type is now Foliage's: platformer B 8.5, village A 7.5. Arena is the
    exception, where plain C 6.5 was best.
  - The same plain games scored 0.8 lower than in round 1 (reviewer variance about ±1 per
    game). Against plain's round 1 scores, Foliage still leads, 6.8 vs 5.7.
  - What's still wrong in Foliage games:
    - the third-person camera inside walls and bushes;
    - nothing tells the player the goal or the controls (arena "★ 0/2" defeat counter,
      and an attack nobody knew about);
    - the bench's own wall move opening a corner gap;
    - 2D polish.
  - Added as section 4d (Q7–Q12). Reviews in `docs/reviews/2026-11-18/quality-r2/`.
- 2026-11-18: Section 4d started with three Opus agents: Q7 (camera), Q8 (goal and controls
  hints, lives only when they matter, coins under the HUD), Q10 (2D polish). Q9 and Q11 come next.
- 2026-11-18: Q12 done (by the lead).
  - New `scripts/bench-review-set.mjs` builds the blind review folder from the benchmark
    reports. Each game gets a HAND-EDITS.md listing the 5 scripted "user" edits in arm-neutral
    words (`describeHandEditsForReview`), and reviewers note those separately.
  - **Found a benchmark bug that hurt plain:** the code hand-edit planner rounded small numbers
    to 2 decimals. It set plain village-1's MOUSE_SENSITIVITY from 0.0035 to 0, which is why
    round 2 reviewers found its mouse camera dead (scored 5.0; 7.5 in round 1).
  - Small values now keep 3 significant digits, in both the scene and the code planners. Tests
    added.
  - Round 2's plain average (4.9) is therefore a little low; the Foliage lead stands either way.
- 2026-11-18: Q8 done.
  - **Attacks were never broken.** Clicking beats the arena's enemies in 11 s. Nothing told
    the player they could attack.
  - **New `gameplay/help.ts`** works out what the hero can do, whether it can beat the
    enemies, whether anything can hurt it, whether it can fall out, and the controls hint
    (follows keyboard or gamepad).
  - **GameRules:**
    - Automatic picks "defeat" only when the player can actually defeat the enemies,
      otherwise "survive".
    - The goal counter has a label and icon ("⚔ Defeated 0 / 2").
    - New `useLives` setting: Automatic shows lives only when something can cost one, so
      peaceful villages play endless.
    - A how-to-play panel shows the goal and controls for 8 s at the first start, or on the
      title card when it's on. `help`, `helpFor` and `helpText` are editable.
  - **HUD** fades to 45% when the player, a pickup or an enemy is under it.
  - **Existing projects with GameRules get all of this.** A project that draws its own
    controls line shows both for 8 s.
  - **Known gap:** the 3D fall probe misses small corner gaps (handed to Q9).
- 2026-11-18: Q9 started (Opus): an editor notice when a hand edit opens a way out, Claude
  told about it, a climbable-wall lint, and a corner-gap probe fix.
- 2026-11-18: Q10 done.
  - **Lingering sparkles:** a looping effect spawned once with no duration (Pickup, Checkpoint,
    Teleport) now plays one cycle. Lingering effects after 10 s went from 17 of 26 to 0. Use
    `loop: true`, a duration, or attach the effect to keep it.
  - **↑ jumps too:** new PlatformerCharacter setting `upJumps`, on for new heroes. Ladders,
    doors and teleports still take ↑. `controls.json` is unchanged. The controls hint says
    "Space / W" (lead).
  - **Water:** side-view water and lava draw at 50% in front of characters. "Water tint" in the
    Tilemap inspector, 0 = the old look.
  - **Sheer steps per 100 m:** 2.36 → 1.70 overall, and 0 at `rough` 0.
  - **Pits a standing tap can't leave:** the reach check models taps, and pools are stepped. Pits
    went from 33 per 100 hills maps to 0 (280 maps checked). There's a new lint line for pits
    in saved maps.
  - **Existing projects:** saved maps are unchanged. Regenerating with the same seed gives a new
    layout, and side water now has a tint.
  - **Limits:** valleys wider than 8 m aren't checked; the AI guide doesn't mention
    `liquidFront` yet.
- 2026-11-18: Q11 started (Opus): 3D motor snags, readable world edges, and the unexplained
  life lost in village B.
- 2026-11-18: Q7 done. The camera audit replays the reviewers' scripts headlessly on the 6
  Foliage 3D games plus 5 hand-made scenes (62,328 frames).
  - Camera inside a collider: 4,895 frames → 0. Inside a drawn mesh: 4,537 → 1.
  - Hero hidden: 15,001 frames → 570. Longest stretch: arena A 34.9 s → 0.82 s, village E
    11.7 s → 0.17 s.
  - Open-field framing and jitter are unchanged.
  - **Causes:**
    - the camera's pivot was already inside the wall when the hero leaned on it;
    - rays started inside a tree crown with no collider;
    - "behind the hero" pointed into a cliff after a turn;
    - enemy colliders pushed the camera into the hero.
  - **Fixes:**
    - the camera is now swept from inside the hero's collider;
    - the lens shrinks to fit the room it has;
    - when close, the camera ducks or swings round beside the hero;
    - small drawn-only things (bushes, crowns, props) and other characters fade instead of
      pulling the camera in. New settings: `fadeBlockers` and `fadedOpacity`.
  - **Existing projects:** all get the new behavior. Pull-back after a pull-in waits 0.3 s.
  - **Limits:**
    - trunks in forests make the view dip in and out;
    - trees scattered on terrain still use the old crown logic;
    - not yet checked in rebuilt web exports.
  - Opt-in audit: `CAMERA_AUDIT=1` runs `third-person-camera.audit.test.ts`.
- 2026-11-18: Found by the Q7 and Q9 agents and routed to Q11: the built-in hero's
  auto-capsule sits about 0.31 m off its body axis, toward its facing. Turning swings it
  into walls. This causes the corner-gap leaks (gaps of 0.3–0.5 m) and the model clipping
  into walls. Jumping against a wall can also re-jump in mid-air: max height 2.56 m against
  a 1.25 m jump, which is how players climbed the 3 m arena walls.
- 2026-11-18: Q9 done. Way-out notice and climbable-wall lint.
  - **Shared walk** (`runtime/way-out.ts`), used by the lint and by the editor in a worker. It checks:
    - a probe the size of the player's real, centered collider;
    - beside-the-cell retries, so 0.5 m openings are found anywhere on the grid;
    - a terrain-underside fix (false edges on 512 m terrains are gone).
  - **When the notice fires:** only when the user's own edit turns a closed area open. Not for open levels, Claude's edits, undo or file changes. It is never applied automatically. Claude is told to mention it and offer to close it.
  - **Climbable-wall line:** only for boundary walls with the void beyond. Climbing onto real ground beyond is allowed.
  - **Sweep:** every solid object moved 1.5 m across 10 setups (199 edits). 6 notices, all true; 0 on villages, the open starter and 20 terrains.
  - **Finding:** the arenas' real openings were 1.0/0.5/0.5 m, not 1.5 m. With the centered capsule, only arena 1 is a true way out.
  - **Jump reach** is now jump + step (1.55 m), measured. Re-measure reach after Q11's wall re-jump fix.
  - **Limits:** 3D only, terrain cliffs aren't checked as climbable, and a wall with a low section counts as its highest point.
- 2026-11-18: The owner reported bad banding on screen in the 3D games, maybe in 2D too. Added Q13 and started an Opus agent to reproduce it, identify it and fix it engine-wide.
- 2026-11-18: Q11 done. The shared 3D character motor and collider fitting are fixed for every 3D character: heroes, first-person, enemies, companions and wanderers.
  - **Colliders and terrain:**
    - Auto capsules now stand on the character's own axis.
    - Static prop auto boxes now fit the parts near the ground, not eaves or crowns.
    - A character that falls through a terrain is put back on top with no life lost.
    - New `rim` terrain op, a visible edge for terrains. The guide now says to end worlds at something visible.
  - **Motor fixes:**
    - Step-up needs room on top and only works from the ground.
    - Grounded only on surfaces up to the max slope.
    - No riding up other characters.
    - Turning swings are collision-checked.
    - Moves follow slope/wall creases instead of jamming.
    - Heroes slip round small obstacles (`slipAround`).
  - **New settings:** `stepMinWidth`, `standOnCharacters`, `slipAround`.
  - **Sweep (852 runs):** stall frames 280 → 3, dead-stop frames 243 → 8. Arena wall climb: feet 4.27 m → 1.38 m max. Jump-spamming 60–80° slopes: 21 m → 1.7 m. Walls on hills jamming: 21/192 → 0.
  - **Jump reach after the fix:** 1.45 m (1.50 m sprinting), so Q9's 1.55 m rule stays a safe upper bound.
  - **Tested outside the benchmark:** first-person, a 12-step tower, a tight interior, generated hills, mountains and valleys, and 63°/76° cliffs.
  - `npm run verify` passes: 2,303 tests.
  - The lint's "can leave" wording now steers toward visible edges (walls, fence, rocks, rim, cliff, water), not invisible walls.
- 2026-11-18: Q13 done. The banding was the ambient-occlusion pass ("Contact shadows").
  - **Cause:** at half resolution, nearest depth reads landed exactly on texel borders. Some rows reused a neighbour's depth, read as a false slope and drew dark lines at fixed screen rows across ground, plus vertical stripes on walls. It also darkened open ground by 1–2.6%.
  - **Fix (`render/world/post.ts`):**
    - texel-exact depth reads;
    - a 4×4 rotation of the samples;
    - a blur that follows the surface's slope.
  - **Result:** open ground now matches AO-off, and contact shadows are kept. Cost is about 0 ms.
  - **Checked on 11 setups:** starter, editor Play, fog, night, noon, water, dark interior, first-person, glTF models, ring-runner, template.
  - **Ruled out:** gradient banding, shadow acne, z-fighting and the fade dithers. 2D doesn't use the pass.
  - Evidence is in `.shots/q13-*`.
  - **Leftover:** half-resolution smoke edges in `effects/material.ts` have a similar rounding issue, estimated as minor.
- 2026-11-30: Compared the owner's pixel-art-gen prototype with Pixel Studio (section 4e).
  Owner approved porting X1–X3 and starting the Phase 3 pieces that are really missing.
  Checked first: scene switching and Next level already exist. Missing are a pause menu (the
  Pause key is declared but opens nothing), saved progress/Continue, scene fades, an editor
  installer, ESLint, UI tests and CI. Four Opus agents started: A = X1, B = X2 + X3,
  C = pause menu, saves, fades (finish-a-game kit), D = installer, ESLint, UI tests, CI.
- 2026-11-30: **Finish-a-game kit done (agent C).** GameRules gains a pause menu (Esc/Start: Resume, Restart level,
  How to play, Quit to title; "Automatic" stays off when the game's own code uses pause/Escape; Auto-pause on
  focus loss in exports), saved progress (scene, checkpoint, lives, inventory, one-time pickups/chests/doors/
  crates; autosave at level start, checkpoints, wins, quit), Continue / New game (asks first, Back picked) and
  0.5 s scene fades. Code: `game.pause/resume/paused`, `pausedUpdate`, `game.save`, `remember()`,
  `loadScene(path, {fade})`. Saves: exe in %APPDATA%<Game>, web per stable `gameId` (made on first export,
  kept across re-exports), editor Play per project with Play > Clear saved progress. Broken/old saves start
  fresh with one message. Existing projects: GameRules projects get the pause menu and fades, saving only with
  a title screen. Lantern Hollow: title > win > restart > continue verified in editor, web and .exe. Limits:
  Continue returns to the checkpoint, not the exact spot; raw-DOM Escape games need Pause menu: Off; a copied
  project folder shares saves with the original.
- 2026-11-30: **X2 and X3 done (agent B).** One guard where every pixel change is committed (`shared/pixel/protect.ts`,
  `store/pixel.ts`) checks each Claude write against the reply's limit, the user's approvals and user locks, by
  comparing before/after, so no path skips it (ops, scripts, polish, animate, redraw, palette, frames, timing,
  Claude's undo, disk writes during a reply). Refusals start "Left alone:" and name the first pixel. Chat chip
  "Claude may change: frames 4-6 · area · layer" with ×; Approve on the timeline (button, right-click, check marks);
  layers record `lockedBy` and Claude can lift only its own. Motion checks A10-A14 (missing in-between, part
  jump, twitch, no follow-through, nothing held) with Show me; onion picture labels step sizes; key-pose workflow
  in the guide. False positives: 7 of 1,678 kit clips (real sword/staff jumps), 0 of 589 others. Limits: an
  animation with uniformly big steps (the owner's rejected wizard cast) isn't flagged; scene/code changes in the
  same reply aren't limited; new frames are always allowed.
- 2026-11-30: **Shipping basics done (agent D).** `npm run dist`: per-user NSIS installer (141 MB, no admin, Start
  menu, optional desktop shortcut, install folder always ends in Foliage); `scripts/dist-check.mjs` fails the build
  if a runtime file or import is missing (found a real crash: electron-builder drops `three/examples`).
  Checked by real install: welcome, new project, Pixel Studio, Lantern Hollow plays, export runs, uninstall keeps
  projects. macOS dmg config untested. Lint is Oxlint (TS 7 has no JS compiler API, so typescript-eslint can't
  run): 0 errors, 43 warnings, 2.4 s, in `verify`; fixed a hook-after-return crash in ObjectMenu. `npm run test:ui`:
  10 scenarios, ~55 s, one window at a time. Fixed: dialogs opened from menus lost keyboard focus; a stopped
  game kept running hidden for 400 ms (now freezes at once after saving). `.github/workflows/ci.yml` written and
  actionlint-checked; runs once the owner creates a GitHub repo and pushes. Docs: `docs/INSTALL.md`.
- 2026-11-30: **X1 done (agent A).** New `shared/pixel/grid-recovery.ts`: grid lines that follow drift, pixel size
  chosen by how well it explains the image for the fewest pixels (no doubles/halves; non-square ok), per-pixel
  confidence, background flood only through 2-px gaps (enclosed faces and dark outlines stay). Benchmark (80 cases,
  `PIXEL_GRID_BENCH=1`): 23.5% -> 97.7%; the lead's original harness 22.8% -> 91.1% (prototype 59.6%); 0 false grids
  on 21 photos/renders/paintings/UI shots. The owner's wizard comes back 35x43 with face, eyes, orb and staff.
  Users: "This looks like pixel art drawn big" dialog with before/after, pixel-size nudge with live preview,
  background toggle, ringed doubtful pixels, "Just shrink it"; big non-pixel images no longer fail over 1024 px;
  work runs in a worker (longest frame 33 ms). Claude: `pixelSize` (0 = plain picture) and `removeBackground` on
  pixel_create/pixel_reference; replies list doubtful pixels; scoring compares with the recovered sprite. Limits:
  glow halos partly kept (86% on the glow case); file decode still on the main thread (~75-200 ms).
- 2026-11-30: All four agents' work checked together: typecheck clean, lint 0 errors, 2,377 unit tests pass,
  build OK, `npm run test:ui` 10/10. Lead trimmed pixel_create's tool text back under its 3,000-char budget.
- 2026-11-30: Godot 4.7 comparison (`docs/reviews/2026-11-30/godot-gap-update.md`); owner
  approved section 4f (G1–G15, touch controls left out). Started with Opus 5.5 agents in two waves.
- 2026-11-30: Section 4f G1–G15 done (13 Opus 5.5 agents, plus one for follow-ups and one for a bug).
  Follow-ups also done: type errors shown in the Console; `play_game` text trimmed; Recast left out of
  exports that can't use it; sequences live in Play; tile torches/lava give 2D light; 3D characters
  carried sideways by moving platforms; Joint inspector crash fixed. Navigation made deterministic in
  tests, which exposed a real bug: the splat collision builder kept mid-air capture floaters (one
  blocked a doorway for navmesh and characters); fixed at the source. `npm run typecheck`, lint,
  full suite (2889 passed, 0 failed), build and `dist:dir` (compiler + type packages + Recast ship) pass.
  Not yet done: a Mac run of the packaged type checker; LOD versions are made on the main thread at
  load (~110 ms per 330k-triangle mesh); indoor light doesn't enter through doors/windows by itself.
- 2026-12-08: 4g chunk 3, changing the paused game: overlay with the editor's handles over the game's
  camera (3D and 2D), click/Shift/Alt selection with the copy rule, Look around, drops from Assets, object
  menu, edit bar, Saved pill, first-pause card, in-the-moment hints, Learn entry; document-diff bridge (live
  in the paused game, once per frame while dragging), undo back to the game pose, code changes held while
  paused (Restart pill), game-scene tracking; inspector: Moved during play + Start here, Next play, Made
  while playing, UI part cards; Ask AI about this with exact identities; agent `play_game` pause/pick/view,
  `update_entity fromGame`, `pausedGame` context. G3/G4 editing of game UI by hand is chunk 4.
- 2026-12-08: 4g chunk 4, the game's UI by hand: in the paused game a click picks a HUD part, a menu
  card, a UI document's part or code-made UI (whole piece first, then the part inside); drag to move
  (magenta snapping guides, Ctrl free), corner to size from its anchor, side to widen, double-click to
  retype; built-in parts write Screen style (now started live when first added), card buttons offer
  "Make this screen my own" (one undo step, selection kept), code UI writes `uiPlace`; UI-document
  store with undo in the world's Ctrl+Z (history registry), three-way undo and hand-kept merges of
  Claude's writes, `set-ui-doc` live; "Screen part" inspector section; Preview screens edits documents;
  `select_entities ui`. Two new UI scenarios (title card to my own, HUD counter kept after Stop).
- 2026-12-08: 4g review fixes (objects): things that move by themselves carry on from a hand move
  (behaviors hear `edited`; ones without it that read their start are restarted in place; demos and
  built-ins rebase), "Start here" finishes (hand-placed characters stand exactly where put; tolerant,
  settled "Moved during play" that ignores bobbing pickups), tidy saved values (only the axes moved),
  Duplicate while paused beside the original's place in the game, backdrops clicked through (sky,
  ground, background layers; `backdrop` component, Alt+click), pixel-art drops (sheets at the scene's
  pixels per unit, nearest, existing `.sprite.json` first, replace keeps the pixel scale) and solid
  dropped art (Tool options "Dropped art is solid"), whole-step pixel-art scale, edit bar and notes
  moved into the viewport toolbar (nothing over the game's picture; Saved note 8 s, held on hover;
  "Press F6" when the game pauses itself), clearer hover outline, 2D drags under the pointer with
  guides, 2D nudges, narrow inspector numbers no longer cut. Design doc: "Review fixes (objects)".
- 2026-12-08: 4g review fixes (game UI): retyping no longer blanks the editor (effect cleanup bug; overlays
  get error boundaries); cards no longer stick at 96 %; redo keeps edits made after "make it my own"; the
  owned document draws exactly like the built-in card (box check in every look); a click picks a button and
  sizing it converts the screen on the way in one undo step (the owner's flow: 4 steps); code UI's handle
  anchor; Preview screens on a stage beside its panel, from Screen cards and Assets (thumbnails); smooth
  icons for clean/storybook, Tiny5 pixel font; nudges, bigger handles, clearer labels and Ask AI drafts.
- 2026-12-08: 4g rough edges, round 2: guesses shown with one click to change them (dropped art "Ledge is
  solid · Make it scenery", remembered per file in `.foliage/art.json`; clicks through backdrops "Sky is
  background, so clicks pass through · Make it clickable"; stronger signals first: layers, the player's
  layer, terrain and tile maps, then size); behaviors that pull a hand-moved object back after Continue are
  restarted where it was put, noted, and told to Claude ("ignored a hand move; add edited()"), and
  `check_game_code` warns about starts kept without `edited`; drag to reorder parts inside a menu or HUD
  panel (paused game and Preview screens); the type-check test runs in its own lane after the rest.
- 2026-12-08: Gaussian splats removed completely (code, Settings › Experimental, World Labs/Brush/COLMAP, AI tools and guide, `fzstd`); old projects' splat components are dropped on load with one console line.
- 2026-12-09: 4h Effects that are yours done (owner approved building all of it on 2026-12-08): Step 0 (hand record in effect files, effect picker for behavior settings, click particles while paused), the effect workbench with full hand controls, custom particle pictures and pixel-art fixes, project effect style, Claude's eyes (`view_effect` motion/check/variants/copyTo/source, `play_game` frames), impact (shake/flash/hit-stop), takes and pins, 2D ground, beams, object trails, tags/search/thumbnail cache, My effects + `.effect` packages, library 26 -> 79 with a quality gate and gallery. Review fixes: built-in copies keep their sound (51 built-ins have sounds), older projects keep their old behavior defaults via a one-time upgrade, hit-stop no longer touches `time.scale`, hand-edit guard covers retries after broken writes and shell commands, a file-watcher race that could undo quick edits fixed, kit NumberField no longer shows stale text.
- 2026-12-09: 4i 2D comes alive (owner approved building all of it): bending effects (heat haze,
  shockwave, swirl, wobble) and sprites that break into their pixels or dissolve; colour cycling on pixel
  ramps, sprites and tile maps; scene transitions (fade, dissolve, iris, wipe, pixelate, shutter); rig
  chains, legs that step and bending painted parts with four examples; wind and touch for sprites and
  plant tiles; 2D water that reflects, waves and wobbles (tile maps and a Water area); shadows from 2D
  light (walls, solid tiles and marked sprites block light; shadows that lean away from lights); layer
  haze and blur with Add depth; a steady follow camera and optional Pixel-art motion. C1 (smooth pixel
  camera) was measured first and not needed: scrolling was already in whole screen pixels. Review fixes:
  tile map changes reach the running and paused game, a `settings` op in `tilemap_edit`, nested
  settings merge in `update_entity`, sway/occluder removal kept on copies, new reference topics
  (`light2d-shadows`, `wind`), tool budget 74,000 with a 4i allotment, readable bend thumbnails and
  stronger built-ins, shadow darkness and a hint when nothing blocks light, perceptual haze.
- 2026-12-09: 4i gaps closed: `reflect: false` in side-view water (the picture is drawn once more without
  such sprites, only while one is over water in view), dungeon torches and `tileLightReach`. Older bugs
  found by looking: light masks were not sorted, so a pillar in front of a torch glowed where the torch
  was; three.js could copy the picture into the wrong texture (`runtime/render/copy-picture.ts`); 2D kit
  torches added after a mood were pi times too bright; wall torch tiles were hidden behind walls (new
  top-down maps have an "On walls" layer) while still giving light; "Glowing lava" turned beige; the UI
  test driver dropped tool results, so failed tools went unnoticed.
- 2026-12-10: 4j, conversations: several at once, aware of each other and kept apart; tabs, a list, kept per
  project; reasoning level; steer and queue; the working look. Checked live with two real conversations writing
  the same file (the second was held, re-read it and kept the first's line), a steer read mid-reply, a queued
  message, a restart and a lost session; UI test "AI conversations".
- 2026-12-10: 4j, motion: docks, full-size screens, every kit layer, sections, floating bars and the AI panel open
  and close from one set of tokens and pieces (UI README, Motion); docks apply their final layout at once and only
  the picture moves. The Make screen's first opening no longer freezes (6.9 s to 0.1 s). Known: the 2D demo stalls
  for up to 1.8 s at a time in its first 25 s after opening, also when idle.
- 2026-12-10: 4j, working on the same thing: hand-over, hand edits told live, groups checked together. Live runs with
  three conversations on one totem (Haiku and Sonnet): one totem with everyone's changes, the hand move kept, the check
  play-tested it, and asked the user when two wanted different colors.
- 2026-12-10: 4j, Duplicate: in the world another of the same (Ctrl+D) or as unique (Ctrl+Shift+D, its own copies of
  everything it is made of), in Assets always an independent copy; the rules for what belongs to each kind of asset are
  in `src/shared/duplicate/rules.ts`; Claude starts variants this way (`edit.duplicateUnique`, `assets.duplicate`).
  Not yet: duplicating folders, renaming any file in Assets, Ctrl+Z for a Duplicate made in Assets (its message has Undo).
- 2026-12-10: 4j, opening projects: the 2D kit's pictures for Claude are drawn in a worker (they froze every new 2D
  project for about 20 s, up to 1.9 s at a time). Folder events no longer reload every sprite and model, and the watcher
  never reports what is inside ignored folders (the engine's own `.foliage` set off dozens on opening): the owner's
  "newtest" went from a redraw five times a second and 106 ms frames while idle to none, worst frame 7 ms. No installer
  until the owner asks for one.
- 2026-12-10: 4k, experiments: a conversation works in a copy of the game in the app's user data (made copy-on-write
  where the disk can, from a restore point pinned as the merge's base); one agent host runs every conversation and
  sends the engine calls of a folder not in view to a hidden second Foliage that has it open (`src/main/experiments`).
  Switch beside the menus (My game | Night version), flask on tabs, Try separately (one to three versions), Move to
  an experiment, Claude's "Try separately?", Bring into my game (objects, art with before and after, code and settings;
  what the user changed too is marked and keeps theirs until they choose; Claude finishes; one undo), keep or throw
  away, kept after a restart. Measured: a hidden editor adds about 710 to 780 MB (it quits after two minutes idle, at
  most three); switching takes 0.4 to 1.3 s on a quiet machine (up to 3.5 s while other apps load it), the first time
  into a copy 2 to 4.5 s (the main process prepares that folder's game code, as when opening any project). A real Haiku turn in a copy of Lantern Hollow changed only the
  copy. Not yet: hand edits made in a copy while its reply ran (with a switch in the middle) are not told apart for
  that reply's undo; macOS hidden editors are not tried; colors in "new color" are words, not swatches.
- 2026-12-10: 4k, game data: tables (`data/*.data.json`: fields the user names and types, one row per line) and
  inventories (`data/*.inventory.json`: spaces, slots and what fits each, stats that can change a behavior setting,
  what a game starts with) on a Data screen (Mod+8; a list with a form per row or a sheet; starting points for items,
  weapons, armor, enemies, skills, characters, levels, dialogue, vehicles, upgrades, cards, buildings and bag,
  equipment, hotbar, garage, parts). `game.data` and `game.inventories` in code (rows typed for the type check),
  saved with progress; changes reach a running or paused game; Pickup and Chest give items; UI documents read them
  and use, equip, take off, drop and buy ("Make an inventory screen"). Proved with a pixel RPG's gear in Lantern
  Hollow and a racing game's cars and upgrades in a 3D project (UI tests). For Equipment on characters: a slot's
  `shows`, the inventory's equip/unequip events and its rows' pictures are the way in (design doc). Not yet: a
  slider in Tuning for one value of a table, a focused item's name and description in the inventory screen, sell.
- 2026-12-10: 4k, equipment on characters (gear): gear is drawn as its own layer riding on a part of a layered
  character (`shared/gear`: extra parts the composer moves, mirrors, smears and outlines with the part, drawn just in
  front of or behind a part whatever order it is animated to). An inventory slot's `shows` turns it on and says roughly
  where (a list in Data); each character's `gear` (in its .rig.json) says exactly where (part or parts, grip point,
  in front or behind, hides, per facing, per-item fits), else a guess from `shows`. Items' looks are their rows'
  `worn` (a picture, or a sheet with a drawing per facing and part; clothes drawn the size of a part lie over it with no
  numbers) and `wornColors` (palette swap); 3D items' `wornModel` ride on bones (the model's sidecar `gear`, else the
  humanoid mapping). In the game what owners have in slots that show is worn at once (equip, unequip, saves, paused
  changes); `rig.wear` for NPCs. The character screen's Gear view tries things on in every facing at once (nudge by
  arrows or drag, per facing, one undo step); Data rows have Try on. Claude: `view_character` `gear`, facts list slots,
  `engine_reference("gear")`. Proved on Lantern Hollow's hero (side), the top-down Ranger (8 facings) and the built-in 3D
  hero (UI tests, `scripts/make-gear-demo.mjs`). Not yet: gear set by hand on a scene object without an inventory or
  code, a drawing per animation frame for an item, anchor points for frame-by-frame sprite characters (they are told
  to become layered).
- 2026-12-10: 4k, equipment on characters merged (gear as layers riding on parts, slots that show, Gear mode with
  try-on, 3D items on bones; proved on Lantern Hollow's hero, the top-down Ranger and the 3D hero). UI tests: a
  double-click waits for its target to stand still; the motion scenario now fails only when the viewport stays
  stretched two frames running. Known: in that scenario's exact sequence (sizes set, then the Inspector closed at
  0.15× speed) the canvas can trail the viewport for one frame; never seen in 4,000 sampled frames of normal use.
- 2026-12-10: 4k "Beyond newtest" (first pass): 15 one-prompt builds through the app (`scripts/quality-bench.mjs`,
  before 6 at ff16963, after 7, one rerun; about $91 API-equivalent on the subscription). The guide had capped
  2D art at the kit ("more far art only when asked"); 2.5D had no engine path (Claude wrote screen filters). Now:
  3D pixel look and AngleCamera, an art-direction topic, richer built-in backdrops, flying enemies, own-tileset
  fixes (duplicates, solid, colliders after loading), and smaller fixes from the newtest session (40 motion
  clips per call, weather "clear", longer questions, `indoor` accepted by the editor, export_glb with a Rig).
  Side view lifted most, 2.5D gained a real path, top-down least (kit art remains its ceiling).
- 2026-12-10: the composer's Blender chip looked like a button to turn Blender on (it was only a sign that Foliage had
  found it). It now opens a small panel: what Claude uses Blender for, a switch to turn it off for Claude, "Ask me
  before it runs", All connections. Researching a Blender that ships with Foliage (lighter, agent-oriented options
  first; plain Blender if none is fully capable).
- 2026-12-10: Blender research done: the new agent-oriented engines (Sculta, BoneDry) are tiny and fast but drop
  textures, UVs, skeletons and animation and can't run Claude's scripts, so not yet as capable. Real Blender run
  headless matched today's results exactly; recommended: download it on first use (plan in 4k). Recheck the light
  engines in about 6 months.
- 2026-12-10: 4k, gear on characters baked from 3D (branch t3/baked-character-gear): an item's `wornModel` is baked by the
  character's own bake run (same frame plan, foot pinning, canvas, light thresholds and style; its own small palette,
  the character's line color at small sizes) with the character's meshes hidden; every finished pixel gets a depth and
  item pixels behind the character are removed, so a far-arm shield hides behind the body and a cape only shows around
  it; a 16-bit depth image orders items against each other. Layers sit beside the sheet (`hero.gear.json`,
  `hero.gear/`), re-bake only when their item, fit or character changed (the sidecar's `gear` no longer changes the
  character's fingerprint), and the frame grows once (`room`) for items reaching outside. Skinned items bind to the
  character's bones by name (also for 3D characters); bones are found by loader-sanitized names ("Hand.R"). In the
  game the sheet with worn layers is its own asset composed off-frame (`#gear=`), recolors shift ramps; `sprite.wear`
  works on layered and baked characters. Pixel-art screen: Gear section (slots, try on in the preview and strip,
  Move/Turn/Size on the skeleton saved in the sidecar with undo, See all). Claude: `baked_pixel_art` `gear`, the gear
  topic's baked part. Proved on a bare ranger (side; top-down in 8 facings: helmet, sword, far-arm shield, a cape
  skinned to its cape bones) and on a copy of the owner's newtest hero (helmet and shield in all 12 animations, fitted
  in three tries). A real Claude turn (UI test 42, live only) made a wizard hat in Blender, fitted, baked and checked it in
  every animation by itself (97 s, $1.36 API-equivalent on the subscription). UI tests 40 to 42. Not yet: `hides` for baked characters (needs a body variant per hidden set), a
  cape with its own chain only settles per pose in the bake (skinned to animated cape bones it flows), an item in two
  slots or a recolor-only variant bakes its own layer (the gold sword repeats the iron one's pixels).
- 2026-12-10: 3D tools built in. An installed Blender (4.2+) is still used first and nothing is downloaded; otherwise
  the first model Claude makes (or the first FBX/OBJ to convert) asks once in the conversation, "Get them" / "Not
  now", and downloads Blender 5.2.5 LTS (pinned with its SHA-256; Intel Macs 4.5.17) from several mirrors with
  resume, a slim progress row and Cancel; the waiting call goes on by itself. Settings › 3D tools replaces the
  Blender card (Download now, Remove, Use: automatic / Foliage's own / yours / Choose…, the license); the composer
  chip lost Blender. Measured here: about 60 s for the 387 MB download, unpack and trim; the crate made with it.
  macOS (dmg route) is written and tested with fakes only, not on a Mac. Also fixed: a project opened without
  FBX/OBJ files never converted one added later (the converter's first empty round stuck it).
- 2026-12-10: 4k "Beyond newtest" (second pass): 12 one-prompt builds (3 before at ca104f3, 9 after at 7c8ab65,
  three new prompts; about $95 API-equivalent). The 2.5D grain was the engine's (shading steps rounded the
  finished picture; textures without mipmaps): light now steps inside the materials, textures average,
  a painted texture breaks low-poly facets into clusters. Side view's murky cave and "×2" box fixed
  (darkness note, lives readout pop); false "no ground below" on own tiles fixed; Claude's play tests no
  longer leave the person's Play mid-level. Top-down: Claude still keeps the kit's ground and buildings.
- 2026-12-11: 4k "Beyond newtest" (third pass, cut short by the owner's weekly usage): game palette (built-in
  tiles and 2D kit props in the game's colors, one call; Claude used it in 3 of 3 top-down builds), painted
  ground art, 2.5D round foliage and Crisp, painted texture without camouflage, own tilesets' interior variants
  drawn (engine bug) and seamless tile patterns, landscape bench. 11 builds, about $89 + two stopped turns.
  Top-down now cohesive in color and texture but still the kit's layout and buildings; 2.5D verified on the
  jungle; side-view grid gone with new tilesets. Review: `docs/reviews/2026-12-10-beyond-newtest-3/`.
- 2026-12-11: session stopped here (owner's weekly usage). Open for the next session, besides 4k "Next":
  white sparkle specks on cobblestones in the top-down knight's final-engine picture (round 3 review); 3D tools
  untested on a Mac (dmg route, Gatekeeper) and behind proxies (Node fetch ignores them); baked gear's `hides`
  (hair under a helmet) and composing worn sheets off the main thread; skins (UV-mapped sprites) still an idea
  for later; GitHub checks fail on the account's billing, not the code. Everything merged into master and pushed.
- 2026-12-11: Owner approved all of §4l. First implementation in b5e3f92, e4a0e94, a2a415f and
  39c8291. Per-file failure tracking protects HUDs, menus, tables, inventories and pending deletes.
  Retry checks for conflicting disk content, and a disconnected experiment editor blocks a new
  agent reply. Existing-file checks and replacements are separate operations. A concurrent write
  in that gap is still possible. Use a guarded main-process write for follow-up work.
  Watched snapshots select before limiting. A 10,000-prop reproduction found the last prop
  and sent 185 bytes instead of a 20,461-byte default snapshot. The new performance command
  replaces the missing local speed script. Independent Node build comparisons on the two demos
  produced matching JavaScript hashes with lookup reuse on and off.
  Windows checks: typecheck, lint, production build, 4,571 tests passed (33 skipped), then 28
  focused passes including the added experiment-disconnect case. UI scenarios 3, 13, 27, 36 and
  37 passed. Simulated write failures. No live Claude calls, full UI suite or Mac run this pass.
- 2026-12-11 — §4l P0d and P1a continued in 0637e7d, 52a422e, f83108f and 3a4e4cb. Play and
  export resolve shared modules natively. Rig clips share one sheet assembly. Sprite maps load in
  parallel. Benchmark v2 measures startup phases, code edits, live Tuning, scrolling, animated
  characters and particles with lighting. See the Windows baseline in §4l for timings and variance.
  Windows checks passed with typecheck, lint, production build (11 ineffective dynamic imports),
  4,575 unit tests (33 skipped), UI scenarios 3, 13, 15 and 40 and both full stress runs. The final
  script-only change added repeated Tuning samples and passed lint and the second stress run.
  No live Claude calls, full UI suite, packaged installer, weaker GPU or macOS run. The first and
  repeat Play targets remain open. Use the §4l handoff to continue.
- 2026-12-11 — §4l P0d and P1a continued in 59880e7, 9f97b50 and d35b264. Serve immutable
  game bytes, time script preparation, fly over 3D terrain and read the starting game's
  behavior registry. An early Stop or fatal error resumes inspection. Paused edits still wait
  for an explicit restart. Ignore retired frames and keep discovery waiters on the newest build.
  Windows verification passed with typecheck, lint, production build (11 ineffective dynamic
  imports), 4,583 tests passed and 33 skipped, including seven controller cases. UI scenarios
  3, 13, 15, 19 and 28 passed. Full stress run before the final opening-inspector adjustment,
  then both demos in the ordinary benchmark after it. No live AI calls, full UI suite, installer
  or Mac run. See the §4l measurements and handoff for the next work.
- 2026-12-11 — Owner added subscription-based Codex support and easy switching with Claude to
  P1b. Share the workflow and measurements across providers. Preserve existing Claude sessions.
- 2026-12-11 — §4l P1b and P0d continued in c11b01f, 8ce83ba, c37ad06 and 7a215e3.
  Verified AI accounts twice on Windows with Claude Code 2.1.346 and Codex 0.177.1.
  No live prompts. Claude remains the only chat provider. Added long chat and simultaneous
  experiments to the stress run, reduced work per streamed update and fixed a race when
  starting hidden editors. Both demos passed with one restart and all stress workloads.
  Rechecked chat and concurrent experiments after making editor reassignment a single
  operation. Typecheck, lint and build passed with 11 existing dynamic import warnings.
  Vitest passed 4,591 tests with 33 skipped. UI scenarios 9, 12, 33, 35, 46 and 47 passed.
  The full UI suite, installer, macOS, hour-long run and live provider switching remain untested.
- 2026-12-11 — §4l P1b.2 continued in e45bc1f and cd1f673. The shared host owns turn and
  approval routing. A scripted Codex reply read a live 3D scene, added a crate, streamed text
  and saved. Undo restored the original file byte for byte. Codex 0.177.1 accepted 48 engine
  tool definitions in an ephemeral thread with model requests blocked. Settings verified both
  local sign-ins. No model prompt was sent. Codex chat is still limited to automation.
  Windows checks passed with typecheck, lint, production build (11 existing dynamic import
  warnings), the standalone agent import check, 4,605 Vitest passes and 34 skipped. A separate
  run including the opt-in client test passed 20 checks. UI scenarios 9, 10, 12, 33, 35, 46,
  47 and 48 passed. The full UI suite, installer, macOS, live turns and switching remain open.
- 2026-12-11 — §4l P1b.1–2 continued in c8a06c5 after pushing through 1f26e73.
  On Windows the installed Codex 0.177.1 accepted 48 editor tool definitions from Settings
  and the opt-in test without a model turn. Rechecking accounts cleared the result.
  An empty MCP table can merge with configured servers. Check each runtime registration
  for disabled status and empty tools as well as verifying configuration. Claude remains the
  only live provider. See the handoff for the next Codex checks.
  Typecheck, lint, agent import and build passed with 11 existing dynamic import warnings.
  Vitest passed 4,627 tests with 34 skipped. All 42 focused checks passed with the local
  client enabled. UI scenarios 9, 35, 46 and 48 passed. The full UI suite, installer,
  macOS and live model turns were not tested.
- 2026-12-11 — §4l P1b.1–2 continued in f4e9e50. The installed Windows Codex client
  (0.177.1) ran four synthetic steps against a local provider. The editor functions
  matched all 48 definitions. Codex returned the scene inspection, rejected a native command
  and file patch, and left the test hook and external integration unused. A separate
  run with inherited instructions stopped before the first model request. Settings
  reported the warning without sending a prompt. Codex editor approvals now use local
  program consent. No live subscription turn was sent.
  Typecheck, lint, agent import and production build passed with 11 existing dynamic
  import warnings. Fixed a 1 ms clock race in the Play frame test in d9ec0b6.
  The full rerun passed 4,636 tests with 35 skipped. All 59 focused checks passed with
  both Codex options enabled. Windows UI scenarios 9, 10, 35, 46, 47, 48 and 49 passed.
  The full UI suite, installer, macOS, live sign-in flow and provider switching remain open.
- 2026-12-11 — §4l P1a and P1b continued in 9ee583e and dd479c3. Pixel Studio now
  loads on first open. The Codex account, editor host and chat picker are connected.
  Windows scenario 50 started without Claude and exercised scripted Codex → Claude →
  Codex, with and without shared history. In a disposable profile, the actual CLI
  returned the expected login host and acknowledged cancellation. A loopback provider
  verified resume with the installed client. No subscription prompt was sent.
  Windows checks passed with typecheck, lint, standalone agent import, the production
  build (10 ineffective dynamic import warnings), 4,652 Vitest passes and 35 skips.
  The focused suite with both Codex options passed 90 tests. UI scenarios 8, 9, 10,
  35, 46–50 passed. Full UI, installer, macOS, completed browser authentication and live
  subscription switching still need verification.
- 2026-12-11 — §4l P1a and P1c continued. d4df73f traced Chromium compilation and
  renderer startup. 2bfefa4 deferred the neutral reflection map. 15f1018 reduced
  isolated warm build medians by 16–17% with matching script, source map and live
  hashes. The split-output trial increased build time, so it stayed out. f9ae7c5
  records the first Tuning frame in detail. The Windows trace and stress run covered
  both demos, sprite crowd, tilemap, terrain, fires, 10,000 boxes, chat and two
  simultaneous scripted experiments. The 499 ms first Tuning delay did not recur.
  0083989 fixed plot selection and stray props. Scenario 52 made five homes of
  three styles, then undid and restored the group. Reviewed the cottage in the editor.
  After the final changes Windows typecheck, lint and production build passed (10
  ineffective dynamic import warnings). Vitest passed 4,656 tests with 35 skipped.
  UI scenarios 3, 7, 13, 15, 18, 19, 28, 51 and 52 passed. Full UI, long-duration
  stress, macOS, lower-end hardware and actual WebGL context loss remain unchecked.
  No live model calls. See the §4l handoff for the next art and performance work.
- 2026-12-11 — §4l P1c and P1a. 5bae6df added the farmhouse and two pumpkin stages.
  Scenario 52 populated five homes of four styles with undo and redo. Reviewed the
  cottage windows and the barrel beside the brick house. b84d40a added Honeybell
  Farm and its editable map, palette, HUD, behavior and board. Scenario 53 walked
  from well to market with real keys, continued from one picked plant and replayed
  from zero. A fourth plant in a disposable copy changed the order to four. Checked
  pause and the game code report. ede8e1a checks each game's actual behavior files
  and distinguishes a running title screen from advancing simulation. The four
  opt-in export checks passed on Windows. Verified a separate editor export with
  85 objects, both map chunks and the optional pack. Matched the 12 web files to
  the Windows game and verified a manually assembled web ZIP. No web hosting or
  clean-machine test. 04a5523 added the farm benchmark and refreshed the AI contact
  sheets. 75858d2 reused the editor's built-in sprite pixels on Play. See the
  [results and limits](#honeybell-farm-and-2d-kit-startup). Windows typecheck,
  lint and production build passed with 10 ineffective dynamic import warnings.
  Final default Vitest run passed 4,668 with 36 skipped. UI scenarios 1, 3, 7,
  13, 18, 19, 52 and 53 passed. No live model calls or macOS checks.
- 2026-12-11 — §4l P1a, P1c and P2c. Pushed the previous work through 6159c9a.
  26e74d3 reused the editor's ready tile atlas on cold Play. The final Honeybell Farm
  run reached the first frame in 880 ms, repeat median 344 ms. 845354c connected
  doorsteps and kept props off paths. A sweep of 174 generated villages found routes
  to the square from 2,252 of 2,252 doors. Reviewed the brick house in scenario 52.
  f6b0c50 added the second order and an editable pie sprite. Scenario 53 completed
  both sales, continued each harvest and replayed. eaadf6a added direct web export
  and an isolated local preview. Scenario 54 checked a nested path, loading screen
  removal, keyboard input, audio context, save and reload, file restrictions and
  the agent tool. Launched the separate Market Day Windows build at its title screen
  with 85 objects. Verified both ZIPs and matched all 14 game files against the web
  folder. No publishing, external browser testing, live model calls or macOS checks.
  Windows typecheck, lint and production build passed with 10 existing ineffective
  dynamic import warnings. The default suite passed 4,684 tests with 36 skipped.
  UI scenarios 3, 7, 13, 19, 52, 53 and 54 passed.
- 2026-12-11 — §4l P1a, P1c and P1d. 4adacf6 reduced fresh Honeybell Farm opening
  from 6,875 ms to 3,581 and 3,485 ms on Windows. First Play measured 906 and 849 ms.
  Matched hashes for pixels, normals and animation data on three farmer variants,
  the farmhouse and an apple tree. b373544 connected the wheat gate and verified
  delivery after stopping with a baked pie. 393896d and 7bf07bf added Play checks
  and a Ring Runner example. Disabled the well, doubled the ring reward and removed
  the ring in disposable copies. The checks caught all three faults and passed after
  repair. Verified cancellation, unchanged saves and the same reports via the agent tool.
  a6b184a preserved hand-written drafts across repeated repair requests and shortened
  the per-turn instructions after the size test caught an overrun. No limit was raised.
  Windows typecheck, lint and production build passed with six dynamic import warnings.
  Default suite passed 4,727 tests with 36 skipped. A focused run passed 26 tests,
  including the two new draft tests added during the full run.
  UI scenarios 3, 7, 19, 50 and 53–56 passed. Used scripted tools and local web preview.
  No subscription turns, macOS checks or publishing.
- 2026-12-12 — §4l P1d complete. bedafae guarded existing check files against
  competing writes and Windows rename retries. c14ccf1 and c3a162c added private
  save and reopen checks, Data item counts, keyboard recording and playback speeds.
  7e27615 added the Honeybell Farm example and scenarios 57 and 58. Verified that
  the harvested plant remained picked after Continue at 1× and 2×. Skipping Continue
  failed on the plant state. Preserved the player and agent saves and both conflicting
  file edits. Recorded a held movement key across a sprint, replayed the pickup at 2×,
  checked a pear in the bag and cancelled a second recording. Reviewed editor screenshots.
  Playback is timed keyboard input. Wall-clock timers, audio and scene loads can diverge,
  especially at higher speeds. Full replay and rewind remain in P3a.
  Windows typecheck, lint and production build passed with six dynamic import warnings.
  The default suite passed 4,756 tests with 36 skipped. UI scenarios 3, 19, 50 and 53–58
  passed. No live subscription turns, external uploads or macOS checks.
- 2026-12-12 — §4l P2a. a8bff5f attributed copied built-in behaviors to the
  reply and guarded existing files. 3f93eb3 compared saved versions and later
  edits within the reply ledger scope. 9e43a03 and b4261d4 added review in chat,
  World navigation and scripted coverage. Reviewed the 2D screenshots. Followed
  a courier to its sheet and PNG, located a removed sign, and verified two later
  stall renames without changing the saved scene or assets. Selected a new 3D
  box from Claude's review and undid the reply back to the original scene bytes.
  The review is read-only. Whole-file Undo can overwrite later edits. Related
  changes cover direct JSON paths among previewed files only. Windows typecheck,
  lint and production build passed with six dynamic import warnings. Default suite
  passed 4,771 tests with 36 skipped. UI scenarios 9, 33–35, 48, 50 and 59 passed.
  No live subscription turns or macOS checks.
- 2026-12-12 · Finish and share a game. See §4l for individual commits and
  benchmarks. Completed the three reference loops, art direction, frame
  comparisons, gameplay capture and selective history recovery. Added
  reply usage, incremental scene reads and an editable replay question.
  Rechecking individual changes found two defects fixed in 23e4442. A
  previous save could hide an Undo from the file watcher, and character
  defaults could turn a round trip into a false conflict. Scenarios 59,
  61 and 69 check on-disk results, later edits and reversible recovery.
  Scenarios 53, 63 and 66 play the reference games. Two hour-long runs
  verified 4,360 disposals and switches with warm-ups. Diagnostics and
  remaining memory growth are recorded above.
  Windows typecheck, quiet lint and production build passed. Five ineffective
  dynamic imports remain. Default suite passed 4,888 tests with 38 skipped.
  The installed Codex client's isolated local test passed. Across successive
  editor runs, 67 distinct scenarios passed. Scenarios 43 and 45 require a
  specific owner project or live access and were excluded. Rechecked 14
  scenarios after the engine cache change. All six opt-in export checks
  passed again. No paid model turns, hosted publication, external playtest
  or macOS verification. Resume from §4l.
- 2026-12-12 · Windows follow-up from 3d50d25. Play reports the files it read
  for reply review (9fd05a6). Keyboard recordings support private takeover
  at a verified tick (cfdd5eb). Cancelling an automatic restart no longer
  reports a failure against the next game (b2238ef). See §4l for the
  standalone Play timings and hour-long memory run. Fixed unread optional
  responses. Overall process growth, first Play on Honeybell Farm and
  repeat Play on all three measured demos remain open.
  Two real Claude turns with a restart, hand edit and Undo passed. The
  installed Codex client passed locally with a simulated service. The
  dedicated profile needs ChatGPT sign-in before live switching can run.
  Four fresh Claude games and a separate AI visual review informed camera,
  HUD and terrain changes (7781d10). Recheck on fresh generations.
  Typecheck, quiet lint and production build passed with three ineffective
  dynamic imports. Default tests passed 4,942 with 41 skipped. Across runs
  68 distinct editor scenarios passed. Scenario 21 timed out once before
  passing three isolated retries. Its cause is unknown. Excluded the extra
  paid gear prompt in scenario 45. All six Windows export checks and all
  18 browser cases passed. Browser tests used local servers.
  Local evidence under `%LOCALAPPDATA%/Foliage/benchmarks/` includes
  `2026-12-12-windows-followup.zip`, `2026-12-12-live-art/` and
  `2026-12-12-playtest/` with the tested ZIPs, hashes and
  [playtest guide](docs/PLAYTEST.md). Next steps in §4l include public
  hosting checks, a separate player and lower-end hardware. macOS deferred.
- 2026-12-12 — §4l Windows playtest build. The [game review](docs/reviews/2026-12-12-finish/README.md)
  records the nine completed comparisons, hand-edit checks, Blender Undo fix
  (256593a), independent AI review and particle placement correction (382cc5c).
  ba9978d and 0336331 let the benchmark resume and limit automatic preview
  server launches. The dry run finds nine pending trials. Claude reported
  its weekly limit resetting on December 13 at 5 pm Eastern. Foliage's
  dedicated Codex profile still reported signed out on the last check.
  Do not change the terminal profile. Keep macOS deferred.
  Typecheck, quiet lint and production build passed. The full unit run
  passed 4,971 with 42 skipped. Rechecked all 36 benchmark tests after
  narrowing command permissions. All 68 offline editor scenarios passed in
  one run, including scenario 21. Omitted the live gear prompt in 45.
  The final exports passed six Windows checks and 18 direct and embedded
  browser cases. Kitepost also passed the existing-site check in Chrome
  on a separately served local path. Public hosting, another player and
  lower-end hardware remain open. Local evidence is under
  `%LOCALAPPDATA%/Foliage/benchmarks/2026-12-12-finish/` in `measurements`,
  `trial-results` and `playtest-final` (five Windows and five web ZIPs,
  SHA-256 hashes and the [playtest guide](docs/PLAYTEST.md)).
- 2026-12-16 — §4l P1b.2 sub-agents. Codex's own sub-agents get none of the editor tools in
  0.177.1, so Foliage runs them on the reply's client. Claude Code's run in the background by
  default and Foliage ended the reply at the first result, stopping them. Both are fixed and
  covered by opt-in tests with the installed clients. See the
  [host notes](src/main/agent/README.md#sub-agents).
- 2026-12-16 — §4l P1b.2 Codex writes game code. Its native file tools stay off because they skip
  locks, approvals and Undo. Foliage's own replace them, and both providers' writes now go
  through one guard (`file-writes.ts`). See the [host notes](src/main/agent/README.md#files-for-codex).
- 2026-12-16 — §4l P1b.2 web, commands, packages and services for Codex, packages for Claude, and
  Undo in output folders. An independent review found eight faults, all fixed with tests: a hand
  edit lost in a folder that outgrew the limit, packages downloaded without asking through
  `package.json`, experiments that could not be brought in, hand-placed packages cleared away,
  `.vscode` in old restore points, leftover Windows processes, silent gaps in Undo and wrong
  exit codes. See the [host notes](src/main/agent/README.md#what-undo-covers).
- 2026-12-16 — §4l P1d updates and the first public release, 0.4.0 (Windows). electron-updater starts its
  installer before the app may ask about unsaved work, so `main/updates` saves and shuts down
  first. The real check (install 0.0.1, update to 0.0.2, also with a damaged download, a
  missing or refused installer, another open window and an edit being typed) passed. GitHub
  Actions had not run for weeks because of the account's billing, not the code.
- 2026-12-16 — §4l P1d released 0.4.0 and updated an installed copy to it from GitHub
  (`scripts/check-release.mjs`). 72 of 73 UI scenarios passed in the full run. Scenario 26 once found a
  "screen is not in the project" warning after Undo and then passed four times: a rare race
  between the file going and the rules changing, still open.
- 2026-12-16 — Foliage is open source under the MIT License (`LICENSE`, packed with the app from the
  next release). The repository's history was rewritten once to remove a personal account name, so
  commit IDs before this date changed; the IDs in this plan and the reviews were updated to match.
- 2026-12-16 — One screen shake for every camera (`src/shared/effects/shake.ts`, `ScreenShake` from 'engine'):
  FollowCamera2D, AngleCamera and the view's own shake each had a copy. Fixed: a light hit during a fading
  big shake brought the big one back at nearly full strength. Separate hits now build up (at most 1.5x the
  strongest), shakes of one moment count once, the movement is uneven instead of a steady wobble, and single
  hits average within 15% of their old strength. Guides: custom attacks hit each target once per swing and
  respect safety after a hit; squash and stretch belongs in the drawn frames, and dust is an option. From a look at
  gamedev-cheatsheet.com; squash and stretch in code was dropped (it distorts pixel art).
- 2026-12-17 — Released 0.5.0 (Windows): the new screen shake and guide notes above, and the MIT License packed with the app.
- 2026-12-17 — CI: only Windows checks, build and installer decide a run. The macOS jobs run only when started by hand and only
  report (no Mac version yet; GitHub's Macs were often unavailable). The UI tests got 2 hours and finished on GitHub for the
  first time: 46 of 73 passed. The rest fail there because the runners have no graphics card (slow Play, time limits), no
  Claude Code (no chat box) and different 3D-tools state, so they only report until made to run there; locally they decide.
  Scenarios 26 and 60, the two that looked like real bugs there, pass locally.
- 2026-12-19 — Released 0.5.1 (Windows): an out-of-date Claude Code or Codex is now named in plain words ("run `claude update`")
  instead of the SDK's "does not honor onFailure on hook matchers" error, which a user with an older Claude Code hit on every message.
- 2026-12-19 — Released 0.5.2 (Windows): "Sign in with Claude" in the chat panel and Settings › AI accounts runs Claude Code's
  own browser sign-in (as Mythra Code does) instead of asking people to type `claude` in a terminal, with Open again, Cancel
  and a box for the code the page may show. Codex's "Sign in with ChatGPT" is now in the chat panel too. Checked by unit
  tests, the AI accounts UI scenario and screenshots; the real `claude auth login` starts and its page reopens from Foliage.
- 2026-12-19 — Released 0.5.4 (Windows): Esc no longer stops a reply (it stopped one by accident for a young tester, and
  Claude then apologised as if it had quit). Stop asks "Stop this reply?" first, naming the sub-agents that stop with it;
  "Don't ask again" in the question and Settings › AI accounts › Chat turn that off (on by default). UI scenario 47.
- 2026-12-21: The owner set a new bar (as good as plain Claude Code or Codex, with far more control) and approved
  section 4m: a three-way quality test, new instructions, an editability check, tags in chat, music and a Sounds page.
- 2026-12-21: 4m M4 tags in chat merged after review. 3,458 unit tests near it and 76 of 78 UI scenarios passed; the other
  two (21, 24) also fail without it. No live Claude or Codex turn has used tags yet.
- 2026-12-21: 4m M3 editability check merged after review. With tags also in: typecheck and lint clean, 1,720 nearby unit
  tests and 10 of 10 related UI scenarios pass. The full suites run once M1 and M5 are merged.
- 2026-12-21: 4m M5 music and the Sounds page merged. Full unit suite: 5,209 passed, 3 failed: a forbidden field name from M3
  (fixed) and two type-check timeouts that also happen without M5 on the busy PC. The owner listened and wants far better: M7.
- 2026-12-21: 4m M7 a, the music gap, researched and prototyped. The theme rebuilt in Foliage is within about 0.2 dB of the
  original for nearly every instrument and section; judged by measurement only, nobody has listened yet. Merged into
  `t3/creative-control` with one design for music and effects.
- 2026-12-22: 4m M10, deep in the weeds, on `t3/deep-editing-of-agent-made-games`. The list, before and after, is in the research doc; "newcomer
  would find it" is an agent's guess, nobody new to it has tried yet. Found on the way: speech was gone in A Slight Chance of Me after
  starting over (fixed), and a second change in code right after another could miss the running game (fixed).
- 2026-12-23: 4m M11, smooth play, on `t3/smooth-play-no-freezes-demo-music`. Lights, waiting for shaders, sprite pictures, the first physics step and
  motion libraries no longer stop a game; Play check steps count the time the game ran. A first comparison was void because the app compiles
  the engine from the working tree (both sides were the new one); all numbers in the doc are from the repeat against the old engine.
- 2026-12-23: 4m M12, the very first run, on `t3/first-run-shader-speed`. Not the sandbox or Direct3D as such: an NVIDIA driver walks through its shader store for every new shader,
  and the one of our test programs was full. Fewer shaders, the wait moved behind the loading screen, noise without seams (the square foam under Vulkan), Vulkan not used.
- 2026-12-26: Prepared 0.6.0 (Windows): everything in 4m so far (music and sound, hand control, tags, freer agents, smoother games, two new
  demos). The owner chose to release before the work on 3D surfaces.
- 2026-12-26 — Released 0.6.0 (Windows). GitHub's unit tests and install test passed on the released commit; both new demos played, and songs were made
  from nothing, in the packaged app. Two checks had been too quick for a slow machine (fixed). Not tried: an update from 0.5.4 (`check-release.mjs` needs a PC
  without Foliage installed).

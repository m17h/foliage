# Finish and share a game

The owner approved this work on December 11, 2026. [Build plan §4l](../../BUILD-PLAN.md#4l-finish-and-share-a-game)
owns the order, status and next action. This brief records scope and how to judge each result across sessions.
Read [the product principles](../../CLAUDE.md) before changing a workflow.

## The experience to protect

Describe a game, play it, point at something, tune it by hand, ask Claude for a change, and keep only the
parts you like. Repeat until someone else can play a complete release. A newcomer should manage that
without code. Keep the source readable, the files portable and the advanced controls available.
Apply the same persistence and undo rules to edits from the person and the agent.

## P0 · Protect work and measure the real editor

**P0a · Saves.** Simulate a full disk during a HUD edit, a data edit and a deletion. The write must
remain visible as unsaved even after another file saves. Never let a failed flush silently advance
Play, export, project switch, close or an agent checkpoint. Retry the latest edit safely. If the file
changed elsewhere, preserve both versions and report the conflict. Test undo, a queued second edit,
session changes and delayed writes. Share the checks between callers.

**P0b · Watched objects.** A prop at the end of a 201- or 10,000-object world must be observable
by name or ID in the starting report and after input. Keep default reports bounded, preserve player
priority and distinguish incomplete information from absence. Test repeated names, renamed objects,
missing targets, timeouts and malformed input. Measure returned bytes as well as correctness.

**P0c · Repeatable benchmark.** From the repo root run `npm run bench:perf -- --stress` with other
builds and tests stopped. Compare on the same machine, screen and power settings. Use several runs
and keep raw JSON outside generated output before cleaning. The driver starts new demo copies and
measures the first Play as soon as the editor opens. The initial build may already be partly done.
Its full duration overlaps opening and Play. Never add it to click latency. Repeated Play uses Stop
and Play with no edits. Check both demos, active gameplay, idle draws, pan and zoom, CPU and GPU,
frame intervals, hitches, heap and the 3D grid. A zero GPU sample is different from unavailable data.

**P0d · Broader coverage.** Add deterministic fixtures for a scrolling tile map, hundreds of animated
characters, heavy particles and lights, large terrain, a long synthetic chat and simultaneous experiment
hosts. Add an opt-in hour-long edit/play/switch loop with per-process memory, GPU resources and disposal
counts. Record warm-up separately, test repeated Play and Stop, watch for sustained growth after garbage
collection and ensure the runner closes every child. Record machine-specific baselines on Windows,
macOS and integrated graphics. Use stable correctness checks in CI and set performance thresholds only
after measuring variance. Keep stress runs separate from unit tests.

## P1 · Shorten the creative loop

**P1a · Startup and Play.** Goal on the reference machine is under 500 ms to the first frame and
under 150 ms on repeat Play for the demos. These are targets. Compare first Play immediately after
open, Play with the build ready, a live tuning edit and a behavior code change. Record the click,
save checks, build queue, game frame creation, runtime initialization, asset preload, shader warm-up and
first draw. Avoid moving the same delay to opening a project or the first interaction.

- Investigate a reusable precompiled runtime and engine modules across projects. Key caches by engine,
  dependencies and options. Invalidate on changes. Preserve one copy of each shared dependency,
  project import boundaries, stack mapping, live values and the paused editing host.
- Measure reusable WebAssembly compilation, selective asset preloading and more live updates without
  restarts. Never carry mutable globals, saved progress or unsaved data from one run or project to another.
- Split optional screens in `src/renderer/src/shell/screens.tsx` and their eager dialog and RPC imports.
  Start with one screen. Check startup bytes and time, then first use, shortcuts, tool calls, focus and
  undo. Consider idle prefetch when it helps. The initial production audit found 76 script and preload
  references totaling 14,974,487 bytes, including a 7.77 MB entry and 11 ineffective dynamic imports.
- Keep Electron, React, TypeScript, three.js, Rapier and esbuild. Extract small responsibilities from
  ViewportEngine, the game, world, physics and tuning modules as work touches them. Use behavior tests
  before moving code. Keep manual and agent paths on the same underlying operations.

### Codex and Claude

**P1b · Provider choice.** A creator can sign in with their existing subscription, choose Claude
or Codex next to the model and keep editing the same game. Support either provider on its own.
Use the installed Codex client and its [app-server protocol](https://developers.openai.com/codex/app-server/)
for account state and turns. Follow [ChatGPT subscription sign-in](https://developers.openai.com/codex/auth/).
Keep sign-in in the official client flow. Distinguish a missing or incompatible client, signed out,
API-key mode, subscription sign-in, unavailable workspace and exhausted usage. Never copy tokens
into the app, project or logs. Never switch billing paths automatically.

- Keep the active reply with its original provider until it finishes or the creator stops it.
  Make the new choice obvious before sending. A switch alone sends nothing. Show a compact
  handoff of relevant context before the next send. Keep one visible history and label each reply.
  Resume only the selected provider's own session and reconcile intervening work. Fall back to
  a fresh session if needed. Never pass opaque session state or hidden reasoning between providers.
- Route each turn to its own project or experiment folder with the same engine actions, tool
  validation, approval choices, attachments, progress, interruption, save checks and recovery.
  Honor project boundaries even for native file tools. A stopped turn cannot keep editing.
  Match model and effort choices to what the selected installation offers. Keep model preferences
  separate. Show usage from the provider when available. Leave unknown costs unpriced.
- Check a Claude-only upgrade and a fresh Codex-only install. With both connected, change a game
  using Claude, edit it by hand, switch to Codex, play-test, undo the Codex change, reopen and
  continue with Claude. Repeat in reverse. Check cancellation during an approval, expired login,
  limits, a missing CLI, offline operation and parallel experiments. Use recorded synthetic replies
  for automated checks and distinguish those from real subscription smoke tests.

### AI efficiency

**P1b · AI efficiency.** Start with a real multi-step change from a reference game. Measure time,
tool count, input and output tokens, retries and cost per finished task. Show the creator those totals
with optional details and make estimates clear. Compare batches of related edits with per-operation
results and one undo, targeted reads, changes since a known revision, reusable creation recipes and
automatic checks. Fall back to a full refresh when a revision expires. Preserve locks, concurrent edits
and cancellation. Keep the compact reference. Repeat [§8](../../BUILD-PLAN.md#8-the-proof-test) on
the current engine with independent quality review. Never count lost edits as a speed win.

**P1c · World composition.** Resume [the unfinished art review](../reviews/2026-12-10-beyond-newtest-3/README.md).
Run the remaining desert, mine, castle and hedgehog prompts when agent usage allows. Check mine
camouflage, texture grain, cobblestone sparkles, shore foam, ground edges and side-view framing.
Test distinctive architecture, rooflines, signs, paths, clustered props, visual hierarchy and negative
space. An opening view should orient the player toward their first action. Look for visible water or
a clear route to it in a fishing game, and reachable planting space in a farming game. Judge subsequent
views too. Preserve visual variety across prompts and include imported art.

**P1d · No-code tests.** Let someone write or record a test, edit steps and assertions by hand, run it
again and ask Claude to fix failures. Start with typed checks on health, inventory, events, score,
scene and saved progress. Include time bounds, optional time scale and a clear expected/actual report.
Example: collect three apples, sell them, save, reopen, and check the money and empty inventory.
Use an isolated save. Verify the test fails on a deliberately broken mechanic and passes after repair.

## P2 · Make choices visible and releases easy

- **P2a · Visual review.** Reuse experiment comparisons, checkpoints and three-way merge logic for
  regular replies. Highlight added, removed and modified objects in the world. Include before/after
  pictures, parameter deltas, dependent changes and conflicts. Accept or reject individual changes,
  preserve later hand edits and undo the accepted set together. Check a mixed code, scene and asset reply.
- **P2b · Style guide.** Extend the game palette with editable proportions, lighting, outlines, texture
  density, architecture, environmental references, UI and animation direction. Give Claude the relevant
  choices during creation. Preview overrides, retain existing looks on migration and check a new asset
  against the guide after reopening. Test distinct games with the same mechanics.
- **P2c · Web release.** Offer a standalone web build alongside desktop and combined exports. Validate
  asset references, size, browser compatibility and loading screen. Provide a local preview and a ZIP
  with index.html at its root. Test in a clean browser with a nested host path, input, audio, saves and
  reload. No desktop binaries or unnecessary packaging step. Publishing stays a separate creator action.
- **P2d · Performance help.** Use measured frame stages to identify a likely cause in plain language.
  Offer details, an AI fix or a reversible preview. Compare the same scene and camera before and after
  with pictures, timings and quality settings. Label uncertain results and keep the original on cancel.

## P3 · Return to a moment

- **P3a · Gameplay replay.** Begin with an opt-in rolling 15-second input, event and state recording.
  Select a moment, inspect collisions, attach relevant code and pictures to a question, then replay
  after a fix. Record seeds, timing and scene/build identity. Flag divergent playback. Add rewind and
  scrubbing only once playback is trustworthy. Preserve the player's actual saves and bound memory.
- **P3b · Visual history.** Extend restore points with thumbnails, timestamps and change summaries.
  Browse earlier versions, recover an object or asset with dependencies, restore a project or branch
  into an experiment. Preview conflicts. Verify after reopening, test an interrupted restore, expose
  retention and storage use, and keep a way back from a restore.

## Shipping proof

Use a top-down farming or adventure game, a platformer and a small 3D exploration game as real
production work. Each needs an original look, a complete playable loop, progression, menus, sound,
save/continue, a finish, restart and a distributable build. Have another person open the build on a
clean machine. Record where they get stuck, where Claude repeats work, where an edit takes too many
steps, and every workaround. Fix shared causes and retest across genres. A passing demo benchmark
alone does not establish a finished game.

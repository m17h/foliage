# Foliage: hands-on review of hand control and the UI

Reviewer: opus-1 (the only reviewer who ran the app). Date: 2026-11-17.

**How this was tested.** I built the app with dev hooks into a temp folder (`foliage-review-2/build-opus1`, outside the repo) and drove it with `FOLIAGE_ENGINE_CALLS` (`dev:click`, `dev:drag`, `dev:key`, `dev:eval`, `dev:shot`) at 1600x980 and 1366x768. I created projects only under `foliage-review-2/projects`. I never used `dev:agent`, so **I could not watch the AI work**. Everything about the AI side comes from reading the UI and code. Screenshots are in `foliage-review-2/shots/` (file names are given below).

Three things about the test setup, so they don't get mistaken for product bugs:
- On my first launch, Ring Runner showed "Code problem" and a "Fix with AI" card. That came from my out-of-repo build: the engine runtime path wasn't found until I set `FOLIAGE_ENGINE_ROOT`. **It is not a product bug.**
- With Windows occlusion detection on, captures froze or ran one step behind. I relaunched with `--disable-features=CalculateNativeWinOcclusion`.
- One capture of a playing 3D game came out black (`rr-playing.png`). The 3D quick start's play capture rendered fine, so this is probably a capture artifact. I did not verify it further.

---

## Verdict

The hand-control layer is **much better than I expected, and it is the strongest argument that Foliage is more than "Claude in a folder"**. Most of what the brief asks for exists and works when you try it:
- 3D and 2D gizmos, snapping, marquee and multi-select, and multi-object inspector editing with mixed values.
- Scrubbable number fields, and parameter sliders on every behavior (including the AI's own behaviors).
- A real tile painter, a beautiful terrain sculpt/paint/scatter rail, and a keyframe character editor.
- Undo for everything in one history.

Quick Start gets a non-programmer to a playable hero in about 10 seconds (`q3-after.png`).

The problems are **not missing hand tools**:
1. **The editor has too many concepts and specialist tools.** Six (eight counting the Character and Pixel Studio editors) separate content pipelines and editors, eight screens, around 70 how-to entries, three enemy behaviors, a parallel "Sliders" system, and Plan boards.
2. **The default layout starves the thing users came to see.** The viewport gets about 28% of a 1600x980 window and about 18% of a laptop screen, while an empty AI panel takes 400 px.
3. **Some hand-editing traps break trust.** The worst: in 2D, dragging anywhere over a tile map moves the entire level and leaves its coins and enemies behind.
4. **AI-made effects stay locked in JSON.** There is no editor for them.

Cut and hide aggressively, give the viewport its space back, and fix the 2D drag trap. With those done, this is a credible "Claude does the heavy lifting, you keep your hands on it" tool.

---

## What works well (brief)

- **Onboarding.** The Welcome screen has three one-click starts. "Start a 3D game" creates a project, adds the built-in hero, a ground and a follow camera, and starts the game with a key-hint toast (`learn/QuickStart.tsx:67-75`; screenshots `welcome.png`, `q3-after.png`, `q3-stopped.png`). This is the best part of the product.
- **Transform tools.** Select, Move, Rotate and Scale, with Global/Local arrows, a snap toggle and a popover for step sizes (`shell/ViewportToolbar.tsx:71-118`, `233-307`).
  - 2D adds grid and object snapping with guides, and arrow-key nudges.
  - In 3D, Alt+drag copies, Shift slides along surfaces, End drops to the ground, and walls click together (README).
  - Marquee select with Shift/Ctrl to add (`viewport/engine/ViewportEngine.ts:8-20`), and Shift-range select in the Objects panel (`panels/hierarchy/index.tsx:180-197`).
- **Inspector.**
  - Multi-select shows "—" for mixed values and edits all selected objects at once (`rr3-multi.png`; `panels/inspector/index.tsx:46-71`).
  - Number fields scrub on the label with Shift for fine and Ctrl for coarse steps, and each scrub is one undo step (`components/ui/NumberField.tsx:8-30`).
  - Plain-language labels throughout ("Moved by behaviors", "Match the shape", "Never tip over").
- **AI code becomes hand-tunable.** The Ring Runner demo's AI-style `PlayerController` shows up as a card with Run speed, Sprint boost and Jump height sliders (`rr-player.png`). This is exactly the vision: Claude writes the code, and you tune it with sliders.
- **Terrain.** Add › Terrain gives five presets. The created terrain opens straight into Sculpt, with Size and Strength sliders and a Sculpt/Paint/Scatter rail. Strokes undo ("Undo Raise ground"). See `t3b-created.png`. It looks excellent.
- **Tile maps.** Four starting maps (side view) plus Top-down, with Size, Look and Variation options (`t2-tiledialog.png`). The rail offers paint, rectangle, fill, pick, stamp, copy, terrain swatches and an eraser (`t2b-created.png`).
- **Object menu.** Rename, copy, paste, duplicate, delete, group, align, place, replace, lock, disable and "Save as reusable" (`rr3-rowmenu.png`).
- **Controls screen.** A clear action table with a controller diagram and live testing (`lh-controls.png`). This is a good non-programmer surface.
- **Find (Ctrl+K)** lists commands, screens and Add items, and says where each one lives (`lh-find.png`).
- **Character editor.** A full parts, rest pose, animate and timeline editor with auto-key. AI-made layered characters stay hand-editable (`ch-character.png`).

---

## Problems, ranked by severity

### 1. Critical: in 2D, dragging over a tile map moves the whole level

**Evidence.**
- In `t2d`, I selected the tile map. The tile rail was visible on the left, but no tile tool was active. A drag that started in the **sky area** of the map moved the entire level from x=-128 to x=93. The undo label read "Undo Move Hills". The coins and slimes **stayed where they were** because they are not children of the map (`t2d-framed.png` → `t2d-painted.png`).
- Cause:
  - Flat view's rule "LMB drag on an object: move it" (`viewport/engine/ViewportEngine.ts:19`, `1596-1609`).
  - Tile maps are pickable like any sprite, and their bounds cover the whole level.
  - The tile rail shows whenever a map is selected, even with no tool on (`tilemap/TileOverlay.tsx:127-131`). It looks like you are in paint mode when you aren't.
  - Escape "puts the tools away" (`shell/shortcut-table.ts:26`) and silently returns you to this trap.

**Why it matters.** This is the main 2D hand-editing surface. A beginner will drag on their level and move it, and it can look like objects "fell off". The same rule also blocks marquee-selecting coins over the map, because every drag starting on the map moves it unless you hold Alt.

**Fix.**
- Make tile maps (and terrain) not draggable by body drag. Move them only with the gizmo arrows or the inspector, or lock them by default when created.
- In flat view, start a marquee when the press lands on a tile map.
- While a map is selected, default the rail to Paint (or dim the rail when no tool is on), and keep it from looking active.

### 2. High: the default layout gives the world almost no room

**Evidence.**
- All four docks are on by default (`store/editor.ts:79`), with fixed widths of Objects 248, Inspector 300, AI 400 and bottom 216 px (`shell/layout-store.ts:29-33`).
- At 1600x980 the viewport is about 650x670 px (`rr-open.png`). At 1366x768 it is about 415x455 px, roughly 18% of the screen (`small-laptop.png`).
- The AI panel is a large empty column with a "What should we build?" card and four suggestions until you type.
- The bottom dock opens on "Assets", which shows four folder icons in a fresh project.

**Why it matters.** The pitch is "watch the scene update as it works". Play runs inside that same viewport, so the game itself is postage-stamp sized on a laptop.

**Fix.**
- Default the bottom dock to closed. Open it on demand: errors already have a "Code problem" pill in the status bar, and assets come from drag-and-drop or Import.
- Shrink the AI panel to about 320 px until a conversation exists.
- On windows narrower than about 1500 px, auto-collapse the Objects panel into a toggle.
- Add a one-key "focus the world" mode, such as Tab or F11, that hides every dock (this is common in other engines).

### 3. High: too many concepts and too many ways in

**Evidence.**
- **Screens:** eight in total, World, Make, Plan and Controls in the title-bar switcher, plus Sprite sheet, Pixel art (bake), Pixel Studio and Character opened from elsewhere (`shell/screens.tsx:39-116`).
- **How-to entries:** about 70 titles across `learn/entries/core.ts`, `places.ts`, `gameplay.ts` and `tilemaps.ts`.
  - Duplicates include "Make the world bigger" (`core.ts:145` and `tilemaps.ts:75`), "Layered character", "Plan", "Controls", "Terrain" and "Things to collect", each listed twice.
- **Ways to add something:**
  - The toolbar Add.
  - The Objects "+" and its context menu (both reuse `AddMenuItems`; `panels/hierarchy/index.tsx:550,733,761`).
  - The Make screen.
  - Find's "Add to the scene" group.
  - The empty-world card.
  - Dragging from Assets.
  - The place brush.
  - The inspector's "Add" for behaviors.
  - Asking the AI.
- **Ways to ask the AI:**
  - The chat panel.
  - "Ask AI" on Plan, Controls, Character and Make.
  - "Ask to change" and "Fix with AI" on behavior cards.
  - "Build what's ready with AI" on Plan.
  - "Fix them with AI" in the character editor's motion checks.
  - Two View-menu items for the same panel: "AI Ctrl+4" and "Ask the AI Ctrl+L" (`rr3-viewmenu.png`; `shell/commands.ts:647,715`).
- **Make vs Add.** The Make screen (`learn/MakeScreen.tsx`) is a picture catalogue whose "Make it" buttons mostly run the same Add actions. It is a fourth catalogue next to Add, Find and Help.
  - Its "Make the world bigger" card in a 3D project has a **blank picture** and talks about "Tilemap section (More › Size)", which is 2D-only (`rr-plan.png`, which shows Make because of the capture lag).
- **Welcome duplication.** "Play a demo" in Start Here opens Lantern Hollow, which is also the second card under Demos directly below it (`welcome.png`).

**Fix.**
- Keep exactly one catalogue. Merge Make into the Add menu's search, which already has "Find anything to add", by adding pictures to that list and a "See all" that opens a gallery. Or drop Add's submenus in favour of Make, but not both.
- Remove the title-bar switcher entry for Make and keep it reachable from Help.
- Collapse the View-menu AI items into one.
- Deduplicate the how-to entries.

### 4. High: AI-made effects (and other data files) can't really be edited by hand

**Evidence.**
- The Effect section exposes amount, size, color, speed, loop, autoplay, light, style, bone and seed (`effects/EffectSection.tsx:1-8`, `125-186`).
- The actual design (emitters, shapes, rates, bursts, forces, sub-emitters, ribbons) lives only in `*.effect.json`.
- "Make my own from this…" copies the JSON and toasts "edit it, or ask the AI to change it" (`effects/actions.ts:57-74`). "Edit it" means a JSON file. There is no effect editor anywhere in `renderer/src/effects`.
- The same applies to:
  - Layered materials, which are partly covered by the Shape section's layers list.
  - Board cards.
  - Most of `sliders.json`'s mapping beyond the slider itself.

**Why it matters.** The vision says AI-made things stay hand-editable. For effects, the user's only real path is back through the AI.

**Fix.** Add a minimal emitter inspector: one card per emitter with rate, lifetime, speed, spread, size over life, color over life and gravity. Reuse the existing Section, Slider and ColorField components. Nothing fancier than a timeline is needed.

### 5. Medium: hand tools are hidden behind modes and different rules in 2D and 3D

**Evidence.**
- **Snapping defaults differ.** 3D snapping is off (`store/editor.ts:67`), while 2D snapping is on (`:76`). The same magnet icon means different things per scene.
- **Body drag differs.** In 2D you can drag an object's body. In 3D you must hit the gizmo arrows; dragging a body starts a marquee (`ViewportEngine.ts:8-10` vs `:19`).
- **E is overloaded.** E is Rotate, except when a brush is out, where it toggles the eraser (`shell/shortcut-table.ts:24`).
- **Gizmos are small, and there are no resize handles.** Scale only has axis cubes (`g-scale.png`). Non-programmers expect corner handles on a box.
- **Discovery depends on hidden menus.** "Make a slider for this" is right-click only (README:492). Group, align, distribute, repeat and lock live in the object context menu, which a non-programmer may never right-click.

**Fix.**
- Turn on 3D snapping by default (0.5 m and 15° are sensible).
- In 3D, let a drag on a selected object's body move it along the ground plane. This matches 2D and other engines' "drag to move".
- Add bounding-box corner handles to the Scale tool.
- Surface "…" buttons in the Objects rows and the viewport selection, rather than relying on right-click only.

### 6. Medium: the inspector hides most behavior settings

**Evidence.**
- The built-in Third Person Character shows 4 settings and "More 29". Health shows 3 and "More 11" (`q3-after.png`).
- Platformer Character shows 4 and "More 21", then a "Which animation plays when" block with 6 dropdowns plus "More 7" (`lh-player.png`).
- The rule is "the two or three people change most" (`panels/inspector/behavior-model.ts:148`).

The progressive disclosure is right in principle. But 29 hidden settings on one card is a sign the behavior does too much: attacks, dodge, block and combo all live on the movement card.

**Fix.** Split fighting into its own card (an "Attacks" behavior with its own sliders). Inside More, group the settings with headings; the code already supports `moreHeading` (`behavior-model.ts:126`). Show a search box when More has more than about 12 entries.

### 7. Medium: the AI suggestion chips are generic and sometimes wrong

**Evidence.**
- In Ring Runner, which already has a player, the chips suggest "Make a player I can run around and jump with" (`rr-open.png`, `rr-player.png`).
- `hasPlayer` only counts the four built-in character behaviors (`learn/suggest.ts:24`, `109`). A player driven by AI-written code (the demo's own `PlayerController`) is invisible to it.
- With three crates selected, the chips say "Give Crate 3 a mossy stone material" (`rr3-multi.png`).

**Why it matters.** This is the first thing a new user reads in the AI panel. Wrong suggestions make the AI look like it doesn't see the scene, which is exactly what the owner fears.

**Fix.** Treat anything tagged `player`, or any entity followed by the camera, as a player. Phrase multi-select chips for the whole selection ("these 3 crates"). Hide the chips once the user has sent one message.

### 8. Medium: two undo models that never meet

**Evidence.**
- The AI's live scene edits are pushed into the same Ctrl+Z history as the user's own, interleaved, and the AI respects locks (`store/scene.ts:201-214`, `255-283`).
- Separately, each reply that changed files has "Undo Claude's changes", which restores files (`panels/agent/ReplyUndo.tsx:1-7`).

**Why it matters.** A user who presses Ctrl+Z after Claude worked will undo Claude's scene edits one tiny step at a time. A user who uses "Undo Claude's changes" may find the Ctrl+Z history pointing at states that no longer match the files. I could not exercise this without a real AI turn, so treat it as a design risk rather than an observed bug.

**Fix.** Group each AI reply's scene edits into **one** Ctrl+Z step labelled "Claude: <summary>". Let "Undo Claude's changes" and that step be the same operation.

### 9. Low: Welcome and empty states

- The 2D quick start promises "a character you can run and jump with". It delivers that by running `chooseAdd('playable-character')` (`QuickStart.tsx:73`), which is fine. But the closing toast points only at **Make** (`QuickStart.tsx:44-50`). It never mentions the two things that make Foliage different: "drag things in the world" and "ask Claude in the panel on the right".
  - **Fix:** a three-step "Show me" tour after the first stop: the gizmo, the inspector sliders, then the chat box. The `startTour` code already exists (`learn/Tour.tsx:35-43`).
- Fresh projects show "Starter kit" or "2D kit" folders at the root of Assets (`t2-empty.png`, `q3-after.png`). They are clutter in a brand-new project.

### 10. Low: inconsistent demos

- Ring Runner uses custom `PlayerController`, `FollowCamera`, `Collectible` and `ScoreDisplay` behaviors (`src/demos/ring-runner/behaviors/`) instead of the built-in kit. It also has a plain grey capsule hero, while Quick Start's 3D hero is far better (`q3-after.png` vs `rr-open.png`).
  - The flagship 3D demo therefore looks worse than an empty "Start a 3D game".
  - It teaches a pattern the engine has moved past.
  - It confuses the suggestion engine (see problem 7).
- **Fix:** rebuild Ring Runner on ThirdPersonCharacter, Pickup and Hud, or drop it.

---

## Scope creep: cut or hide candidates

Line counts exclude tests.

| Feature | Size | Recommendation |
|---|---|---|
| Gaussian splats (`shared/splat` 9.0k, `renderer/src/splats` 5.5k, `runtime/splats` 1.2k) | about 15.7k lines | It is already behind an Experimental switch, which is good. Freeze it. It is the biggest single tax on maintenance and on the AI's reference material, for a niche, capture-based workflow that non-programmers will rarely use. |
| Pixel Studio (`shared/pixel` 12.6k, `panels/pixel` 7.1k) | about 19.7k lines | A full pixel editor with palettes, scripts, checks, polish and animate dialogs. Keep basic draw and animate. Hide Scripts, Checks and Polish behind "More", or cut them. Aseprite exists. |
| Character pipelines | many separate editors | 2D characters can come from: the built-in Sprout, the kit knight, imported sheets with the Sprite sheet editor, Pixel Studio drawing, layered rigs in the Character editor (6.3k), 3D→pixel bake (1.1k), and PixelLab. 3D adds the built-in hero, "use my own .glb", the Animator, the Motion browser and Blender. That is about ten paths. Pick two per dimension as first class and tuck the rest under "Advanced" in Make. |
| Sliders (`renderer/src/sliders` 2.4k) | about 2.4k lines | A second tuning surface on top of inspector sliders. The panel only appears once a slider exists (`sliders/SlidersPanel.tsx:509-513`), and making one is a right-click. Useful for macro knobs ("grass density"), but it is a concept most users will never find. Keep it AI-made only and hide it from Make and How-to. |
| Plan boards (`panels/board` 3.8k) | about 3.8k lines | A whiteboard with statuses and "Build what's ready with AI" (`lh-plan.png`). It is pleasant, but it is a project-management tool inside a game editor, and it holds a top-level title-bar slot. Move it out of the switcher and keep it reachable from Help and Find. |
| Three enemy behaviors | — | `Enemy` ("one brain"), `Patroller` (2D-only) and `Wanderer` (3D-only) overlap (`runtime/builtin/Patroller.ts:1-10`, `Wanderer.ts:1-8`; `panels/inspector/AddComponent.tsx:57-58`). Keep `Enemy` and alias the others. |
| Make screen and Learn | about 4.6k lines in `learn/` | See problem 3: merge it with Add and Find. |
| 2D look and layer extras | — | 17 blend modes, 2D moods, retro screen effects, and per-sprite shadows, outlines and recolor all sit behind a Layers button and "Light and color" sections. Keep them, but keep them under More. They already are, which is good. |

The common thread: each feature is individually well made, but the sum is a pro-tool surface. The non-programmer the vision targets needs about a fifth of it in view.

---

## Missing pieces

1. **Effect editor.** Not even a minimal emitter card (problem 4).
2. **A "focus the world" layout toggle** and smarter defaults on small screens (problem 2).
3. **Bounding-box resize handles** in 3D and 2D, and body-drag move in 3D (problem 5).
4. **A visible "what Claude changed" overlay in the world.** After a reply, briefly highlight or outline the objects Claude added or changed. Clicking a highlighted object could show "Claude set Run speed 5 → 7". The checkpoints exist; the spatial link doesn't. This is the single most "engine, not just Claude" feature missing.
5. **A play-mode tuning loop.** Parameter edits reach a running game (README), but while playing the inspector stays at the side and the toolbar hides the editing tools. A floating "tune while playing" panel showing the player's key sliders would make the "change numbers without prompting" promise tangible in the moment it matters.
6. **Tile painting feedback.** In `t2c` the history recorded "Undo Paint grass", but I could not see the painted tiles in the capture, so I couldn't confirm what was painted. Painting into empty sky with an auto-terrain may produce nothing visible. Worth a hover preview of what a stroke will place (unverified; check by hand).

---

## Top 5 recommendations, in order

1. **Fix the 2D tile-map drag trap** (problem 1). Don't body-drag tile maps or terrain. Default the tile rail to Paint when a map is selected, and marquee when a drag starts on a map. This is a trust-breaking bug in the main 2D workflow.
2. **Give the viewport its space back** (problem 2). Close the bottom dock by default, narrow the empty AI panel, auto-collapse docks on small windows, and add a one-key focus mode.
3. **Collapse the catalogues and screens** (problems 3 and 10):
   - One "add" catalogue (Add with pictures, or Make, not both).
   - Move Plan and Make out of the title-bar switcher.
   - One View-menu AI item.
   - Deduplicated how-tos.
   - Rebuild or drop Ring Runner.
4. **Make AI output spatially visible and undoable as one step** (problem 8 and missing piece 4). Group each reply's scene edits into one labelled Ctrl+Z step, and highlight what Claude touched in the world. This is what proves the engine adds something over plain Claude.
5. **Freeze and hide the specialist tools** (scope table):
   - Splats stay experimental.
   - Pixel Studio's scripts, checks and polish go under Advanced.
   - Pick two character pipelines per dimension.
   - Sliders become AI-made only.
   - Merge the three enemy behaviors.

   Then spend the freed effort on an emitter inspector (problem 4) and 3D body-drag with box handles (problem 5).

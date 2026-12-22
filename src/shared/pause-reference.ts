/**
 * engine_reference("pause"): the paused game for the agent (BUILD-PLAN 4g,
 * docs/design/2026-12-08-pause-edit.md §7-8). The per-turn core has one
 * sentence about it (agent-core.ts); the tools' fields are in play_game and
 * update_entity (main/agent/engine-tools.ts).
 */
export const PAUSE_REFERENCE = `## The paused game (pause, point, change, continue)

The user can pause the running game, click things in it and change them: move, turn and size them
with handles, tune their settings, restyle the game's own screens and HUD. Each change is an
ordinary scene edit (undoable, saved) that also shows in the paused game at once, and it is kept:
after Continue and after Stop. While the game is paused, \`<editor-context>\` has \`pausedGame\`: the
scene the game plays and what the user picked there: \`selected\` objects with \`startsAt\` and \`at\`
(where they are in the game, when that differs from where they start); or \`spawned\`, an object
the game made while running, with what made it; or \`ui\`, a piece of the game's UI with its setting
(\`param\`), UI document and node, or the code that drew it. Lines of
\`changedByUserSinceYourLastReply\` end "(in the paused game)" for edits made there.

### Tools
- \`play_game({pause: true})\` pauses (mode "running" is implied); \`pause: false\` continues and can
  go with \`input\` in the same call (continue, then the steps). Input is refused while paused.
- \`play_game({pick: {x, y}})\`: what is at that point of the last picture you took (fractions 0..1
  from its top-left; none yet: a player's 1280x720 view, or give \`size\`): \`ui\`, the piece on top (label, kind, part, screen, param, doc,
  node, owner, behavior), and up to 8 \`objects\` front to back with id, name, kind, \`inScene\`,
  \`at\` (world position in the game) and, for objects the game made, \`madeBy\` (\`by\`: behavior on
  object; \`code\`: file:line; \`template\`, \`param\`, \`clonedFrom\`). It works while the game runs
  too, but only a paused game holds still. One call can do several: \`{pause: true, pick: {x: 0.5,
  y: 0.6}, capture: true}\`.
- \`play_game({capture: true, view: {at, from?}})\`, paused or running: a picture from elsewhere (\`at\` and
  \`from\` are points or objects' names; without \`from\` the direction stays). The user's view is put back after, unless they
  were looking around themselves (then it stays at yours, and the result says so).
- Every edit works while paused (\`update_entity\`, \`create_entity\`, \`delete_entities\`,
  \`set_environment\`...) and shows in the paused game at once. Some parts show only the next time
  the game starts (terrain, tile maps, a camera added or removed, behaviors added or removed); the
  editor tells the user.
- \`update_entity({id, fromGame: true})\` (or \`fromGame\` per item of \`updates\`): where the object is
  in the paused game becomes where it starts (its saved transform, relative to its parent in the
  scene file); transform fields in \`patch\` win over it. Refused when the game is not paused, plays
  another scene than the one open, or the object is not in the game now.
- \`select_entities\` selects in the paused game too (outlined there). \`select_entities({ids: [], ui})\`
  points at a piece of its UI instead, so the user sees what you mean: \`"ui/shop.ui.json#buy"\` (a
  node), \`"hud"\` (a built-in part: hud, status, prompt, message, dialog, boss, help),
  \`"card:title"\` or \`"card:title#startText"\` (a built-in card, or its words).

### What to change for what was picked
- An object of the scene (\`inScene: true\`): change it by id.
- An object made while playing (\`inScene: false\`): it is not in the scene file and goes when the
  game stops. Change what makes it: the reusable object it copies (\`template\`), the maker's
  parameter (\`param\`) or the code at \`code\`.
- UI: kind \`part\` with \`param\`: that GameRules or ScreenStyle setting (\`update_entity\`
  components); kind \`node\`: that node of the UI document (\`ui_screen\` \`set\`); kind \`code\`: the
  behavior that drew it (\`game.addUI\`), or its place and size by hand: the owner's \`uiPlace\`
  component (\`{"<Behavior>#<n>": {at, x, y, size}}\`).
- The user moves, sizes and retypes UI pieces by hand while paused: a built-in card or HUD part
  changes ScreenStyle's place settings; a UI document's nodes change the file and are marked in
  its \`hand\` list (keep those fields); a button of a built-in card can only change on its own
  after "Make this screen my own" (\`ui_screen from: "title"\` does the same).

### Backdrops and things that move
- A plain click in the paused game goes through backdrops (the sky, the ground, background layers,
  anything covering most of the view); Alt+click selects them. Mark the sky, ground and background
  layers you make with the component \`"backdrop": true\` (\`false\` keeps a big object clickable).
- A behavior that keeps where its object started (\`entity.position.clone()\` in setup, or taken
  lazily in update) must implement \`edited\` and take the new place there; without it, a hand move
  restarts it (or, when it pulls the object back after Continue, the engine restarts it then and your
  notes of the user's hand edits say "<Behavior> ignored a hand move"); check_game_code lists them.

### Leave the user where they were
Pausing, picking and pictures change nothing in the game. Without a \`mode\`, play_game acts on a
game that runs or is paused (a \`capture\` is a picture of it as it is); \`mode: "start"\` (or scene,
restart, waitMs) restarts it, and what the user paused is gone, so ask first. Continue only when the user asked or
the work needs the game running (input steps); otherwise leave it paused for them.`

/**
 * engine_reference("ui"): UI documents for the agent, generated from the
 * format's own lists (node types and their fields, paths, actions) so it
 * never drifts from what the engine reads.
 */
import { BIND_ROOT_HELP, BIND_ROOTS, FORMATS } from './bind'
import { NODE_FIELDS, TEXT_ROLES, UI_ACTIONS, UI_DOC_ANCHORS, UI_NODE_TYPES } from './format'
import { UI_TEMPLATES } from './templates'
import { OWN_SCREENS } from './own'

const fields = UI_NODE_TYPES.map((t) => `${t} {${NODE_FIELDS[t].join(', ')}}`).join('; ')

export const UI_REFERENCE = `## UI documents (menus, HUD panels, screens)

The default for a shop, inventory, quest log, custom title or pause menu, a HUD panel, a dialog
or settings screen: a UI document \`ui/<name>.ui.json\` the game draws in the look of its built-in
screens (ScreenStyle and the HUD/GameRules look: pixel, clean, storybook), at every window size,
with keyboard, controller and mouse. The user moves, sizes, retypes and restyles it by hand (also
in the paused game), so prefer it to \`game.addUI\` code; write code only for what it can't show,
and then prefer a \`widget\` node inside a document. Make and change them with \`ui_screen\` (it
keeps what the user set by hand; \`view: true\` shows it with sample values and lint) or by
writing the file (the file check answers mistakes, and lost hand-set values).

\`\`\`json
{ "format": "foliage.ui", "version": 1, "name": "Shop", "layer": "screen", "pauses": true,
  "backdrop": "#0b0814", "look": "game", "focus": "buy", "back": { "do": "close" },
  "sample": { "inventory.coins": 12 },
  "nodes": [
    { "id": "shop", "type": "panel", "frame": "card", "place": { "at": "center", "x": 0, "y": 0, "size": 1 }, "width": "42%",
      "children": [
        { "id": "title", "type": "text", "role": "title", "text": "Shop" },
        { "id": "coins", "type": "text", "text": "Coins: {inventory.coins}" },
        { "id": "buy", "type": "button", "icon": "potion", "text": "Potion · 5", "disabled": "inventory.coins < 5",
          "action": [{ "do": "event", "name": "buy", "payload": "potion" }, { "do": "sound", "id": "builtin:coin" }] },
        { "id": "close", "type": "button", "text": "Back", "action": { "do": "close" } } ] } ],
  "hand": { "buy": ["text"] } }
\`\`\`

- layer: hud (under menus, takes no input), screen (whole view, dims the game with backdrop,
  takes keys; pauses by default), panel (part of the view, takes keys). look: game (the project's)
  or pixel | clean | storybook. style (document or node, inherited): font, fontFile,
  textSize (×), textColor, panelColor, accentColor (titles, the picked button), panelOpacity
  (0..1), rounding, border, shadow (ScreenStyle's words), align (left|center|right), background,
  css: any look the words above can't give. On a node: declarations and nested rules ("background:
  linear-gradient(#fff3c4, #e8a33d); border-image: url(assets/frame.png) 24 fill / 1.5em; letter-spacing: .1em;
  &:hover { filter: brightness(1.2) } &[data-ui-focus] { scale: 1.05 }", the picked button); on the document: a stylesheet, "#buy" being the node buy, with @keyframes.
- Top-level nodes have place {at: ${UI_DOC_ANCHORS.join('|')}, x, y (% of the view, y up),
  size (×)}; inside containers they flow. width/height: "40%" of the view, "12em", or a number (em).
- Every node: id (unique), type, name?, place?, width?, height?, visible? (a condition), style?.
  Types and their fields: ${fields}.
- panel frame: panel (the HUD's panels) | card (the title and menu cards) | pill (a readout like the
  HUD's counters, lives and time: icon and value, light) | none. Containers: gap,
  padding (em), align start|center|end|stretch. text role: ${TEXT_ROLES.join(', ')}. Buttons, toggles,
  sliders (min, max, step) and choices (options [{value, label}]) are what the keys pick, in order;
  toggles/sliders/choices write their value path (settings, save, sliders, data, inventory) unless
  they have an action. keys: the player's key for an action ("jump", "move"; or the menus' pick|back|choose), follows
  rebinding. controls: the how-to-play row. hearts {value, max (default player.health/maxHealth),
  health: hearts|bar, perHeart}; counters {counters: ["coins"] or ["*"], totals: true by default
  (false for the amount held alone), showNames: false by default (true to label each amount,
  e.g. Letters and Delivered)}; bossBar; status (lives, time).
  list {items: "inventory.items" or "data.<key>" (an array), template (a node using item.<field>
  and index), empty}. widget {widget: a name game code registered}.
- Text with values: "Coins: {inventory.coins}", "{rules.time|clock}"; formats ${FORMATS.join(', ')}, 0.0.
  Paths (read only, never code): ${BIND_ROOTS.map((r) => BIND_ROOT_HELP[r]).join('; ')}.
- Conditions (visible, disabled): a path, a comparison with a number, "word" or true/false
  (inventory.coins >= 5, settings.mode == "hard"), ! or not, and, or, parentheses. Nothing else.
- Actions ({do, ...}, or a list run in order): ${UI_ACTIONS.join(', ')}. start/continue/newGame/resume/
  restart/next/quit go through GameRules when the scene has it; open {screen: a file, or
  "builtin:settings" (volumes, full screen, keys) or "builtin:help"}; close {screen?}; back (Esc's);
  scene {path, fade?}; event {name, payload?} (game.events and game.screens.on hear it); set {path,
  value?}; toggle {path}; rebind {action}; sound {id}. back (document): what Esc / B does (default close).
- hand: the fields the user set by hand per node id ("@doc": the document's), style and props per
  key ("style.textSize"; "style" alone: all of it). Keep them: never change or drop those (ui_screen
  refuses just those keys unless force: true, which is only for when the user asked).
- sample: made-up values for previews ({"data.speaker": "Old Man"}).

Showing them: the Screen behavior (UiScreen: file; shows always | start | paused (the pause key) |
links | event; pauses; link actions open, close, toggle; events opened, closed) or code:
\`game.screens.open('ui/shop.ui.json', { data: { quest: 'Find the key' } })\`, \`close(file?)\`,
\`toggle\`, \`isOpen\`, \`shown\`, \`node(file, id)\` → {text, visible, value, style, element} (set to
override), \`data.get/set\` (data.<key> paths), \`on('buy', ({ node, payload }) => ...)\`,
\`widget(name, (el, node, ctx) => cleanup)\`.

GameRules' title, pause, win and game-over cards and the Hud's hearts and counters look the same in
every game. A finished game has its own: painted lettering and frames as image nodes, a fontFile, its
colors and layout. ScreenStyle and GameRules' words adjust the built-in ones; to design one yourself:
\`ui_screen({ file: "ui/title.ui.json", from: "title" })\` (${OWN_SCREENS.join(', ')}) writes a document
equal to the built-in card, as a start to redesign, and sets GameRules' titleScreen (pauseScreen, winScreen, loseScreen; Hud:
layout). GameRules still decides when it shows; its buttons' actions do what the card's did, and
rules.* paths read the loop (rules.saved, rules.checkpoint, rules.next, rules.text). Settings,
prompts, messages, dialogs and the boss bar stay built in. Templates for from: ${UI_TEMPLATES.join(', ')}.`

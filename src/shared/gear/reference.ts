/**
 * engine_reference("gear"): gear on characters for Claude: where slots show
 * on a character, items' looks, making gear that fits and checking it.
 * Design: docs/design/2026-12-10-gear.md.
 */
export const GEAR_REFERENCE = `## Gear on characters (armor, clothes, weapons that show and swap while playing)

Gear is drawn as its own layer riding on a part of a layered character (.rig.json): it moves, turns,
mirrors, smears and is outlined with that part in every animation and facing, and can change the outline
(a cape, a shield, a big axe). Mix and match: 5 helmets, 5 chests, 5 weapons are 15 drawings.

### Three places, all hand-editable
1. **Slot** (game data, engine_reference("data")): an inventory slot's \`shows\` says whether things in it show on
   characters and roughly where: head, main-hand, off-hand, body, back, hands, legs, feet, waist, neck, or a
   part's name. No \`shows\`: never drawn (a ring). Whatever an owner has in such slots is worn by its object at
   once (equip, unequip, saves, Continue); the user's Data screen and Gear view change it too.
2. **Where it sits on one character**: \`gear\` in the .rig.json (a knight and a goblin differ). Without an entry
   the place is guessed from \`shows\` (head → head part; main-hand → item/front hand; feet → both feet...).
   \`\`\`json
   "gear": {
     "head": { "on": "head", "hides": ["hair"] },
     "main-hand": { "on": "armFront", "at": [1, 6], "hides": ["sword"], "views": { "up": { "behind": true, "of": "body" } },
                    "fits": { "weapons/great-axe": { "y": -1, "rot": -10, "views": { "down": { "x": 1 } } } } },
     "feet": { "on": ["footFront", "footBack"] },
     "ring": { "show": false }
   }
   \`\`\`
   on: part(s) it rides on. at: point in that part's picture (image pixels) where the item's grip goes (default the
   part's pivot). rot: degrees. behind/of: drawn just behind (or in front of) a part, following its animated
   order. hides: parts hidden while worn. views: per facing (at, rot, behind, of, show). fits: nudges of one
   item on this character (x, y, rot, behind, views). Keep what the user set; add, don't rewrite.
3. **The item's look**: fields of its row. \`worn\` (asset image: a .png, or a .sprite.json with drawings per facing);
   empty uses the row's picture (fine for an icon-like held weapon; armor needs its own). \`wornColors\`: list of
   { from, to } exact colors: one drawing, many variants (iron, gold, cursed). \`wornModel\` (asset model): 3D.

### Drawing gear that fits (2D)
1. Read the character: view_character facts (size, parts with image sizes and pivots, facings, "Gear slots").
2. **Clothes and armor**: draw each piece on a canvas exactly the size of the part's picture, over a copy of the
   part (same pixel density and palette, its outline style), so it lies exactly over it with no numbers. One
   drawing per drawn facing (the part's picture differs per facing). Pieces on several parts (boots, sleeves):
   one drawing per part.
3. **Held things** (swords, shields, staffs, lanterns): any size; put the grip at the sheet's pivot and set the
   slot's \`at\` to the hand (often the arm's lower end) once.
4. A sprite sheet look names drawings by facing and part: an animation (or list frame) named \`<part>@<facing>\`,
   \`<facing>\` ("down", "up", "right"...), or \`<part>\`; otherwise its first frame is used everywhere. Mirrored
   facings (left from right) mirror by themselves. With the pixel tools: one frame per facing, an animation
   named for each facing, pivot at the grip (sprite sheet \`pivot\`, 0..1 from the bottom-left).
5. Set the row's \`worn\` (and \`wornColors\` for variants), then **look**: view_character with
   \`gear: { "<slot>": "<table>/<id>" }\` shows every animation and facing wearing it, says where each item went,
   what was guessed, which facings have no drawing and what it hides. Fix what doesn't line up: a fit, the slot's
   place, or a redraw. Check attacks: a weapon must stay in the hand through the swing.

### Game code
\`entity.sprite.rig.wear('head', 'armor/iron-helmet')\` puts a thing on any layered character without an inventory
(an NPC); null takes it off; \`rig.worn\` lists what is worn. Gear parts are "gear:<slot>" ("gear:<slot>:<part>"
for pieces): \`rig.point('gear:main-hand')\` is where the grip is now.

### 3D characters
The item's \`wornModel\` is attached to a bone: the model's motion sidecar (\`<model>.motion.json\`) \`gear\`:
{ "<slot>": { "bone": "hand_r", "at": [0, 0.08, 0], "rot": [0, 0, 90], "scale": 1, "hides": ["Hair"],
"fits": { "<table/id>": { "at": [...], "rot": [...], "scale": 1.2 } } } } (meters and degrees in the bone's frame;
items keep their size). Without an entry the bone comes from \`shows\` through the humanoid mapping (head → Head,
main-hand → hand_r, off-hand → hand_l, body/back → spine_03, feet → both feet).

### Sprite-sheet characters (drawn frame by frame)
They can't wear gear that follows a hand: the hand isn't known in each frame. Say so plainly, and offer to turn
the character into a layered one (character_from_image) so gear can be worn; or draw the variants into the sheet.
`

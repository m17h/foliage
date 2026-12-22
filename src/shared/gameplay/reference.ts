/**
 * engine_reference("gameplay"): which engine behavior does what and the rules (sorting,
 * teams, links, feel numbers); "gameplay-behaviors": every one with its parameters, events
 * and actions, and four worked scene snippets; "game-rules": the loop, HUD, screens and
 * transitions. The behavior listing is checked against the
 * behaviors' own metadata by runtime/gameplay-kit.test.ts, so it never drifts.
 */
export const GAMEPLAY_REFERENCE = `## Gameplay kit: engine behaviors, ready to use or to start from

Character controllers, enemy AI, health, pickups, doors, dialog and a HUD exist as engine behaviors. Use one as it is, copy it and change it, or write your own: whatever this game needs. Attach them in the scene file (\`components.behaviors.<Name>: { params }\`, only values that differ from the defaults) and tune them. They work in 2D (top-down and side view) and 3D. \`check_game_code\` with \`behaviors: true\` lists them with every parameter; \`set_up_character\` sets up a player or an enemy from a sprite or model. When its parameters cannot do what is asked, copy one into \`behaviors/\` (the card's "Customize this behavior", or write the file with the same name) and change it, or write a behavior of your own. Adding one in the editor brings what it needs (body, collider, and other behaviors: Enemy brings Health); in a scene file add them yourself (the listing says what each needs; triggers: \`"collider": { "trigger": true }\`).

Common requests:
- Top-down hero that fights: sprite (baked 8/4-direction sheet with \`directions\`, a layered character or any sheet) + body kinematic + collider + \`TopDownCharacter\` (attack "melee" by default: a 3-hit combo on primary, dodge roll on dodge, interact on interact) + \`Health\` { max: 3 }. Speeds are automatic from the view (walkSpeed 0); set walkSpeed in m/s only when asked.
- Platformer hero: \`PlatformerCharacter\` (+ \`dashSpeed: 14\` for a dash, \`attack: "melee"\` for a sword) + \`Health\`. Stomping enemies works by itself.
- 3D hero: \`ThirdPersonCharacter\` (its swings hit with attack "melee"; roll on dodge) + \`Health\`; the model animates itself.
- Enemy: \`Enemy\` + \`Health\` (+ body, collider, the art). does "guard" | "patrol" | "wander"; attack "melee" | "ranged" | "none"; it sees within \`sight\`, hears within \`hearing\`, chases around walls, winds up before swinging (\`windup\`), can flee (\`fleeBelow\`), go home (\`leash\`), be a boss (\`boss: true\` shows a bar). Same in 3D (uses the model's animator; walks the navmesh as a crowd: engine_reference("navigation")).
- Friendly character: \`Companion\` (follow | stand | route) + \`Talk\`.
- Coins, gems, keys, hearts: \`Pickup\` (gives "counter" with name "coins"/"key"/"gold key", or "health"). A key opens a \`Door\` { opensWith: "key", key: "key" } or a \`Chest\` { needsKey: "key" }. Items of game data (tables, inventories: engine_reference("data")): \`Pickup\` { gives: "item", item: "weapons/iron-sword", equips: true }, a Chest's \`item\`; a key item held counts as the counter of its id or name.
- Levers, buttons, plates: \`Switch\` linked to a Door ("links" below). Signs: \`Sign\`. Talking: \`Talk\` (pages separated by an empty line, "> Yes" lines are choices).
- Spikes, lava, pits: \`Hazard\` (pits: sendBack true). Checkpoints: \`Checkpoint\`. Crates and pots: \`Breakable\`. Portals, doors between scenes: \`Teleport\`. Rooms the camera stays in: \`CameraZone\`. Countdowns: \`Timer\`. Day and night: \`DayNightClock\`.
- HUD: one \`Hud\` on any object (the camera is fine): hearts or a bar, counters ("coins, keys"), prompts, messages, dialog, boss bar; look "pixel" (2D), "clean" (3D) or "storybook"; it fades while the player, a pickup or an enemy is under it, so nothing hides behind it. Prompts and dialogs show even without a Hud.
- A finished game (win, lose, restart): one \`GameRules\` (on the camera, beside the Hud): goal "exit" | "collect" (all the coins, or collectCount) | "survive" (surviveFor s) | "defeat" (every enemy) | "none", or "auto" (exit, else coins, else the enemies the player can defeat, else survive); 3 lives lost by defeats and falls, counted only where something can cost one (useLives "auto"; "on" | "off" force it), an optional timeLimit; as play starts it shows how to play (the goal and the controls, built from controls.json and what the hero can do, in the device in use; help, helpFor, helpText with {action} keys), so don't write your own controls line unless asked (turn help off if you do); the win ("Level complete!"), game-over and optional title screens with Play again / Next level (\`next\` scene) / Continue (at a checkpoint), on Space or Enter. A restart builds the level again and puts the coins back. It also has a pause menu (the pause action: Resume, Restart level, How to play, Quit to title), saved progress (\`save\` "auto": with the title screen, whose card then offers Continue and New game; saved at checkpoints, level wins and when the game closes) and fades between scenes (\`transition\`). Generated levels and playable characters come with it. Its settings cover the usual loop, pause menu and saves; write your own when the game needs another. Its built-in cards look the same in every game: make the title, pause, win and game-over screens UI documents of your own (titleScreen, pauseScreen, winScreen, loseScreen: \`ui_screen\` from "title" makes one equal to the card), and Hud's hearts and counters too (layout).

## Drawing top-down scenes in the right order

Top-down 2D scenes set \`"sort2d": "feet"\` on the scene (new top-down scenes and Add > Playable character do): inside each layer, standing things lower on screen draw in front, by their pivot (put a sheet's pivot at the feet). Never change z for this: in 2D physics z is ignored (one console warning) and only draw order changes. Sprite fields: \`sort\` "feet" (default; sprites below z = -0.25 count as flat ground) | "flat" (rugs, paths, plates: under everything standing) | "none" (plain Z, then \`order\`); \`sortOffset\` moves the stand line (meters, + up). Children (held items, hats) sort with their parent. Flat ground goes at a lower Z or in a ground layer; tilemap layers are drawn below or above the sorted things.

## Health, teams, damage

Health { max, atZero: "auto" (the player comes back at the checkpoint, others are removed) | "remove" | "respawn" | "restart" | "stay" | "event", team: "auto" }. Things on the same team never hurt each other (enemies don't hurt enemies; an empty team hurts and is hurt by all; hazards hurt all). After a hit it flashes, is pushed back and is safe a moment (player 0.8 s). Game code: \`entity.health.amount\`, \`.damage(1)\`, \`.heal(1)\`, \`.kill()\`, \`.revive()\`, \`.on('hurt' | 'healed' | 'defeated', fn)\`; \`damage(game, target, { amount, from, knockback })\`, \`healthOf(e)\`, \`teamOf(e)\`, \`hitArea(game, center, size)\` from engine; the game hears \`hurt\`, \`healed\`, \`defeated\` ({ entity, ... }).

Inventory (kept for the whole run): \`game.inventory.add('coins', 5)\`, \`count('coins')\`, \`has('key')\`, \`take('key')\`, \`on('coins', (n) => ...)\`. Checkpoints: \`setCheckpoint(game, position)\`.

## Linking things without code

Any object can carry \`"links": [{ "when": <event of its behaviors>, "do": <action>, "target": <object id>, "value": ... }]\`. Events and actions of each behavior: engine_reference("gameplay-behaviors"). Game actions need no target: "message" (value: text), "sound" (value: sound), "effect", "spawn" (value: object path), "scene" (value: scene path), "slider" (value: "id = 0.5"), "give" (value: "coins 5"), "checkpoint"; with a target: "enable", "disable", "destroy". Example: a lever \`{ "when": "on", "do": "open", "target": "gate" }, { "when": "off", "do": "close", "target": "gate" }\`. Game code fires its own: \`fire(game, entity, 'opened')\`.

**When something doesn't happen** ("the gate didn't open"): read the events in \`play_game\` results before changing code or guessing from a picture. While the game plays in the editor, the engine records what fired, which links ran and their result: \`Switch “Lever” on → Door “Gate”: open ✓\`, or ✗ with the reason (no object of that name, it was removed, none of its behaviors does that action, no value, the action threw). Failures come first; an event with nothing linked says so; \`game.events.emit\` shows how many listened. \`play_game\` start also lists links that can't work as written (missing target, event or action). The user sees the same list in the Console's Events view. Kit objects that let an event pass say why ("entered ignored: it reacts only once"); your own behaviors can too: \`ignoredEvent(game, entity, 'entered', 'the gate is jammed')\`.

## Fighting feel (defaults)

Melee: a swing takes 0.34 s (swingTime), the blade hits from 22% to 62% of it, a press during the last 60% chains the next (3 in a combo, the last 1.35x longer, 1.5x damage and push), the combo starts over after 0.45 s idle; a small step forward (lunge 1.5 m/s) and a camera shake on hits. Enemies wind up 0.3 s before the blade lands. Dodge: 0.36 s, safe for the first 0.25 s, distance automatic (1.6x walk speed x time), 0.25 s rest. Attack animations are fitted to the swing time and pick "attack", "attack2", "attack3" for a combo; the dodge plays "roll"/"dash" fitted to its time.

Your own attack code (the built-in attacks already do all this): a swing hurts each target once, so keep a \`Set\` of who it hit and clear it as the next swing starts; enemies are safe for only 0.15 s after a hit, so checking every frame without it hits two or three times. Hit only while the blade is out, not from the key press. Hurt things through \`damage(game, target, { amount, from })\` so Health's safety, knockback, flash and team rules apply; health you keep yourself needs its own 0.5-1 s of safety for the player, shown by blinking.

## Checking it

\`play_game\` with \`input\` steps of the actions (move, primary to attack, dodge, interact, secondary) and \`watch\`, then \`play_game({mode: "running"})\`: its report lists each enemy's behaviors; the console says when something is missing (a behavior without Collision, a link to a missing object).
`

export const GAMEPLAY_BEHAVIORS_REFERENCE = `## Gameplay behaviors: every parameter, event and action

What each is for and how they work together: engine_reference("gameplay"). GameRules, Hud, ScreenStyle and UiScreen: engine_reference("game-rules").

### TopDownCharacter (needs body, collider)
Walks around seen from above in 8 or 4 directions or tile by tile, attacks, dodges and uses things. Animates its sprite by itself.
Params: walkSpeed=0 (0 automatic); directions="8" (8|4|grid); attack="melee" (melee|ranged|both|none); dodge=true; block=false; damage=1; combo=3; swingTime=0.34; attackReach=0 (0 automatic); lunge=1.5; knockback=1; shot=""; shotSpeed=12; shotDamage=1; shotRest=0.35; dodgeDistance=0 (0 automatic); dodgeTime=0.36; dodgeSafe=0.25; attackAction="primary"; shootAction="secondary"; blockAction="secondary"; dodgeAction="dodge"; attackSound="builtin:swing"; hitSound="builtin:hit"; hitEffect="hit"; runSpeed=0 (0 automatic); acceleration=40; deceleration=50; tileSize=1; runAction="sprint"; interactAction="interact"; reach=0.8; prompts=true; footsteps=true; stepVolume=1; animations: playIdle, playWalk, playRun, playAttack, playShoot, playBlock, playDash, playInteract, playHurt, playDie
Events: attack, dodge, interact
Actions: freeze, unfreeze

### PlatformerCharacter (needs body, collider)
Runs and jumps like a classic platformer; can attack and dash. Animates its sprite by itself.
Params: runSpeed=6.5; jumpHeight=3; airJumps=0; attack="none" (melee|ranged|both|none); block=false; damage=1; combo=3; swingTime=0.34; attackReach=0 (0 automatic); lunge=1.5; knockback=1; shot=""; shotSpeed=12; shotDamage=1; shotRest=0.35; attackAction="primary"; shootAction="secondary"; blockAction="secondary"; attackSound="builtin:swing"; hitSound="builtin:hit"; hitEffect="hit"; dashSafe=0.2; acceleration=70; deceleration=90; airControl=0.75; gravity=40; fallMultiplier=1.6; jumpCut=0.45; coyoteTime=0.12; jumpBuffer=0.12; upJumps=false (W/↑ jump too, still climb ladders and go in doors; new heroes get true); maxFallSpeed=20; wallJump=false; wallSlideSpeed=2.5; dashSpeed=0; dashAction="dodge"; interactAction="interact"; climbSpeed=3.5; respawnBelow=-15; safeAfterHit=1; hurtPush=1 (meters a hit throws it back); solidEnemies=false (off: it and enemies pass through each other, touching hurts, landing on one stomps); ledgeAssist=0.3 (a jump whose feet miss a ledge top by up to this lands on it, 0 off); cornerHelp=0.2 (head clipping a ceiling corner slides around it, 0 off); bodyShape="box" (box|collider: a rounded box fitted to its collider so tile corners never catch it, or the collider as set); footsteps=true; stepVolume=1; dust=false; jumpDust="jump-dust"; landDust="land-dust"; animations: playIdle, playWalk, playRun, playJump, playFall, playLand, playClimb, playWallSlide, playDash, playHurt, playAttack, playShoot, playBlock
Events: jump, land, attack, respawn
Actions: freeze, unfreeze, respawn

### ThirdPersonCharacter (needs body, collider)
A character the player runs, jumps, attacks and dodges with. Movement follows the camera.
Params: runSpeed=5; sprintSpeed=8; jumpHeight=1.2; attack="melee" (melee|ranged|both|none); block=false; damage=1; combo=3; swingTime=0.5; attackReach=0 (0 automatic); lunge=1.5; knockback=1; shot=""; shotSpeed=12; shotDamage=1; shotRest=0.35; shootAction="secondary"; blockAction="secondary"; attackSound="builtin:swing"; hitSound="builtin:hit"; hitEffect="hit"; rollSafe=0.35; turnSpeed=720; acceleration=40; airControl=0.4; gravity=22; coyoteTime=0.12; jumpBuffer=0.15; rollDistance=4; crouchSpeed=2; maxSlope=50; stepHeight=0.35; fallRespawn=8 (falling this many m off the world, nothing below: back at the checkpoint or its start; 0 never); slipAround=0.9 (m: met nearly head-on, something a sidestep this wide clears is slipped round; walls and corners still stop it; 0 never); standOnCharacters=false (true: it can stand and jump on other characters' heads); faceCamera=false; attackAction="primary"; dodgeAction="dodge"; interactAction="interact"; crouchAction="crouch"; footstepDust=true; footsteps=true; stepVolume=1
Events: attack, shoot, respawn
Actions: freeze, unfreeze, respawn

### Health
Can be hurt and defeated: hearts or hit points, a moment of safety after a hit, what happens at zero.
Params: max=3; atZero="auto" (auto|remove|respawn|restart|stay|event); team="auto" (auto|player|enemy|neutral); safeAfterHit=0 (0 automatic); knockback=1; flash=true; drop=""; dropChance=1; moreDrops=[] (loot table: [{ item, chance }], each rolled); removeAfter=0.9; hurtSound="builtin:hurt"; defeatSound="builtin:defeat"; hurtEffect="hurt"; defeatEffect="defeat-puff"; start=0 (0 full)
Events: hurt, healed, defeated, revived
Actions: healFull, healBy(value), hurtBy(value), kill, revive

### Enemy (needs body, collider, Health)
Guards, patrols or wanders; chases the player it sees or hears and attacks close up or from range. 2D and 3D.
Params: does="patrol" (guard|patrol|wander); attack="melee" (melee|ranged|none); speed=0 (0 automatic); touchDamage=1; sight=6; hearing=2.5; giveUp=3; leash=0 (0 never); fleeBelow=0 (0 never); reaction=0.35; waitsAtStart=0 (seconds it notices nobody at the start unless the player moves or comes close; new enemies from the kit, Add or set_up_character get 4: set it on ones you write yourself); spacing=0 (0 automatic: keeps about two body widths from other enemies); distance=3; axis="x" (x|y|forward); route=id; range=4; target=id; damage=1; attackRange=0 (0 automatic); attackRest=1; windup=0.3; shot=""; shotSpeed=8; flies=false (side view: through the air, no gravity: bats, ghosts, birds, drones, fish; the 2D kit's flying creatures have it); stomp=true; boss=false; footsteps=true; animations: playIdle, playWalk, playRun, playAttack, playShoot, playHurt, playDie
Events: noticed, gave-up, attack
Actions: provoke, calm

### Companion (needs body, collider)
A friendly character: follows the player, stands, or walks a route. 2D and 3D.
Params: does="follow" (follow|stand|route); speed=0 (0 automatic); distance=1.5; route=id; wait=1.5; catchUp=15; target=id; animations: playIdle, playWalk, playRun
Actions: follow, stay

### Projectile (needs body, collider (trigger))
Flies straight and hurts what it hits: arrows, fireballs, bullets.
Params: speed=12; damage=1; life=2.5; team="auto" (auto|player|enemy|neutral); knockback=1; pierce=false; hitEffect="impact"; hitSound="builtin:hit"; gravity=0
Events: hit

### Hazard (needs collider (trigger))
Hurts what touches it: spikes, lava, thorns, a pit.
Params: damage=1; hurts="all" (all|player|enemies); sendBack=false; every=0.6; knockback=1; on=true; sound=""
Events: touched
Actions: turnOn, turnOff, toggle

### Pickup (needs collider (trigger))
Picked up on touch: adds to a counter (coins, keys), heals, or gives an item from game data. Bobs, makes a sound.
Params: gives="counter" (counter|health|both|item); item="" ("table/id", gives "item"); name="coins"; amount=1; into="" (an inventory kind; empty: the first with room); equips=false (puts it on); heals=1; icon=""; bob=true; sound="builtin:coin"; effect="coin-pickup"; comesBack=0 (0 never); onlyWhenHurt=true
Events: collected
Actions: respawn

### Door (needs collider)
Blocks the way until it opens: by hand, with a key, by a switch or link, or when the player comes near.
Params: opensWith="hand" (hand|key|link|near); key="key"; usesKey=true; closesAfter=0 (0 never); how="auto" (auto|slide|swing|fade|art); near=1.5; lockedMessage="It’s locked."; sound="builtin:door"; startsOpen=false
Events: opened, closed, locked
Actions: open, close, toggle, unlock

### Switch (needs collider)
A lever, button or pressure plate. Link it to what it works: "When on → open that door".
Params: kind="lever" (lever|button|plate); once=false; backAfter=1; pressedBy="anything" (anything|player); startsOn=false; sound="builtin:switch"
Events: on, off, pressed
Actions: turnOn, turnOff, toggle

### Chest (needs collider)
Opened by the player: gives what is inside (coins, a key, an item) or spawns something. Can need a key.
Params: gives="coins"; amount=10; item="" ("table/id": also gives that item into the inventory that takes it); needsKey=""; spawns=""; icon=""; message="You found {amount} {name}!"; sound="builtin:creak"; effect="confetti"
Events: opened, locked
Actions: open, unlock

### Breakable (needs collider)
Breaks after a few hits: crates, pots, cracked walls. Can drop something.
Params: hits=1; drop=""; dropChance=1; sound="builtin:thud"; effect="dust-puff"
Events: hit, broken
Actions: shatter

### Checkpoint (needs collider (trigger))
Where the player comes back after a defeat or a fall. Touching it saves the place.
Params: heals=true; sound="builtin:sparkle"; effect="magic-sparkle"; message=""
Events: reached
Actions: use

### TriggerArea (needs collider (trigger))
Does things when the player (or anything) comes in, stays or leaves: messages, sounds, doors, spawns, scenes.
Params: who="player" (player|enemies|anything); message=""; once=false; every=1; on=true
Events: entered, left, stayed
Actions: turnOn, turnOff

### Talk (needs collider)
Talks when the player uses it: a dialog box with pages, a name, a portrait and choices.
Params: name=""; text="Hello there, traveler!\\n\\nThe road east is dangerous. Take care."; later=""; portrait=""; faces=true; sound="builtin:ui-confirm"
Events: talked, finished, choice-1, choice-2, choice-3
Actions: talk

### Sign (needs collider)
Read by the player with "interact": its text in the dialog box.
Params: text="← Village\\n→ Old forest"
Events: read

### Teleport (needs collider (trigger))
Takes the player to another place or another scene, on touch or when used.
Params: to=id; scene=""; arriveAt=""; transition="auto" (going to a scene: auto = GameRules' Scene change, or fade|dissolve|iris|wipe|pixelate|shutter|none over its color and times); on="touch" (touch|use); finish=false; finishText="Level complete!"; restartAfter=2.5; sound="builtin:portal"; effect="portal"
Events: used, finished
Actions: send

### CameraZone (needs collider (trigger))
While the player is in it, the view stays inside it (2D) or another camera shows it.
Params: view=id; keepInside=true
Events: entered, left

### Timer
Counts down (or up) and says when time runs out; can repeat and show on the HUD.
Params: seconds=30; starts="scene" (scene|link); repeat=false; show=false; countUp=false
Events: finished, second
Actions: begin, pause, reset, addTime(value)

### DayNightClock
Time of day passes while playing: turns the sun in 3D, tints the scene in 2D.
Params: dayLength=6; startAt=9; nightTint="#4a5a9a"; duskTint="#ffb07a"; paused=false
Events: morning, evening, night
Actions: setHour(value)

## Scene snippets

1. A top-down hero with a sword, and a slime that chases (scene: "mode": "2d", "gravity": [0, 0, 0], "sort2d": "feet"):
\`\`\`json
{ "id": "hero", "name": "Knight", "transform": { "position": [0, 0, 0] }, "components": {
    "sprite": { "image": "assets/sprites/knight.sprite.json", "animation": "idle", "direction": "down" },
    "body": { "kind": "kinematic" }, "collider": { "shape": "capsule", "size": [0.5, 0.9, 0.5], "offset": [0, 0.45, 0] },
    "tags": ["player"], "behaviors": { "TopDownCharacter": {}, "Health": { "max": 3 } } } },
{ "id": "slime", "name": "Slime", "transform": { "position": [5, 2, 0] }, "components": {
    "sprite": { "image": "assets/sprites/slime.sprite.json", "animation": "idle" },
    "body": { "kind": "kinematic" }, "collider": { "shape": "box", "size": [0.7, 0.5, 1], "offset": [0, 0.25, 0] },
    "behaviors": { "Enemy": { "does": "wander", "sight": 5 }, "Health": { "max": 2, "drop": "assets/objects/coin.object.json", "dropChance": 0.5 } } } },
{ "id": "cam", "name": "Camera", "transform": { "position": [0, 0, 50] }, "components": {
    "camera": { "projection": "orthographic", "orthoSize": 5.625, "pixelPerfect": true, "pixelsPerUnit": 16 },
    "behaviors": { "FollowCamera2D": {}, "Hud": { "counters": "coins" } } } }
\`\`\`

2. A platformer with coins, a checkpoint and spikes (scene gravity [0, -9.81, 0]):
\`\`\`json
{ "id": "hero", "name": "Hero", "components": { "sprite": { "image": "builtin:sprout", "animation": "idle" }, "body": { "kind": "kinematic" },
    "collider": { "shape": "capsule", "size": [0.5, 0.9, 0.5], "offset": [0, 0.45, 0] }, "tags": ["player"],
    "behaviors": { "PlatformerCharacter": { "dashSpeed": 14 }, "Health": { "max": 3 } } } },
{ "id": "coin-1", "name": "Coin", "transform": { "position": [4, 1.5, 0] }, "components": { "sprite": { "image": "assets/sprites/coin.png" },
    "collider": { "shape": "box", "size": [0.5, 0.5, 1], "trigger": true }, "behaviors": { "Pickup": { "name": "coins" } } } },
{ "id": "spikes", "name": "Spikes", "transform": { "position": [9, 0.25, 0] }, "components": { "sprite": { "image": "assets/sprites/spikes.png" },
    "collider": { "shape": "box", "size": [2, 0.5, 1], "trigger": true }, "behaviors": { "Hazard": { "damage": 1 } } } },
{ "id": "pit", "name": "Pit", "transform": { "position": [14, -3, 0] }, "components": {
    "collider": { "shape": "box", "size": [4, 1, 1], "trigger": true }, "behaviors": { "Hazard": { "sendBack": true } } } },
{ "id": "flag", "name": "Checkpoint", "transform": { "position": [12, 0, 0] }, "components": { "sprite": { "image": "assets/sprites/flag.png" },
    "collider": { "shape": "box", "size": [0.6, 1.2, 1], "offset": [0, 0.6, 0], "trigger": true }, "behaviors": { "Checkpoint": {} } } },
{ "id": "cam", "name": "Camera", "components": { "camera": { "projection": "orthographic", "orthoSize": 5.625, "pixelPerfect": true, "pixelsPerUnit": 16 },
    "behaviors": { "FollowCamera2D": {}, "Hud": { "counters": "coins" } } } }
\`\`\`

3. A door, its key, a chest and a lever:
\`\`\`json
{ "id": "key", "name": "Key", "components": { "sprite": { "image": "assets/sprites/key.png" }, "collider": { "shape": "box", "size": [0.5, 0.5, 1], "trigger": true },
    "behaviors": { "Pickup": { "name": "key", "sound": "builtin:gem" } } } },
{ "id": "door", "name": "Door", "components": { "sprite": { "image": "assets/sprites/door.sprite.json" }, "collider": { "shape": "box", "size": [1, 1, 1] },
    "behaviors": { "Door": { "opensWith": "key", "key": "key" } } } },
{ "id": "chest", "name": "Chest", "components": { "sprite": { "image": "assets/sprites/chest.sprite.json" }, "collider": { "shape": "box", "size": [0.9, 0.7, 1] },
    "behaviors": { "Chest": { "gives": "coins", "amount": 25 } } } },
{ "id": "lever", "name": "Lever", "components": { "sprite": { "image": "assets/sprites/lever.png" }, "collider": { "shape": "box", "size": [0.5, 0.6, 1] },
    "behaviors": { "Switch": { "kind": "lever" } },
    "links": [ { "when": "on", "do": "open", "target": "gate" }, { "when": "off", "do": "close", "target": "gate" } ] } },
{ "id": "gate", "name": "Gate", "components": { "collider": { "shape": "box", "size": [2, 1, 1] }, "behaviors": { "Door": { "opensWith": "link" } } } }
\`\`\`
In 3D the same works with Shapes or models (a Door slides into the ground or swings: \`how\`).

4. A villager who talks and gives a reward when you say yes:
\`\`\`json
{ "id": "villager", "name": "Mira", "components": { "sprite": { "image": "assets/sprites/villager.sprite.json", "animation": "idle" },
    "body": { "kind": "kinematic" }, "collider": { "shape": "capsule", "size": [0.5, 0.9, 0.5], "offset": [0, 0.45, 0] },
    "behaviors": {
      "Companion": { "does": "stand" },
      "Talk": { "text": "The well has run dry since the storm.\\n\\nCould you clear the rocks from it?\\n> I'll do it\\n> Not now", "later": "Thank you again, friend!" } },
    "links": [ { "when": "choice-1", "do": "give", "value": "coins 10" }, { "when": "choice-1", "do": "message", "value": "Mira gave you 10 coins." } ] } }
\`\`\`
`

export const GAME_RULES_REFERENCE = `## The game's loop, HUD and built-in screens

One \`GameRules\` for goal, lives, pause, save and endings; one \`Hud\`; \`ScreenStyle\` for how the built-in ones look; \`UiScreen\` for documents of your own. To design a screen yourself: \`ui_screen\` \`from: "title"\` (pause, win, lose, hud), then change it (engine_reference("ui")).

### GameRules
The game’s loop: a goal to win, lives to lose, the title, win, game-over and pause screens, and saved progress.
Params: goal="auto" (auto|exit|collect|survive|defeat|none); collect="coins"; collectCount=0 (0 all of them); surviveFor=60; lives=3 (0 endless); useLives="auto" (auto|on|off: auto counts lives only when enemies or hazards can hurt, there is a time limit, or the player can fall off the level; otherwise endless, nothing shown); falls=true (a fall costs a life); timeLimit=0 (0 none); title=false; titleText="" (empty: the project's name); help=true (how to play: the goal and the controls as play starts, in a panel that fades; on the title card when there is one, and in the pause menu); helpFor=8 (seconds it stays); helpText="" (empty: built from the controls; your own words, {jump} shows an action's key or button); winText="Level complete!"; loseText="Game over"; next="" (scene the win card goes on to); look="auto" (auto|pixel|clean|storybook); winColor="#ffd34a"; loseColor="#ff6b6b"; titleColor="#8fd0ff" (title card and pause menu); backdrop="#0b0814"; pauseMenu="auto" (auto|on|off: the pause action, Esc / Start, opens Resume, Restart level, How to play, Settings, Quit to title; the world freezes and goes quiet; auto: off when the game's own code reads the pause action, Escape or GamepadStart); pauseOnBlur=true (an exported game pauses when its window loses focus; never in the editor's Play); pauseText="Paused"; resumeText="Resume"; restartText="Restart level"; helpLabel="How to play"; settings=true (a Settings screen in the pause menu and on the title card: master, music and effects volume, full screen in exported games, the player's own keys and controller buttons; kept between plays apart from the save; game.settings for menus of your own); settingsText="Settings"; quitText="Quit to title" (only with a title screen; empty hides an item); save="auto" (auto|on|off: auto saves when the title screen is on, whose card offers Continue and New game (asks before replacing a save); "on" without a title continues by itself; saves the scene and checkpoint, lives, inventory, pickups taken, chests and doors opened, crates broken; at checkpoints, level wins and when the game closes); continueText="Continue"; newGameText="New game"; newGameAsk="Start a new game? Your saved progress will be replaced."; transition="fade" (fade|dissolve|iris|wipe|pixelate|shutter|none, or a picture path or your own by name: restarts, next level, Teleports to other scenes, Continue, Quit to title; see "Scene transitions" below); transitionTime=0.5 (out and back in, together); transitionColor="#000000"; transitionDirection="right" (wipe, shutter: right|left|up|down|up-right|up-left|down-right|down-left); transitionOut=0, transitionIn=0 (seconds each; 0: half of transitionTime); transitionEase="smooth" (smooth|linear|both|steps); transitionEdge="soft" (soft|hard: iris, wipe, shutter); transitionAt=id (iris: the object it closes on; empty: the player); winEvent="" (a game event your code emits that wins, e.g. "goal-reached"); showStatus=true (lives and time across from the HUD), livesIcon="" (project portrait like art/hero.png or a symbol like gem, blank keeps the original); fade=true (dims when a life is lost); winSound="builtin:level-complete"; loseSound="builtin:defeat"; fallSound="builtin:hurt"; menuSound="builtin:ui-click"; subtitle="" (a line under the title); titleImage="" (a project image over the title, e.g. a logo; with one, the title text shows only when titleText is set); titleImageSize=28 (% of the view's height); button labels: startText="Start"; nextText="Next level"; againText="Play again"; tryAgainText="Try again"; startOverText="Start over"; backText="Back"; titleScreen="", pauseScreen="", winScreen="", loseScreen="" (UI documents drawn instead of the built-in cards; GameRules still decides when they show and their buttons' actions do what the card's did: \`ui_screen\` from "title" | "pause" | "win" | "lose" writes one equal to the card and sets it)
Events: started, won, lost, lifeLost, paused, resumed
Actions: win, lose, restart, addLife, pause (open the pause menu), save (save now)
Game code: \`entity.get('GameRules')\`: \`state\` ("title" | "playing" | "won" | "lost"), \`lives\` (null when not counted), \`goal\`, \`time\`, \`menuOpen\`, \`howToPlay\` ({ goal, controls: [{ keys, label }] }); \`playerAbilities(game)\`, \`controlsHint(game)\`, \`playerCanDefeat(game, enemy)\` from engine; \`restartLevel(game)\`, \`goToLevel(game, scene)\`, \`travelTo(game, scene, arriveAt)\` from engine change scene keeping the run right (with the scene's transition; a last \`{ transition: 'iris' }\` argument plays another). Your own one-time things: \`remember(game, entity, value)\` when it happens, \`remembered(game, entity)\` in \`start\` to come back as saved.

### Hud
Shows hearts or a health bar, counters with icons, prompts, messages, dialogs and a boss bar.
Params: look="auto" (auto|pixel|clean|storybook); health="hearts" (hearts|bar|none); counters="coins, keys", showNames=false (label the pictures), totals=true ("3 / 10" when pickups and chests tell, turn off for things you spend); corner="top-left" (top-left|top-right|bottom-left|bottom-right); perHeart=1; prompt="object" (object|screen: "E  Open" above the thing, or at the bottom); boss=true; target=id; layout="" (a UI document that draws the hearts and counters instead, placed and styled by hand: \`ui_screen\` from "hud" writes one equal to them and sets this)
Actions: show, hide

### ScreenStyle
The look and layout of the built-in screens (GameRules' title, pause, settings, how to play, win, game over) and the HUD (Hud, dialogs, prompts), set by hand over the look (pixel|clean|storybook, chosen on Hud / GameRules). One per scene, on any object (e.g. the GameRules one); without it everything looks as before. When the user wants the menus or HUD moved, bigger, restyled or relabeled, setting these (and GameRules' labels) is the quick route: it stays editable by hand (the cards' "Preview screens" shows each screen over the world; the user clicks a part, drags it to move it and its corner to size it), works at every window size, keeps whole pixels in the pixel look, and keyboard/controller menus keep working. For a menu, HUD panel or screen of the game's own (a shop, an inventory, a custom title or pause menu), write a UI document (engine_reference("ui")): the user can move and restyle it by hand too; \`game.addUI\` only for what that can't show.
Params: font="look" (look|sans|rounded|serif|mono|display|hand: system fonts); fontFile="" (a font file in the project, .ttf/.otf/.woff2; goes with exports); textSize=100 (% of all text); colors="look" (look|own); textColor="#ffffff", panelColor="#1d1730", accentColor="#ffd34a" (used with colors "own"; screen titles keep GameRules' colors); rounding="look" (look|none|small|medium|large|round); panelOpacity=100 (%; 0: text straight over the game); border="look" (look|none|thin|thick); shadow="look" (look|none|soft|hard); cardWidth=0 (title and menu cards' width, % of the view; 0 fits the content)
Places: each part has <part>At="auto" (auto: its usual place | top-left|top|top-right|left|center|right|bottom-left|bottom|bottom-right), <part>X=0 and <part>Y=0 (shift from there in % of the view: right, up; -50..50), <part>Size=100 (%). Parts: hearts and counters hudAt= hudX= hudY= hudSize=; lives, time and goal statusAt= statusX= statusY= statusSize=; prompts (when at the screen) promptAt= promptX= promptY= promptSize=; messages messageAt= messageX= messageY= messageSize=; the dialog box dialogAt= dialogX= dialogY= dialogSize=; the boss bar bossAt= bossX= bossY= bossSize=; how to play helpAt= helpX= helpY= helpSize=; title and menu cards cardAt= cardX= cardY= cardSize=. Example: \`"ScreenStyle": { "font": "rounded", "hudAt": "top-right", "hudSize": 130, "cardAt": "bottom-left", "cardWidth": 40 }\`

### UiScreen
Shows a screen, menu or HUD panel made as a UI document (ui/<name>.ui.json; engine_reference("ui")). Its card is called "Screen".
Params: file="" (the document); shows="start" (always: a HUD panel | start | paused: the pause key opens it | links: a link's open/toggle or code | event | button: its button opens and closes it); button="inventory" (an input action or key code, with shows "button"); event="" (a game event that opens it, with shows "event"); pauses="auto" (auto: as the document says | yes | no)
Events: opened, closed
Actions: open, close, toggle

## Scene transitions

Every scene change the kit makes (restart, next level, a Teleport to another scene, Continue, Quit to title, a UI document's "scene" button) plays the scene's transition out, builds the new scene under the cover, and plays it in: GameRules' \`transition\` (fade, the default and what older games have; dissolve: dots of the color, an ordered dither in whole art pixels in pixel-art scenes, fine grain elsewhere; iris: a circle closes on the player, or \`transitionAt\`, and opens on the new scene's player; wipe and shutter (blinds) in \`transitionDirection\`; pixelate: the picture gets blockier and darker, then the new one sharpens; none: a cut; or your own look: the path of a project picture, whose dark parts are covered first, e.g. "art/ink-mask.png" painted as a gray swirl, splash or leaves, or the name of one your code draws), \`transitionColor\`, \`transitionTime\` (or \`transitionOut\`/\`transitionIn\` each), \`transitionEase\` ("steps" suits retro games), \`transitionEdge\`. In pixel-art scenes every edge falls on whole art pixels. A Teleport's own \`transition\` overrides the kind for that door. The user picks it on the Game rules card from moving pictures and "Try it". Set these instead of writing transition code.
- Game code: \`game.loadScene(path, { transition: 'iris' })\` (a kind over the scene's color and times, \`true\` the scene's own, or \`{ kind, color, seconds, out, in, ease, edge, direction, at }\`; \`at\`: 'player', 'center', an object or its name, or a view point \`{ x, y }\` 0..1); \`goToLevel(game, scene, { transition: 'wipe' })\`; covering yourself: \`await game.transition.out('iris'); player.body.teleport(start); await game.transition.in()\` (real time, plays while paused; \`game.transition.covered\`). Draw your own: \`game.transition.add('ink', (context, { p, phase, width, height, color, x, y, view }) => { ... })\` in a behavior's \`start\` (a 2D canvas over the view, empty each frame; p 0 clear .. 1 covered), then 'ink' works wherever a kind does (GameRules, Teleport, a Sequence's cover). A gray picture needs no code and shows on the card, so prefer it when it is enough.
- A Sequence's \`fade\` track can cover as a transition: track \`style\` "dissolve" | "iris" | "wipe" | "pixelate" | "shutter" | a picture's path | your own by name (the fade value is how far).
- Check it: \`play_game({ transition: true, frames: 6, every: 90 })\` plays the scene's own (or a kind) on the running scene without changing it and takes pictures through it; frames after a scene change (input into a Teleport) show the real one.
`

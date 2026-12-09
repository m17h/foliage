/** Agent guide section for layered characters (sent every turn: keep it short; details live in the tool descriptions). */
export const RIG_GUIDE = `## Layered characters

A layered character (\`*.rig.json\`) is drawn once as parts and animated by numbers; the engine composes clean frames into a sheet in memory. Put it on a sprite's \`image\` like a sheet. Use one for characters with several animations, equipment or looks.

- Parts: each drawn once, facing right, arms and legs hanging straight down, WITHOUT outline (outline mode "character" draws one), overlapping 1-2 px at joints, pivot on the joint (shoulder, hip, knee, neck). Leave frame margin for swings.
- Names that make starter motions and shared animations work: torso (root), head, armBack, armFront, thighBack, shinBack, footBack, thighFront, shinFront, footFront, item (held, under armFront), scarfTail1.., cape1.., hair1..; quadrupeds body, head, tail1, legFrontNear/Far, legBackNear/Far; blobs body, eyes.
- From a finished sprite: character_from_image splits it, fills hidden areas, sets pivots and starter motions; check its magenta invented pixels.
- Loop: create_character or character_from_image, edit_character (starter motions, poses), view_character (contact sheets), fix, look again. Positions in whole art pixels, angles in degrees clockwise, times in frames; place feet with reach [dx, dy] (offset from rest; [0, 0] stays planted).
- Game code: \`entity.sprite.rig.equip('item', 'sword')\`, \`.on('hit', fn)\`, \`.point('armFront.hand')\`, walk at \`sprite.speedOf('walk')\` units/s; scenes set \`sprite.equip\`.
- Facings (any sprite): when it faces a direction (\`sprite.direction = 'up'\` or \`sprite.face(x, y)\`), "walk" plays "walk@up" if the art has it (or its mirror source flipped), else "walk". Characters: settings.views (left: { mirror: "right" }), parts' views for what differs.
- Timing: "holds" per frame ([1, 3, 1, 2]: hold the wind-up, snap the hit), "spring" on capes, hair, ears (follow-through), "speed" (px/s) on walks; view_character facts warn about sliding feet, loop jumps, even attacks.
- Self-motion: part "chain" (tails, tentacles, snakes), rig "legs" (creatures step), part "flex" (painted parts bend): engine_reference("character-motion").
- Mistakes: outlines baked into parts, pivots at part centres, limbs drawn bent, frames too small.`

/** engine_reference("character-motion"): chains, stepping legs and bending painted parts. */
export const RIG_MOTION_REFERENCE = `## Characters that move by themselves

Three rig fields add motion no one has to key. Sheets (editor, view_character, a sprite seen in the editor) show it as if the character moved at each animation's "speed"; in a running game the character is drawn live and reacts to how the object really moves (and, for legs in side view, to the ground below it).

### Chains: tails, tentacles, snakes, scarves, ropes of hair, worms
Give a part \`"chain": { "count": 8, ... }\`. Draw ONE segment: joint (pivot) at its start, body along the picture (the chain runs from the joint through the picture's middle, or to its "end" point). Segment 1 is the part; "<part>#2".."<part>#<count>" hang from it, each from the end of the one before (spacing: the picture's length less 1 px; set "spacing" to overlap more). Other pictures: "images" for segments 2.. (the last repeats), "tip" for the last; "taper" shrinks towards the tip (smooth art; pixel art looks cleaner with pictures). Segments are drawn behind the one before unless "tipInFront".
Moves (any mix; true takes the defaults):
- follow { maxBend 35, straighten 0.1 }: segments stay where they were and are dragged along by the one before (follow-the-leader): snakes, worms, a trailing scarf. The part itself keeps its animated angle.
- wave { amplitude 15 (deg per joint at the tip), length 6 (segments per wave), speed 1 (waves/s; negative runs tip to base) }: a travelling wave, stronger at the tip, on top of the other moves. Loops repeat it a whole number of times.
- hang { gravity 1 (0 top-down), stiffness 0.3, damping 0.3 }: weight and swing, blown back by motion: tails, ropes, tentacles under gravity.
Examples: tail { "count": 6, "hang": true, "wave": { "amplitude": 6, "speed": 0.8 } }; snake head with body { "count": 12, "images": ["snake-body.png"], "tip": "snake-tip.png", "follow": true, "wave": { "amplitude": 14, "length": 5 } }; tentacle { "count": 7, "taper": 0.4, "hang": { "stiffness": 0.5 }, "wave": true }.
Pixel rigs keep whole-pixel joints and RotSprite turns; leave frame room for the whole chain.

### Legs that step: spiders, crabs, insects, quadrupeds
Rig setting \`"legs": { "feet": ["shinL1", "shinR1", ...], "stride": 4, "lift": 2, "stepTime": 0.15, "bob": 1, "ground": "side" }\`. Each foot is a lower leg part with a parent (the upper leg): two-bone IK puts its end on a planted spot. A foot steps when it is "stride" px from its rest spot; "groups" (0/1 per foot, default alternating) take turns: for a spider list feet L1 R1 L2 R2 L3 R3 L4 R4 and the default alternates them. "ground": "side" stands on what is below (a ray in the game), "top" for top-down (feet stay where they were put). The body ("body", default the root) bobs. Draw legs straight in rest; animations then only need body motion (an idle breathe, a walk with "speed"); keyed reach on the feet is replaced. Game code: \`sprite.rig.legsPaused = true\` keeps feet planted (an attack).

### Flex: painted parts that bend (style "smooth" only)
\`"flex": true\` or \`{ "soft": 0.35, "breathe": { "amount": 0.04, "speed": 0.4 } }\` on a part: its picture becomes a mesh bent near its joint between it and its parent (Spine-style), so elbows, knees, waists and tails curve instead of hinging. Give it to both parts of a joint (upper arm and forearm) for the smoothest bend; parts should overlap a few px at the joint. "breathe" swells a torso or belly gently. Pixel rigs ignore flex (pixel art stays rigid). Chains in smooth rigs with flex bend as one smooth strip.

### Game code
\`sprite.rig.setWave('tail', 0.3)\` (0 still, 1 as made, 2 wild), \`sprite.rig.wave('tail')\`, \`sprite.rig.legsPaused\`, \`sprite.rig.live\` (drawn live), \`sprite.rig.point('tail#6')\` / \`point('tail#6.end')\` (world position of a segment or the tip), \`sprite.rig.angle('tail#3')\`.

### Examples
create_character with \`example\`: snake (top-down chain that follows and slithers), spider (side view, 8 legs that step), jellyfish (tentacle chains that wave and hang), painted (smooth hero whose arms and legs bend, starter motions and a wave). Pictures are written to <name>-parts/.

### Check
view_character shows chains and gaits in the contact sheets (give walks a "speed"); its facts list chains and legs and warn when a chain leaves the frame or a foot has no upper leg.`

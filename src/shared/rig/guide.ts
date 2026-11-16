/** Agent guide section for layered characters (sent every turn: keep it short; details live in the tool descriptions). */
export const RIG_GUIDE = `## Layered characters

A layered character (\`*.rig.json\`) is drawn once as parts and animated by numbers; the engine composes clean pixel-art frames into a sprite sheet in memory. Put it on a sprite's \`image\` like a sheet. Use one for characters with several animations, equipment or looks; draw frames by hand only for effects.

- Parts: each drawn once, facing right, arms and legs hanging straight down, WITHOUT outline (outline mode "character" draws one), overlapping 1-2 px at joints, pivot on the joint (shoulder, hip, knee, neck). Leave frame margin for swings.
- Names that make starter motions and shared animations work: torso (root), head, armBack, armFront, thighBack, shinBack, footBack, thighFront, shinFront, footFront, item (held, under armFront), chains scarfTail1.., cape1.., tail1.., hair1..; quadrupeds body, head, tail1, legFrontNear/Far, legBackNear/Far; blobs body, eyes.
- From a finished sprite: character_from_image splits it, fills hidden areas, sets pivots and starter motions; check its magenta invented pixels and joint warnings.
- Loop: create_character or character_from_image, edit_character (starter motions, poses), view_character (contact sheets), fix, look again. Positions in whole art pixels, angles in degrees clockwise, times in frames; place feet with reach [dx, dy] (offset from rest; [0, 0] stays planted).
- Game code: \`entity.sprite.rig.equip('item', 'sword')\`, \`.on('hit', fn)\`, \`.point('armFront.hand')\`, walk at \`sprite.speedOf('walk')\` units/s; scenes can set \`sprite.equip\`.
- Facings (any sprite): when it faces a direction (\`sprite.direction = 'up'\` or \`sprite.face(x, y)\`), "walk" plays "walk@up" if the art has it (or its mirror source flipped), else "walk". Characters: settings.views (left: { mirror: "right" }), parts' views for what differs.
- Timing: "holds" per frame ([1, 3, 1, 2]: hold the wind-up, snap the hit), "spring" on tails, capes, hair (they follow through), "speed" (px/s) on walks; view_character facts warn about sliding feet, timid poses, loop jumps and even attacks.
- Mistakes: outlines baked into parts, pivots at part centres instead of joints, limbs drawn bent, frames too small, x/y where a rotation belongs.`

/**
 * Input schemas of the layered-character tools, shared by the agent tools
 * (main process, shown to the model) and the editor's RPC handlers (which
 * validate again). Descriptions are written for a model: units, defaults,
 * and an example where the shape is not obvious.
 */
import { z } from 'zod'
import { RIG_EASES, RIG_NAME_PATTERN, RIG_NORMALS, RIG_OUTLINES, RIG_PROPS, RIG_STYLES, RIG_VIEWS } from './format'
import { SPLIT_TEMPLATES } from './split'

const vec = z.tuple([z.number(), z.number()])
const name = z.string().regex(RIG_NAME_PATTERN, 'Names start with a letter and use letters, digits, _ or -.')
const hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)

export const characterPath = z.string().min(1).max(500).describe('Layered character file, e.g. "art/hero/hero.rig.json"')

export const sourceInput = z.union([
  z.string().min(1).max(500),
  z.strictObject({ image: z.string().min(1).max(500), rect: z.tuple([z.number().int(), z.number().int(), z.number().int().positive(), z.number().int().positive()]).optional(), pivot: vec.optional() }),
  z.strictObject({ sheet: z.string().min(1).max(500), frame: z.union([z.number().int().min(0), z.string().min(1)]), pivot: vec.optional() }),
]).describe('Image path relative to the character file, or { "image", "rect": [x, y, w, h] } for a rectangle of an image, or { "sheet": "x.sprite.json", "frame": 3 }. Object forms may carry their own "pivot" (a sword held by its grip).')

const chainInput = z.strictObject({
  count: z.number().int().min(2).max(48).describe('Segments, the part included'),
  spacing: z.number().min(0.5).max(256).optional().describe('Pixels from one joint to the next along the part (default: the picture\'s length less 1 px overlap; smooth rigs 85%)'),
  images: z.array(sourceInput).max(48).optional().describe('Pictures for segments 2, 3, ... (the last repeats): e.g. body segments of a snake whose part is the head'),
  tip: sourceInput.optional().describe('Picture of the last segment (a tail tip)'),
  taper: z.number().min(0.1).max(2).optional().describe('Size of the last segment vs the first (0.5 thins to half); for pixel art prefer images'),
  tipInFront: z.boolean().optional().describe('Draw the tip in front (default each segment is behind the one before)'),
  follow: z.union([z.literal(true), z.strictObject({ maxBend: z.number().min(5).max(90).optional(), straighten: z.number().min(0).max(1).optional() })]).optional().describe('Follow-the-leader: segments stay where they were and are dragged by the one before (snakes, worms, trailing scarves). maxBend degrees per joint (35); straighten 0 stays curved .. 1 snaps back (0.1)'),
  wave: z.union([z.literal(true), z.strictObject({ amplitude: z.number().min(0).max(60).optional(), length: z.number().min(1).max(48).optional(), speed: z.number().min(-10).max(10).optional() })]).optional().describe('Travelling wave: amplitude degrees per joint at the tip (15), length segments per wave (6), speed waves/s (1, negative runs tip to base). Looping animations repeat it a whole number of times'),
  hang: z.union([z.literal(true), z.strictObject({ gravity: z.number().min(0).max(3).optional(), stiffness: z.number().min(0).max(1).optional(), damping: z.number().min(0).max(1).optional() })]).optional().describe('Hangs and swings: gravity (1; 0 for top-down), stiffness 0 limp rope .. 1 keeps its drawn shape (0.3), damping (0.3). Reacts to the character\'s motion (sheets: the animation\'s speed)'),
})

const legsInput = z.strictObject({
  feet: z.array(name).min(1).max(16).describe('Lower leg parts whose end is the foot; each needs a parent (the upper leg) for the two-bone IK'),
  groups: z.array(z.union([z.literal(0), z.literal(1)])).max(16).optional().describe('Step group per foot (default alternating 0, 1, 0, 1). Spiders: left 1 & 3 with right 2 & 4 in one group'),
  stride: z.number().min(0.5).max(256).optional().describe('Pixels a foot may get from its rest spot before stepping (4)'),
  lift: z.number().min(0).max(128).optional().describe('Pixels a foot lifts while stepping (2)'),
  stepTime: z.number().min(0.03).max(2).optional().describe('Seconds per step (0.15)'),
  bob: z.number().min(0).max(64).optional().describe('Pixels the body bobs while stepping (1)'),
  ground: z.enum(['side', 'top']).optional().describe('side (default): side view, feet stand on the ground found below in the game; top: top-down, feet stay where they were put'),
  body: name.optional().describe('Part that bobs (default the root)'),
})

export const partInput = z.strictObject({
  name: name.describe('Part name. Conventional names make starter motions and shared animations work: torso (root), head, armBack, armFront, thighBack, shinBack, footBack, thighFront, shinFront, footFront, item; chains like scarfTail1, cape1, tail1, hair1'),
  parent: name.nullable().optional().describe('Parent part; null or omitted for the root (the body)'),
  image: sourceInput.optional(),
  pivot: vec.optional().describe('Joint in the part image (pixels from its top-left corner; [2.5, 1.5] is the centre of pixel (2, 1)). Default: image centre. Put it where the part turns: shoulder, hip, knee, neck'),
  at: vec.optional().describe('Rest position of the pivot relative to the parent\'s pivot (pixels, y down); for the root, relative to the origin (bottom centre of the frame by default). Default [0, 0]'),
  rotation: z.number().optional().describe('Rest rotation, degrees clockwise'),
  scale: vec.optional(),
  order: z.number().optional().describe('Draw order, higher in front (e.g. armBack 10, legs 20-26, torso 30, head 40, armFront 60)'),
  variants: z.record(name, sourceInput).optional().describe('Alternative images by name: { "blink": "head-blink.png", "sword": { "image": "sword.png", "pivot": [1.5, 8] } }'),
  variant: z.string().optional().describe('Variant shown at rest'),
  normalMap: sourceInput.optional(),
  points: z.record(name, vec).optional().describe('Named points in the part image that game code can ask for, e.g. { "tip": [1, 0] }; "end" also sets where IK puts the end of the part'),
  visible: z.boolean().optional(),
  outline: z.boolean().optional().describe('Takes part in the outline (default true; false for glows)'),
  views: z.partialRecord(z.enum(RIG_VIEWS), z.strictObject({
    image: sourceInput.optional(), pivot: vec.optional(), at: vec.optional(), rotation: z.number().optional(), scale: vec.optional(), order: z.number().optional(), visible: z.boolean().optional(), variants: z.record(name, sourceInput).optional(),
  })).optional().describe('How the part differs when the character faces a direction (top-down): { "up": { "image": "head-back.png" }, "right": { "image": "head-side.png", "at": [0, -7], "order": 5 } }. Only what differs; mirrored directions take the look of their source, then their own overrides (a sword kept in the right hand)'),
  spring: z.strictObject({
    stiffness: z.number().min(0.01).max(1).optional(), damping: z.number().min(0).max(1).optional(), gravity: z.number().min(-2).max(2).optional(), drag: z.number().min(0).max(10).optional(),
  }).optional().describe('Secondary motion: the part lags behind, overshoots and settles on its own (scarf, tail, cape, hair, ears). Stiffness 0.05 floppy .. 1 stiff (0.3), damping 0 keeps swinging .. 1 no overshoot (0.3), gravity pull down in px/frame² (0.1), drag: how much the animation speed blows it back (1). Keys on the part still set where it rests'),
  chain: chainInput.nullable().optional().describe('Make the part a chain of segments that moves by itself (tail, tentacle, snake body, scarf, rope of hair, worm): the part is segment 1, segments "<part>#2".."<part>#<count>" hang from its end. Draw ONE segment (joint at its start, body along the picture). Moves combine: follow (trails behind as the character moves, max bend per joint), wave (travelling wave, stronger at the tip), hang (gravity and swing). E.g. a tail { "count": 6, "hang": true, "wave": { "amplitude": 8 } }, a snake { "count": 10, "follow": true, "wave": { "amplitude": 12, "length": 5 } }. null removes it. Use instead of spring for anything longer than 2 parts'),
  flex: z.union([z.literal(true), z.strictObject({ soft: z.number().min(0.05).max(1).optional(), breathe: z.strictObject({ amount: z.number().min(0).max(0.2).optional(), speed: z.number().min(0.05).max(4).optional() }).optional() })]).nullable().optional()
    .describe('Smooth (painted) rigs only: the picture bends near its joint like a Spine mesh instead of hinging (upper arm + forearm, thigh + shin, torso, tail segments). Give it to both parts of a joint for the smoothest bend. soft: share of the part near the joint that curves (0.35); breathe { amount 0.02-0.06, speed breaths/s }: a torso or belly that breathes. Pixel rigs ignore it (pixel art stays rigid). null removes it'),
})

const partPoseValue = z.union([
  z.number().describe('rotation in degrees'),
  z.strictObject({
    x: z.number().optional(), y: z.number().optional(), rot: z.number().optional(), sx: z.number().optional(), sy: z.number().optional(),
    squash: z.number().min(-0.9).max(0.9).optional(), worldRot: z.number().optional(), reach: vec.optional(), bend: z.union([z.literal(1), z.literal(-1)]).optional(),
    variant: z.string().optional(), visible: z.boolean().optional(), order: z.number().optional(), tint: hex.optional(), opacity: z.number().min(0).max(1).optional(),
    flash: z.number().min(0).max(1).optional(), smear: z.number().min(-360).max(360).optional(),
  }),
])

export const animationInput = z.strictObject({
  fps: z.number().min(0.5).max(60).optional().describe('Frames per second (pixel art: idle 4-6, walk 8-10, run 12-14, attacks 14-16). Default 10'),
  frames: z.number().int().min(1).max(512).optional().describe('Length in frames; for loops the frame after the last wraps to 0. Default: last key + 1'),
  loop: z.boolean().optional(),
  ease: z.enum(RIG_EASES).optional().describe('Default easing between keys: step (hold, frame-by-frame), linear, smooth, in, out, inOut, back. Default smooth'),
  poses: z.array(z.strictObject({
    f: z.number().min(0).describe('Frame'),
    ease: z.enum(RIG_EASES).optional(),
    parts: z.record(z.string(), partPoseValue).describe('Part -> rotation (number) or properties: x, y (offset px), rot (deg, clockwise), squash, worldRot, reach ([dx, dy] IK target for the end of the part, offset from its rest position: feet [0, 0] stay planted), bend (1/-1), variant, visible, order, tint, opacity, flash (0..1 white), smear (deg of arc behind a fast swing)'),
  })).max(512).optional().describe('Key poses. Example: [{ "f": 0, "parts": { "armFront": -30, "torso": { "y": 1 }, "shinFront": { "reach": [3, 0] } } }]'),
  tracks: z.record(z.string(), z.partialRecord(z.enum(RIG_PROPS), z.array(z.array(z.unknown()).min(2).max(3)))).optional().describe('Per-part keys: { "head": { "rot": [[0, 0], [4, 5, "smooth"]] } }; each given track replaces that part property\'s track'),
  events: z.array(z.tuple([z.number().int().min(0), z.string().min(1).max(60)])).max(200).optional().describe('[[frame, "footstep"], [3, "hit"]]: game code hears them with entity.sprite.rig.on(name, fn)'),
  replace: z.boolean().optional().describe('Start this animation over instead of merging poses into it'),
  holds: z.array(z.number().int().min(1).max(30)).max(512).optional().describe('Uneven timing: how many ticks (1/fps) each frame is shown, e.g. attack [1, 3, 1, 2, 2]: hold the wind-up, snap through the strike. Default 1 each'),
  speed: z.number().min(0).max(2000).optional().describe('How fast the character moves while this plays, px/s (walk, run): springs trail behind, and checks warn when feet slide'),
  over: z.strictObject({ animation: name, parts: z.array(name).optional() }).optional().describe('Play this animation over another: its parts (default the ones it keys) replace those of the base, the rest keep the base running. E.g. an attack over "run" with parts armFront, item, head'),
})

const outlineInput = z.strictObject({
  mode: z.enum(RIG_OUTLINES).describe('character: one 1 px outline around the whole character (draw parts WITHOUT outlines); parts: each part outlined, no line at its joints; none: outlines are in the part images'),
  color: hex.optional(),
  inner: hex.optional().describe('parts mode: colour of outline drawn over other parts'),
  corners: z.boolean().optional().describe('character mode: also fill diagonal corners'),
})

export const rigEditInput = z.strictObject({
  settings: z.strictObject({
    name: z.string().max(200).optional(),
    size: z.tuple([z.number().int().min(1).max(512), z.number().int().min(1).max(512)]).optional().describe('Frame size in art pixels'),
    origin: vec.optional().describe('Point of the frame on the entity position (default bottom centre)'),
    pixelsPerUnit: z.number().positive().max(10000).optional(),
    style: z.enum(RIG_STYLES).optional(),
    outline: outlineInput.optional(),
    normals: z.enum(RIG_NORMALS).optional(),
    views: z.partialRecord(z.enum(RIG_VIEWS), z.strictObject({ mirror: z.enum(RIG_VIEWS).optional() })).optional().describe('Facing directions the character has (top-down): { "down": {}, "up": {}, "right": {}, "left": { "mirror": "right" } }. Mirrored ones are drawn flipped. Animations made for one direction are named "walk@up"; plain "walk" is used for the others'),
    defaultView: z.enum(RIG_VIEWS).optional().describe('Direction shown when the game sets none'),
    legs: legsInput.nullable().optional().describe('Legs that step by themselves (spider, crab, insect, quadruped): feet stay planted and step when too far from their rest spot, in alternating groups; the body bobs. Sheets show a steady gait at each animation\'s speed; in the game they react to the real motion and ground. Keyed reach on these feet is replaced. null removes'),
  }).optional(),
  addParts: z.array(partInput).max(100).optional(),
  updateParts: z.array(partInput.partial().extend({ name, rename: name.optional() })).max(100).optional().describe('Only the given fields change; "rename" renames the part everywhere (animations included)'),
  removeParts: z.array(name).max(100).optional().describe('Children move to the removed part\'s parent'),
  animations: z.record(name, animationInput).optional().describe('Create or change animations by name'),
  removeAnimations: z.array(name).max(100).optional(),
  renameAnimations: z.record(name, name).optional(),
  starterMotions: z.strictObject({
    names: z.array(z.string()).max(20).optional().describe('Which (default all of the character\'s body template): humanoid idle walk run jump fall land attack cast hurt; quadruped idle walk run; blob idle hop jump'),
    overwrite: z.boolean().optional().describe('Replace animations of the same names (default false keeps yours)'),
  }).optional().describe('Add well-made starter motions fitted to this character\'s proportions'),
  use: z.array(z.strictObject({ file: z.string().min(1).max(500), map: z.record(z.string(), name).optional(), offsetScale: z.number().min(0.05).max(20).optional(), only: z.array(z.string()).optional() })).max(20).optional().describe('Replace the shared animation sets this character uses (other .anims.json or .rig.json files)'),
})

export const rigToolSchemas = {
  /** rig.describe (the AI reaches it as view_character with facts: true). */
  describe_character: { character: characterPath },
  create_character: {
    path: characterPath,
    name: z.string().max(200).optional(),
    size: z.tuple([z.number().int().min(1).max(512), z.number().int().min(1).max(512)]).optional().describe('Frame size in art pixels; leave room around the character for swinging limbs (default 32 x 32)'),
    origin: vec.optional(),
    pixelsPerUnit: z.number().positive().max(10000).optional().describe('Default 16'),
    style: z.enum(RIG_STYLES).optional().describe('pixel (default): clean pixel rotation, whole-pixel placement; smooth: painted art'),
    outline: outlineInput.optional(),
    parts: z.array(partInput).min(1).max(100).optional(),
    example: z.enum(['snake', 'spider', 'jellyfish', 'painted']).optional().describe('Instead of parts: a ready-made self-moving creature (character-motion)'),
    starterMotions: z.union([z.boolean(), z.array(z.string()).max(20)]).optional().describe('true adds all starter motions of the body template (fitted to the parts), or a list of names'),
  },
  character_from_image: {
    image: z.string().min(1).max(500).describe('Project-relative path of one flat sprite (PNG), side view facing right, feet at the bottom'),
    path: characterPath.optional().describe('Where to write the character (default next to the image: <name>.rig.json, parts in <name>-parts/)'),
    template: z.enum(SPLIT_TEMPLATES).optional().describe('Body template: humanoid (default), quadruped, blob'),
    regions: z.record(name, z.array(z.tuple([z.number().int(), z.number().int(), z.number().int().positive(), z.number().int().positive()])).max(50)).optional()
      .describe('Correct the split: part -> rectangles [x, y, w, h] of the sprite that belong to it (override the guesses). New names become parts under the root'),
    overlap: z.number().int().min(0).max(8).optional().describe('Pixels each part is continued under its neighbour at joints (default 2)'),
    pixelsPerUnit: z.number().positive().max(10000).optional(),
    starterMotions: z.union([z.boolean(), z.array(z.string()).max(20)]).optional().describe('Default true: all starter motions of the template'),
  },
  edit_character: { character: characterPath, edit: rigEditInput },
  copy_animations: {
    from: z.string().min(1).max(500).describe('Character (.rig.json) or animation set (.anims.json) to take animations from'),
    to: characterPath,
    animations: z.array(z.string()).max(100).optional().describe('Which (default all)'),
    map: z.record(z.string(), name).optional().describe('Part names of the source -> this character\'s, where they differ'),
    offsetScale: z.number().min(0.05).max(20).optional().describe('Scales position offsets and IK reach (e.g. 2 for a character twice as tall). Rotations carry over unchanged'),
    link: z.boolean().optional().describe('true: reference the source file (later changes there apply here too); false (default): copy the animations into this character'),
  },
  view_character: {
    character: characterPath,
    animations: z.array(z.string()).max(12).optional().describe('Animations to show (default all, up to 6), one contact sheet each, frames labelled with their number and events'),
    scale: z.number().int().min(1).max(16).optional().describe('Screen pixels per art pixel'),
    onion: z.boolean().optional().describe('Previous frame in blue under each frame'),
    bones: z.boolean().optional().describe('Pivots (red), bones (yellow) and points (cyan) drawn over'),
    equip: z.record(z.string(), z.string()).optional().describe('Part -> variant to show while rendering, e.g. { "item": "sword" }'),
    gear: z.record(z.string(), z.string()).optional().describe('Slot -> game data item worn, e.g. { "head": "armor/iron-helmet" }'),
    parts: z.boolean().optional().describe('Also the parts sheet and exploded rest pose'),
  },
}

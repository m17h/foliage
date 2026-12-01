/** Joints (renderer/src/joints, shared/joint): hinges, ropes, sliders and welds between objects; chains and rope bridges. */
import { registerHowTos, type HowTo } from '../howto'

export const JOINT_HOWTOS: HowTo[] = [
  {
    id: 'physics.joint',
    group: 'things',
    title: 'Joints',
    sentence: 'Hold an object to another, or to a point in the world, with a hinge, rope, slider, spring, ball joint or weld: swinging doors, pendulums, hanging lamps, see-saws, drawbridges.',
    where: 'Inspector › Add › Joint, then its Joint settings; drag its points in the view',
    asks: ['swinging door', 'make the door swing', 'hinge', 'pendulum', 'hanging lamp', 'wrecking ball', 'see-saw', 'seesaw', 'drawbridge', 'trap door', 'sliding door', 'connect two objects', 'attach with a rope', 'swing on a rope', 'chain physics'],
    keywords: 'joint hinge rope slider spring ball weld constraint revolute prismatic pivot swing dangle connect attach motor limits',
    ask: 'Make the selected door swing on a hinge along its left edge, opening up to 100 degrees one way, with a gentle spring that closes it again.',
    since: '2026-11-30',
  },
  {
    id: 'world.rope-bridge',
    group: 'world',
    title: 'Rope bridge',
    sentence: 'A bridge of hanging planks that sways and sags as characters cross it, ready to stretch across a gap.',
    where: 'Add › More › Rope bridge',
    asks: ['rope bridge', 'wobbly bridge', 'hanging bridge', 'suspension bridge', 'bridge that sways', 'plank bridge'],
    keywords: 'bridge planks rope sway sag joints',
    make: { add: 'rope-bridge' },
    ask: 'Put a rope bridge across the gap between the two cliffs, with planks that sway when the player walks over it.',
    since: '2026-11-30',
  },
  {
    id: 'world.chain',
    group: 'things',
    title: 'Chain',
    sentence: 'A hanging chain of linked pieces that swings and settles; hang a lamp, a cage or a wrecking ball from it.',
    where: 'Add › More › Chain',
    asks: ['hanging chain', 'chain', 'swinging chain', 'rope with links', 'hang something from a chain', 'wrecking ball on a chain'],
    keywords: 'chain links rope hang dangle swing joints',
    make: { add: 'chain' },
    ask: 'Hang a lantern from the ceiling on a short chain so it swings when something bumps it.',
    since: '2026-11-30',
  },
]

registerHowTos(JOINT_HOWTOS)

/** Sequences (renderer/src/sequences): a small timeline for doors, camera moves, light changes and cutscenes. */
import { registerHowTos, type HowTo } from '../howto'

export const SEQUENCE_HOWTOS: HowTo[] = [
  {
    id: 'world.sequence',
    group: 'things',
    title: 'Sequences',
    sentence: 'A short timeline for a scene moment: a door swinging open with a creak, the camera sweeping to the boss, a light flickering on. Move things in the view and press Key; drag the keys to retime it.',
    where: 'Add › More › Sequence (it opens in the Sequence tab under the view); its card says when it plays, links “Play” it',
    asks: ['make a cutscene', 'open the door with the camera looking', 'camera fly through', 'animate a door opening', 'timeline', 'keyframe animation', 'boss intro', 'light flicker', 'bridge lowering', 'retime the cutscene', 'skip cutscene'],
    keywords: 'sequence timeline keyframe keys cutscene cinematic camera move door bridge light flicker animate retime intro',
    make: { add: 'sequence' },
    ask: 'Make a short sequence: when the lever is pulled, the camera cuts to the gate, the gate opens with a creak, and the camera comes back. Hold the player still while it plays.',
    preview: { kind: 'drawn', id: 'sequence' },
    since: '2026-11-30',
  },
]

registerHowTos(SEQUENCE_HOWTOS)

/** Paths (renderer/src/paths): routes drawn in the world that platforms and enemies follow. */
import { registerHowTos, type HowTo } from '../howto'

export const PATH_HOWTOS: HowTo[] = [
  {
    id: 'world.path',
    group: 'things',
    title: 'Paths',
    sentence: 'Draw a route in the world and drag its points: moving platforms ride along it and enemies patrol it.',
    where: 'Add › More › Path, then a Moving platform’s “Follows path” or an enemy’s “Patrols along”',
    asks: ['make the platform follow a path', 'patrol route', 'enemy patrol path', 'move along a curve', 'moving platform in a circle', 'waypoints', 'rail', 'make the platform go up and over'],
    keywords: 'path route waypoints rail spline curve track loop patrol follow',
    make: { add: 'path' },
    ask: 'Add a path for the moving platform to follow, a gentle curve up and over the gap, and make the platform ride along it.',
    preview: { kind: 'drawn', id: 'path' },
    since: '2026-11-30',
  },
]

registerHowTos(PATH_HOWTOS)

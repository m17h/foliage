/** 3D navigation (runtime/nav): where enemies and companions can walk, shown over the game. */
import { registerHowTos, type HowTo } from '../howto'

export const NAVIGATION_HOWTOS: HowTo[] = [
  {
    id: 'play.walkable',
    title: 'Where characters can walk',
    sentence: 'In 3D, enemies and companions find their own way round walls and each other; see the ground they can walk, and where each is headed, drawn over the game.',
    where: 'Play menu › Show walkable area (while playing)',
    modes: ['3d'],
    asks: ['enemy can\'t reach me', 'enemy is stuck', 'enemies bunch up', 'enemies get stuck on walls', 'why won\'t the enemy follow me', 'show the navmesh', 'path finding', 'companion gets lost'],
    keywords: 'navmesh navigation walkable pathfinding path finding crowd avoidance stuck reach route ai',
    make: { command: 'play.walkable' },
    ask: 'Play the game and show me where the enemies can walk; if one can\'t reach me somewhere, tell me why and fix it.',
    since: '2026-11-30',
  },
]

registerHowTos(NAVIGATION_HOWTOS)

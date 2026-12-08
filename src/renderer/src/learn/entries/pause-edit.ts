/**
 * Changing things while you play (BUILD-PLAN 4g, play/edit): pause the game,
 * click anything and change it; Look around with your own camera; Start here.
 * "Make it" starts the game when needed and pauses it (the opener
 * "pause-edit" is registered by play/edit/opener.ts).
 */
import { registerHowTos, type HowTo } from '../howto'

export const PAUSE_EDIT_HOWTOS: HowTo[] = [
  {
    id: 'play.pauseEdit',
    group: 'play',
    title: 'Change things while you play',
    sentence: 'Pause the game, click anything and move, turn, resize or restyle it; your changes are kept and the game goes on from there.',
    where: 'Play, then Pause (F6), then click anything in the game',
    asks: [
      'pause and change',
      'change things while playing',
      'edit while playing',
      'fix something I saw while playing',
      'move something in the game',
      'click on something in the game',
      'the menu button is too big',
      'look around while paused',
      'free camera while paused',
      'start here',
      'make this its start position',
      'what made this',
      'where does this come from',
    ],
    keywords: 'pause paused edit live tweak freeze inspect gizmo handles free camera fly spawned',
    make: { open: 'pause-edit' },
    ask: 'I paused the game: what can I change by hand right now, and what would you change about what is on screen?',
    preview: { kind: 'drawn', id: 'pause' },
    since: '2026-12-08',
    tour: [
      { target: '[data-testid=pause-bar]', say: 'The game is paused. Click anything in it to change it: move, turn and resize it with the handles, or change it in the inspector.' },
      { target: '[data-testid=pause-look]', say: 'Look around with your own camera (right-drag, wheel; C goes back to the game view).' },
      { target: '[data-testid=pause-continue]', say: 'Continue playing (F6). What you changed is kept in the scene.' },
    ],
  },
]

registerHowTos(PAUSE_EDIT_HOWTOS)

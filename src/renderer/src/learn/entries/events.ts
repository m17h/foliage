/** The event trace (panels/console/EventsView.tsx): what happened between objects while playing, and why something didn't. */
import { registerHowTos, type HowTo } from '../howto'

export const EVENT_HOWTOS: HowTo[] = [
  {
    id: 'place.events',
    title: 'Why didn’t it happen?',
    sentence: 'See what happened between objects while playing (a lever pulled, a door told to open) and, when something didn’t happen, the reason in plain words.',
    where: 'Console › Events (while playing, and after you stop); each link on a behavior card also says how it went',
    asks: [
      'why didn’t the door open',
      'why didn’t the gate open',
      'why doesn’t my lever work',
      'the switch does nothing',
      'link not working',
      'what happened',
      'nothing happens when i pull the lever',
      'debug events',
      'event log',
      'which events fired',
    ],
    keywords: 'events trace log debug link links why happened fired signal trigger switch door lever failed',
    make: { open: 'console-events' },
    ask: 'In the last Play run, what happened between the objects, and did any link not work? Explain why and fix it.',
    since: '2026-11-30',
  },
]

registerHowTos(EVENT_HOWTOS)

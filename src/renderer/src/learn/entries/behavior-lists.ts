/** Lists and tables on behavior cards (wave lists, loot tables, dialogue lines): a help topic for Find. */
import { registerHowTos, type HowTo } from '../howto'

export const BEHAVIOR_LIST_HOWTOS: HowTo[] = [
  {
    id: 'place.behavior-lists',
    title: 'Lists and tables on cards',
    sentence: 'Some settings hold several things, like enemy waves, a loot table or lines of dialogue: add, remove, duplicate and drag rows to change them by hand.',
    where: 'Select an object › Inspector › its card › the list’s + and each row’s ⋯ menu',
    asks: ['enemy waves', 'loot table', 'edit the waves', 'change what it drops', 'add a line of dialogue', 'reorder the list', 'shop items', 'drop table'],
    keywords: 'list table rows array waves loot drops dialogue lines',
    ask: 'Turn the repeated settings of the selected object’s behavior into a list I can edit on its card (for example its enemy waves or what it drops).',
    preview: { kind: 'drawn', id: 'behaviors' },
    since: '2026-11-30',
  },
]

registerHowTos(BEHAVIOR_LIST_HOWTOS)

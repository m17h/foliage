/** The code view (panels/code): reading the game's code in the app, read only. */
import { registerHowTos, type HowTo } from '../howto'

export const CODE_HOWTOS: HowTo[] = [
  {
    id: 'place.code',
    title: 'See the game’s code',
    sentence: 'Read any code or text file of your game, colored and searchable, as the AI writes it; ask the AI about any lines, or open them in your own editor.',
    where: 'Assets › double-click a code file, or a behavior card’s … › View code',
    asks: [
      'see the code',
      'show me the code',
      'where is the code',
      'read the script',
      'open the script',
      'what did the ai write',
      'how does this behavior work',
      'open in vs code',
      'open in my editor',
      'edit the code myself',
    ],
    keywords: 'code script source file typescript javascript view read editor vscode',
    make: { open: 'code-view' },
    ask: 'Walk me through the code of the selected object’s behaviors in plain words: what each part does and which settings change it.',
    since: '2026-11-30',
  },
  {
    id: 'place.code-mistakes',
    title: 'Possible mistakes in the code',
    sentence: 'After each change to the game’s code, the Console lists likely mistakes (a misspelled name, a wrong value) with the line they are on. The game still runs; click the line to see it, or ask the AI to fix it.',
    where: 'Console › “Possible mistake in the code”',
    asks: [
      'type error',
      'type errors',
      'typescript error',
      'mistake in the code',
      'is my code correct',
      'check my code',
      'code warnings',
      'misspelled name in the code',
    ],
    keywords: 'type check typescript error warning mistake code console line wrong name typo',
    make: { open: 'console-messages' },
    ask: 'Check the game’s code for type errors and fix the real mistakes.',
    since: '2026-11-30',
  },
]

registerHowTos(CODE_HOWTOS)

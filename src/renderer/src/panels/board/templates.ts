/** Starting points offered on an empty Plan screen. Each makes a small board that shows how boards work. */
import { createBoard, type BoardCard, type BoardDoc } from '@shared/board'
import { autoLayout } from '@shared/board-layout'

export type StarterId = 'story' | 'quest' | 'systems'

export interface Starter {
  id: StarterId
  title: string
  description: string
}

export const STARTERS: readonly Starter[] = [
  { id: 'story', title: 'Story outline', description: 'The big moments of your story, in order.' },
  { id: 'quest', title: 'Quest', description: 'Steps of a quest, with a choice that splits the way.' },
  { id: 'systems', title: 'Game systems', description: 'The parts that make the game work.' },
]

const card = (id: string, title: string, text: string, extra: Partial<BoardCard> = {}): BoardCard => ({ id, title, text, status: 'idea', ...extra })

export function starterBoard(id: StarterId): BoardDoc {
  const doc = createBoard(STARTERS.find((s) => s.id === id)!.title)
  if (id === 'story') {
    doc.cards = [
      card('opening', 'Opening', 'Where are we and who is the player? What do they see first?', { kind: 'story' }),
      card('call', 'Something goes wrong', 'The moment that pulls the player into the adventure.', { kind: 'story' }),
      card('journey', 'The journey', 'Places the player goes and what they learn on the way.', { kind: 'story' }),
      card('turn', 'Turning point', 'A surprise that changes what the player wants.', { kind: 'story' }),
      card('climax', 'Final challenge', 'The hardest moment: everything the player learned is needed here.', { kind: 'story' }),
      card('ending', 'Ending', 'What changed? What does the player see last?', { kind: 'story' }),
    ]
    doc.arrows = [
      { from: 'opening', to: 'call' },
      { from: 'call', to: 'journey' },
      { from: 'journey', to: 'turn' },
      { from: 'turn', to: 'climax' },
      { from: 'climax', to: 'ending' },
    ]
  } else if (id === 'quest') {
    doc.cards = [
      card('get-quest', 'Get the quest', 'Who asks for help, and what do they want?', { kind: 'quest' }),
      card('travel', 'Find the place', 'How does the player know where to go?', { kind: 'quest' }),
      card('fight', 'Fight the guard', 'A short fight; the guard drops the key.', { kind: 'quest' }),
      card('sneak', 'Sneak past', 'Stay out of the guard’s sight to reach the door.', { kind: 'quest' }),
      card('reward', 'Get the reward', 'What does the player get, and what opens up next?', { kind: 'quest' }),
    ]
    doc.arrows = [
      { from: 'get-quest', to: 'travel' },
      { from: 'travel', to: 'fight', label: 'if the player chooses to fight' },
      { from: 'travel', to: 'sneak', label: 'otherwise' },
      { from: 'fight', to: 'reward' },
      { from: 'sneak', to: 'reward' },
    ]
  } else {
    doc.cards = [
      card('movement', 'Moving around', 'Run, jump, and how it should feel.', { kind: 'system' }),
      card('camera', 'Camera', 'What the player sees and how it follows them.', { kind: 'system' }),
      card('health', 'Health and damage', 'What hurts the player, and how they heal.', { kind: 'system' }),
      card('game-over', 'Game over and retry', 'What happens when health runs out.', { kind: 'system' }),
      card('score', 'Score and goals', 'What the player collects and how they win.', { kind: 'system' }),
      card('menus', 'Menus and pause', 'Start screen, pause menu, settings.', { kind: 'system' }),
    ]
    doc.arrows = [{ from: 'health', to: 'game-over', label: 'when health reaches zero' }]
  }
  doc.layout.cards = autoLayout(doc)
  return doc
}

/** Pointing at things for the AI (tags/, docs/design/2026-12-21-tags.md). */
import { registerHowTos, type HowTo } from '../howto'

export const TAG_HOWTOS: HowTo[] = [
  {
    id: 'ai.point',
    title: 'Show the AI what you mean',
    sentence: 'Point at a thing instead of describing it: an object, a button, an image or a spot goes into your message by name, and the AI gets exactly that one with a picture.',
    where: 'Point at something, by the message box (F8), also while the game runs',
    asks: [
      'point at something',
      'show the ai what i mean',
      'tag an object',
      'tag for ai',
      'mention an object in the chat',
      'the ai changes the wrong thing',
      'put it here',
      'make this look like that',
      'send a picture to the ai',
      'drag something into the chat',
    ],
    keywords: 'tag point mention @ chat message reference this that here ai claude codex picture',
    make: { command: 'agent.point' },
    ask: 'I want to point at things in my game while I write to you. How does it work, and what do you get when I do?',
    since: '2026-12-21',
  },
]

registerHowTos(TAG_HOWTOS)

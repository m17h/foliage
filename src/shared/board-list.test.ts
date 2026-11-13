import { describe, expect, it } from 'vitest'
import { listToChain, parseCardList } from './board-list'

const titles = (text: string) => listToChain(parseCardList(text)!)

describe('lists to cards', () => {
  it('reads the owner’s one-line intro with #1 -> #2 markers', () => {
    const chain = titles('#1 fades into scene -> #2 player character escapes castle -> #3 fades out and back in to reveal castle disappeared -> #4 player gets control of character')
    expect(chain.cards.map((c) => c.title)).toEqual([
      'fades into scene',
      'player character escapes castle',
      'fades out and back in to reveal castle disappeared',
      'player gets control of character',
    ])
    expect(chain.arrows).toEqual([{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }])
  })

  it('reads "1. a 2. b 3. c" and "a -> b"', () => {
    expect(titles('1. Wake up 2. Find the sword 3. Leave the village').cards.map((c) => c.title)).toEqual(['Wake up', 'Find the sword', 'Leave the village'])
    expect(titles('Wake up → Leave').cards.map((c) => c.title)).toEqual(['Wake up', 'Leave'])
  })

  it('makes indented items branches with conditions that join the next step', () => {
    const chain = titles(`1. Fade into the scene
2. Player escapes the castle
   - if the player has the key: through the gate
   - otherwise: climbs the wall
3. Fade out and back in: the castle is gone
4. Player gets control`)
    expect(chain.cards.map((c) => c.title)).toEqual([
      'Fade into the scene',
      'Player escapes the castle',
      'through the gate',
      'climbs the wall',
      'Fade out and back in: the castle is gone',
      'Player gets control',
    ])
    expect(chain.arrows).toEqual([
      { from: 0, to: 1 },
      { from: 1, to: 2, label: 'if the player has the key' },
      { from: 1, to: 3, label: 'otherwise' },
      { from: 2, to: 4 },
      { from: 3, to: 4 },
      { from: 4, to: 5 },
    ])
  })

  it('keeps unmarked continuation lines as card text', () => {
    const items = parseCardList(`- Opening
  Black screen, birdsong.
- The village`)!
    expect(items[0]).toMatchObject({ title: 'Opening', text: 'Black screen, birdsong.' })
    expect(items).toHaveLength(2)
  })

  it('leaves ordinary text alone', () => {
    expect(parseCardList('The player escapes the castle')).toBeNull()
    expect(parseCardList('Act 2. The castle')).toBeNull()
    expect(parseCardList('')).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { answerQuestion, questionWords, sectionsOf } from './reference-search'
import { referenceAnswer, referenceFor, referenceSections, referenceTool, topicsInOneAnswer } from './reference-tool'

describe('engine_reference answers plain questions', () => {
  it('splits topics into headed sections, bold first words included', () => {
    const s = sectionsOf('t', '## A\nintro text long enough to count as a section at all\n\n### B\nmore text that is long enough to be kept as a section')
    expect(s.map((x) => x.heading)).toEqual(['A', 'B'])
    expect(sectionsOf('t', '## Requests\nheading text that is long enough here\n\n**An enemy.** Patroller chases the player around the level')[1]!.heading).toBe('An enemy.')
    expect(questionWords('How do I make a top-down character attack?')).toEqual(expect.arrayContaining(['topdown', 'character', 'attack', 'primary']))
  })

  const cases: [string, RegExp][] = [
    ['how do I make a top-down character attack?', /gameplay|characters|making/],
    ['add an enemy that chases me', /making > An enemy|gameplay|characters/],
    ['make it rain', /effects|look/],
    ['how do I add footstep sounds', /sound/],
    ['how do I scatter trees around a house', /objects|making|terrain/],
    ['pixel art from a 3D model in 8 directions', /pixel-art-from-3d|bake-settings|making/],
    ['a slider for grass density', /sliders/],
  ]
  for (const [question, where] of cases) {
    it(`answers "${question}" with the right section`, () => {
      const hits = answerQuestion(question, referenceSections())
      expect(hits.length).toBeGreaterThan(0)
      expect(`${hits[0]!.topic} > ${hits[0]!.heading}`).toMatch(where)
      expect(hits.reduce((n, h) => n + h.text.length, 0)).toBeLessThan(12_000)
    })
  }

  // Claude Code moves an answer of about 60,000 characters to a file, which the agent then reads a second time.
  it('answers with the topics that fit and names the rest', async () => {
    const { parts, later } = topicsInOneAnswer(['code', 'gameplay', 'effects', 'characters'])
    expect(parts).toHaveLength(3)
    expect(later).toEqual(['characters'])
    expect(topicsInOneAnswer(['kit2d'], 100)).toMatchObject({ later: [] })
    const answer = await referenceTool().handler({ topics: ['code', 'gameplay', 'effects', 'characters'], question: undefined }, {})
    expect(JSON.stringify(answer)).toContain('Not in this answer, which was getting long: characters.')
  })

  it('says what exists when nothing matches', () => {
    expect(referenceAnswer('zzzz qqqq')).toContain('Topics:')
  })

  it('sends a topic once per call, retaining ranked headings and other matching sections', async () => {
    const question = 'how do I add footstep sounds'
    const tool = referenceTool()
    const read = async (topics: string[]) => {
      const result = await tool.handler({ topics, question }, {})
      const item = result.content[0]!
      if (item.type !== 'text') throw new Error('Expected a reference answer')
      return item.text
    }
    const text = await read(['sound', 'sound'])
    expect(text).toEqual(await read(['sound']))
    expect(text).toContain(referenceFor('sound')!)
    for (const hit of answerQuestion(question, referenceSections())) {
      expect(text).toContain(`[${hit.topic} > ${hit.heading}]`)
      expect(text.split(hit.text)).toHaveLength(2)
    }
    expect(text.length).toBeLessThan(referenceFor('sound')!.length + referenceAnswer(question).length)
  })
})

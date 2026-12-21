import { describe, expect, it } from 'vitest'
import { MAX_TAGS, fitFacts, parseTags, tagPictures, withoutPictures, type AgentTag } from '@shared/agent-tags'
import { draftText, draftToken, outsideTags, plainText, tagKey, tagLabel, tagSpans, textParts, usedTags, withDraft } from './tokens'

const tag = (label: string, extra: Partial<AgentTag> = {}): AgentTag => ({ id: `t-${label}`, label, kind: 'object', ref: { id: label }, facts: {}, ...extra })
const crate = tag('Crate')
const crate3 = tag('Crate 3')
const file = tag('hero-2.png')

describe('tags inside a message being written', () => {
  const draft = `Make ${draftToken('Crate 3')} like ${draftToken('hero-2.png')} now`

  it('are found in order, and sent as plain names in brackets', () => {
    expect(tagSpans(draft, [file, crate, crate3]).map((s) => s.tag.label)).toEqual(['Crate 3', 'hero-2.png'])
    expect(usedTags(`${draft}${draftToken('Crate 3')}`, [file, crate3])).toEqual([crate3, file])
    expect(plainText(draft)).toBe('Make [Crate 3] like [hero-2.png] now')
    expect(draftText(plainText(draft), [crate3, file])).toBe(draft)
  })

  it('brackets a person types are only words', () => {
    expect(tagSpans('put [Crate 3] in list[0]', [crate3])).toEqual([])
    expect(plainText('list[0] = [x]')).toBe('list[0] = [x]')
  })

  it('keep on one line: no plain space or break inside', () => {
    expect(draftToken('Crate 3')).not.toMatch(/[ \n-]/)
  })

  it('get short names that are never the same twice in a message', () => {
    expect(tagLabel('Crate', [])).toBe('Crate')
    expect(tagLabel('Crate', ['Crate'])).toBe('Crate (2)')
    expect(tagLabel('Crate', ['Crate', 'Crate (2)'])).toBe('Crate (3)')
    expect(tagLabel('a [b]\n c', [])).toBe('a (b) c')
    expect(tagLabel('  ', [])).toBe('this')
    expect([...tagLabel('x'.repeat(80), [])].length).toBe(28)
  })

  it('are one character to the keyboard', () => {
    const [span] = tagSpans(draft, [crate3])
    const caret = (at: number) => ({ start: at, end: at })
    expect(tagKey('Backspace', false, caret(span!.end), [span!])).toEqual({ remove: [span!.start, span!.end] })
    expect(tagKey('Delete', false, caret(span!.start), [span!])).toEqual({ remove: [span!.start, span!.end] })
    expect(tagKey('Backspace', false, caret(span!.end + 1), [span!])).toBeNull()
    expect(tagKey('ArrowLeft', false, caret(span!.end), [span!])).toEqual({ select: [span!.start, span!.start] })
    expect(tagKey('ArrowRight', true, { start: 2, end: span!.start }, [span!])).toEqual({ select: [2, span!.end] })
    expect(outsideTags(span!.start + 1, span!.start + 1, [span!])).toEqual([span!.start, span!.start])
    expect(outsideTags(0, span!.start + 3, [span!])).toEqual([0, span!.end])
    expect(outsideTags(0, 2, [span!])).toBeNull()
  })

  it('split a sent message into words and tags', () => {
    expect(textParts('Make [Crate 3] big, [Crate] too', [crate, crate3]).map((p) => p.tag?.label ?? p.text)).toEqual(['Make ', 'Crate 3', ' big, ', 'Crate', ' too'])
    expect(textParts('plain', undefined)).toEqual([{ text: 'plain' }])
  })

  it('a waiting message comes back on top of the draft; the same name for two things is told apart', () => {
    const other = tag('Crate', { id: 'other', ref: { id: 'second' } })
    const { text, tags } = withDraft({ text: 'Paint [Crate]', tags: [crate] }, `Move ${draftToken('Crate')}`, [other])
    expect(plainText(text)).toBe('Paint [Crate (2)]\n\nMove [Crate]')
    expect(usedTags(text, tags).map((t) => t.ref.id)).toEqual(['Crate', 'second'])
    expect(withDraft({ text: 'hello' }, '', []).text).toBe('hello')
  })
})

describe('the shared format', () => {
  const picture = { mimeType: 'image/jpeg' as const, base64: 'abc', width: 4, height: 4 }

  it('reads back only what is a tag', () => {
    expect(parseTags('nope')).toEqual([])
    expect(parseTags([{ id: 1 }, null, { ...crate, picture: { mimeType: 'text/html', base64: 'x' } }, crate])).toEqual([crate])
    expect(parseTags([{ ...crate, picture: { ...picture, marked: true } }])[0]!.picture).toEqual({ ...picture, marked: true })
    expect(parseTags(Array.from({ length: 50 }, (_, i) => tag(`n${i}`)))).toHaveLength(MAX_TAGS)
  })

  it('sends a few pictures, and keeps none with the conversation', () => {
    const many = Array.from({ length: 9 }, (_, i) => tag(`n${i}`, { picture }))
    expect(tagPictures(many).map((p) => p.label)).toEqual(['n0', 'n1', 'n2', 'n3', 'n4', 'n5'])
    expect(withoutPictures(many)[0]).toEqual(tag('n0'))
  })

  it('cuts facts that are too long, the longest first', () => {
    const facts = fitFacts({ id: 'a', code: 'x'.repeat(9000), list: Array.from({ length: 10 }, (_, i) => i) }, 1000)
    expect(JSON.stringify(facts).length).toBeLessThanOrEqual(1000)
    expect(facts.id).toBe('a')
    expect(facts.code).toMatch(/… \(cut\)$/)
  })
})

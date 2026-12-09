import { describe, expect, it } from 'vitest'
import { builtinEffectInfos, CATEGORY_LABELS } from '@shared/effects/library'
import { familyCards, groupCards, MINE_GROUP, pickerRows, playFilter, PROJECT_GROUP, rankEffects, searchScore, type PickerItem } from './picker-model'

const builtins = (): PickerItem[] => builtinEffectInfos().map((e) => ({ ref: e.ref, name: e.name, description: e.description, category: e.category, tags: e.tags, family: e.family, once: !e.loop, group: CATEGORY_LABELS[e.category] }))

const item = (over: Partial<PickerItem> & Pick<PickerItem, 'ref' | 'name'>): PickerItem => ({ description: '', category: 'other', tags: [], family: null, once: false, group: PROJECT_GROUP, ...over })

describe('effect picker search', () => {
  it('finds effects by name, tag, kind and about text, best match first', () => {
    const all = builtins()
    expect(rankEffects(all, 'campfire')[0]!.ref).toBe('builtin:campfire')
    // A tag: "coin" is no name, "pickup" is a tag of several; the loot beam and the sparkle say it.
    const pickup = rankEffects(all, 'pickup').map((i) => i.ref)
    expect(pickup).toContain('builtin:loot-beam')
    expect(pickup).toContain('builtin:magic-sparkle')
    // A kind.
    expect(rankEffects(all, 'water').map((i) => i.ref)).toEqual(expect.arrayContaining(['builtin:fountain', 'builtin:bubbles', 'builtin:water-splash']))
    // About text only (forges are in the sparks' description and tags).
    expect(rankEffects(all, 'forge')[0]!.ref).toBe('builtin:sparks')
    // Every word must match somewhere.
    expect(rankEffects(all, 'water zzz')).toEqual([])
    // A name beats a tag beats the about text.
    const list = [item({ ref: 'a', name: 'Glow ring', description: 'a ring of fire' }), item({ ref: 'b', name: 'Ember', tags: ['fire'] }), item({ ref: 'c', name: 'Fire', tags: [] })]
    expect(rankEffects(list, 'fire').map((i) => i.ref)).toEqual(['c', 'b', 'a'])
    // Word starts count more than letters inside a word.
    expect(searchScore(item({ ref: 'x', name: 'Firework' }), 'fire')).toBeGreaterThan(searchScore(item({ ref: 'y', name: 'Campfire' }), 'fire'))
  })

  it('matches words from their start: "hit" finds hits, not "white" steam', () => {
    const all = builtins()
    const hit = rankEffects(all, 'hit').map((i) => i.name)
    expect(hit.length).toBeGreaterThan(0)
    expect(hit).not.toContain('Steam')
    for (const found of rankEffects(all, 'hit')) expect(`${found.name} ${found.tags.join(' ')} ${found.description} ${found.family ?? ''}`.toLowerCase()).toMatch(/(^|[^a-z0-9])hit/)
    // A piece inside a word still finds a name, after every word-start match.
    const list = [item({ ref: 'a', name: 'Fireball' }), item({ ref: 'b', name: 'Ball lightning' }), item({ ref: 'c', name: 'Glow', description: 'a white ball of light' })]
    expect(rankEffects(list, 'ball').map((i) => i.ref)).toEqual(['b', 'c', 'a'])
    expect(rankEffects([item({ ref: 'd', name: 'Steam', description: 'white puffs' })], 'hit')).toEqual([])
  })

  it('an empty search keeps every effect in its order', () => {
    const all = builtins()
    expect(rankEffects(all, '  ')).toEqual(all)
  })

  it('filters what repeats and what plays once (an effect not read yet shows in both)', () => {
    const list = [item({ ref: 'loop', name: 'A', once: false }), item({ ref: 'once', name: 'B', once: true }), item({ ref: 'unknown', name: 'C', once: null })]
    expect(playFilter(list, 'loops').map((i) => i.ref)).toEqual(['loop', 'unknown'])
    expect(playFilter(list, 'once').map((i) => i.ref)).toEqual(['once', 'unknown'])
    expect(playFilter(list, 'all')).toHaveLength(3)
  })
})

describe('effect picker cards and groups', () => {
  it('shows versions of one effect as one card, in its group', () => {
    const list = [
      item({ ref: 'fb', name: 'Fireball', family: 'fireball' }),
      item({ ref: 'x', name: 'Other' }),
      item({ ref: 'fb-big', name: 'Big fireball', family: 'Fireball' }),
      item({ ref: 'fb-mine', name: 'My fireball', family: 'fireball', group: MINE_GROUP }),
    ]
    const cards = familyCards(list)
    expect(cards.map((c) => c.lead.ref)).toEqual(['fb', 'x', 'fb-mine'])
    expect(cards[0]!.versions.map((v) => v.ref)).toEqual(['fb', 'fb-big'])
    // Browsing, the plain version leads wherever it is listed; search results lead with the best match.
    const reordered = [list[2]!, list[0]!]
    expect(familyCards(reordered)[0]!.lead.ref).toBe('fb')
    expect(familyCards(reordered, true)[0]!.lead.ref).toBe('fb-big')
    const unnamed = [item({ ref: 'l', name: 'Large spark', family: 'zap' }), item({ ref: 's', name: 'Spark', family: 'zap' })]
    expect(familyCards(unnamed)[0]!.versions.map((v) => v.ref)).toEqual(['s', 'l'])
  })

  it('puts the person’s own effects first, then the built-ins by kind, Other last, and unknown groups before Other', () => {
    const list = [...builtins(), item({ ref: 'own', name: 'Mine' }), item({ ref: 'm', name: 'Kept', group: MINE_GROUP }), item({ ref: 'shared', name: 'Shared', group: 'Shared with me' }), item({ ref: 'o', name: 'Odd', group: CATEGORY_LABELS.other })]
    const groups = groupCards(list).map((g) => g.group)
    expect(groups.slice(0, 2)).toEqual([PROJECT_GROUP, MINE_GROUP])
    expect(groups.slice(2, 8)).toEqual(['Fire', 'Smoke', 'Water', 'Magic', 'Nature', 'Impacts'])
    expect(groups.slice(-2)).toEqual(['Shared with me', 'Other'])
  })

  it('lays groups out as rows for the virtual list, for any width', () => {
    const groups = groupCards([...builtins(), ...Array.from({ length: 300 }, (_, i) => item({ ref: `p${i}`, name: `Effect ${i}` }))])
    for (const columns of [1, 4, 7]) {
      const rows = pickerRows(groups, columns)
      const cards = rows.flatMap((r) => (r.kind === 'cards' ? r.cards : []))
      expect(cards).toHaveLength(groups.reduce((n, g) => n + g.cards.length, 0))
      expect(rows.filter((r) => r.kind === 'header')).toHaveLength(groups.length)
      for (const r of rows) if (r.kind === 'cards') expect(r.cards.length).toBeLessThanOrEqual(columns)
      expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
    }
  })
})

describe('effect picker ranking ties', () => {
  it('a name starting with the word comes first', () => {
    const list = [item({ ref: 'b', name: 'Blood hit' }), item({ ref: 'h', name: 'Hit spark' })]
    expect(rankEffects(list, 'hit').map((i) => i.ref)).toEqual(['h', 'b'])
  })
})

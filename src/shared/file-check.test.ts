import { describe, expect, it } from 'vitest'
import { checkProjectFile, droppedFields, projectFileKind } from './file-check'

describe('checking project files as the editor reads them', () => {
  it('knows the kinds by name and leaves other files alone', () => {
    expect(projectFileKind('scenes/main.scene.json')).toBe('scene')
    expect(projectFileKind('sliders.json')).toBe('sliders file')
    expect(projectFileKind('assets/sliders.json')).toBeNull()
    expect(projectFileKind('assets/objects/crate.object.json')).toBe('reusable object')
    expect(projectFileKind('behaviors/Player.ts')).toBeNull()
    expect(checkProjectFile('README.md', 'anything')).toBeNull()
  })

  it('names the file, the field and what is allowed, and where to read more', () => {
    const scene = checkProjectFile('scenes/main.scene.json', JSON.stringify({ format: 'foliage.scene', version: 1, name: 'Main', entities: [{ id: 'a', components: { light: { kind: 'sun' } } }] }))
    expect(scene).toContain('scenes/main.scene.json is not a valid scene')
    expect(scene).toContain('entities.0.components.light.kind')
    expect(scene).toContain('"directional"')
    const material = checkProjectFile('assets/stone.material.json', JSON.stringify({ base: 'stonee' }))
    expect(material).toContain('base')
    expect(material).toContain('engine_reference("materials")')
    expect(checkProjectFile('scenes/main.scene.json', '{"entities": [}')).toContain('Invalid JSON')
  })

  it('says which fields were ignored when the file is read anyway', () => {
    const doc = { format: 'foliage.scene', version: 1, name: 'Main', mode: '2d', layers: [{ id: 'bg', depth: 'far' }], entities: [] }
    expect(checkProjectFile('scenes/main.scene.json', JSON.stringify(doc))).toContain('ignored: layers.0.depth')
    expect(checkProjectFile('scenes/main.scene.json', JSON.stringify({ ...doc, layers: [{ id: 'bg' }] }))).toBeNull()
    expect(droppedFields({ a: 1, b: { c: 2, d: 3 }, e: [{ f: 1 }] }, { a: 1, b: { c: 2 }, e: [{}] })).toEqual(['b.d', 'e.0.f'])
  })

  it('checks UI documents, and says when a write lost what the user set by hand', () => {
    expect(projectFileKind('ui/shop.ui.json')).toBe('UI document (screen)')
    const doc = { format: 'foliage.ui', version: 1, name: 'Shop', nodes: [{ id: 'buy', type: 'button', text: 'Buy', place: { at: 'top', x: 2, y: 0, size: 1 } }], hand: { buy: ['text', 'place'] } }
    const bad = checkProjectFile('ui/shop.ui.json', JSON.stringify({ ...doc, nodes: [{ id: 'buy', type: 'button', text: '{fetch(1)}' }] }))
    expect(bad).toContain('ui/shop.ui.json is not a valid UI document (screen)')
    expect(bad).toContain('engine_reference("ui")')
    expect(checkProjectFile('ui/shop.ui.json', JSON.stringify({ ...doc, nodes: [{ ...doc.nodes[0], wobble: 3 }] }))).toContain('ignored: nodes.0.wobble')
    const before = JSON.stringify(doc)
    const lost = checkProjectFile('ui/shop.ui.json', JSON.stringify({ ...doc, nodes: [{ ...doc.nodes[0], text: 'Purchase' }], hand: undefined }), before)
    expect(lost).toContain('set these by hand')
    expect(lost).toContain('buy.text')
    expect(checkProjectFile('ui/shop.ui.json', before, before)).toBeNull()
  })

  it('says when a write to an effect lost what the user set by hand', () => {
    const doc = { format: 'foliage.effect', version: 1, name: 'Fire', emitters: [{ name: 'flames', rate: 60 }, { name: 'smoke', rate: 4 }], hand: { flames: ['rate'] } }
    const before = JSON.stringify(doc)
    // Unrelated changes keeping the hand-set value and its mark: no complaint.
    expect(checkProjectFile('effects/fire.effect.json', JSON.stringify({ ...doc, emitters: [doc.emitters[0], { name: 'smoke', rate: 9 }] }), before)).toBeNull()
    const lost = checkProjectFile('effects/fire.effect.json', JSON.stringify({ ...doc, emitters: [{ name: 'flames', rate: 20 }, doc.emitters[1]], hand: undefined }), before)
    expect(lost).toContain('set these by hand')
    expect(lost).toContain('flames rate')
    // An old effect without a record is checked as before.
    expect(checkProjectFile('effects/fire.effect.json', JSON.stringify({ ...doc, hand: undefined }), JSON.stringify({ ...doc, hand: undefined }))).toBeNull()
  })

  it('checks the hand-set style of a UI document key by key', () => {
    const doc = { format: 'foliage.ui', version: 1, name: 'Shop', nodes: [{ id: 'buy', type: 'button', text: 'Buy', style: { textSize: 1.4 } }], hand: { buy: ['style.textSize'] } }
    const before = JSON.stringify(doc)
    // Another key of the style changed: fine.
    expect(checkProjectFile('ui/shop.ui.json', JSON.stringify({ ...doc, nodes: [{ ...doc.nodes[0], style: { textSize: 1.4, accentColor: '#22aa44' } }] }), before)).toBeNull()
    // The hand-set key changed: named exactly.
    expect(checkProjectFile('ui/shop.ui.json', JSON.stringify({ ...doc, nodes: [{ ...doc.nodes[0], style: { textSize: 1 } }] }), before)).toContain('buy.style.textSize')
  })

  it('asks for a real name for songs and sounds, and keeps what the user set by hand in a song', () => {
    const song = { format: 'foliage.song', version: 1, name: 'Mill road', tempo: 96, hand: ['tempo'], tracks: [{ name: 'Harp', instrument: 'silken-harp', parts: [{ kind: 'melody', notes: 'C4:4' }] }] }
    const before = JSON.stringify(song)
    expect(checkProjectFile('music/mill.song.json', before, before)).toBeNull()
    expect(checkProjectFile('music/mill.song.json', JSON.stringify({ ...song, name: 'Theme 2' }), before)).toContain('generic name')
    expect(checkProjectFile('music/mill.song.json', JSON.stringify({ ...song, tempo: 120 }), before)).toContain('tempo (96)')
    expect(checkProjectFile('music/mill.song.json', JSON.stringify({ ...song, key: 'H' }))).toMatch(/not a valid song.*engine_reference\("music"\)/s)
    expect(checkProjectFile('sounds/a.sound.json', JSON.stringify({ format: 'foliage.sound', version: 1, name: 'Sound 1', layers: [{ source: { type: 'noise' } }] }))).toContain('Sounds page')
  })
})

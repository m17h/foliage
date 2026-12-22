import { describe, expect, it } from 'vitest'
import { readCorpus } from './collect'
import { measureWebUpload, WebChecks } from './web-checks'

const files = (...paths: string[]) => paths.map((path) => ({ path, size: 10 }))

describe('web export diagnostics', () => {
  it('checks the complete unpacked site at itch.io limits, counting files and Unicode path characters', () => {
    const entries = [
      { name: 'project/', size: 0 },
      { name: 'project/' + '🌾'.repeat(232), size: 200_000_000 },
      { name: 'engine/chunk.js', size: 200_000_000 },
      { name: 'game.js', size: 100_000_000 },
      ...Array.from({ length: 997 }, (_, i) => ({ name: 'project/' + i, size: 0 })),
    ]
    expect(measureWebUpload(entries)).toEqual({ bytes: 500_000_000, notes: [] })
    entries.push({ name: 'project/' + 'a'.repeat(229) + '.wav', size: 200_000_001 })
    const { bytes, notes } = measureWebUpload(entries)
    expect(bytes).toBe(700_000_001)
    expect(notes).toHaveLength(4)
    const report = notes.join(' ')
    expect(report).toContain('1001 files')
    expect(report).toContain('241')
    expect(report).toContain('500 MB')
    expect(report).toContain('200 MB')
    expect(report).toContain('.wav')
  })

  it('checks scene and relative sprite paths against the case-sensitive web build', () => {
    const checks = new WebChecks([])
    checks.visit('main.scene.json', JSON.stringify({ entities: [
      { components: { tilemap: { file: 'world.tilemap.json' }, sprite: { image: 'builtin:kit/grass' } } },
      { components: { sprite: { image: 'art/hero.sprite.json' }, model: { file: 'mount.glb' } } },
    ] }))
    checks.visit('art/hero.sprite.json', JSON.stringify({ format: 'foliage.sprite', image: 'hero.png', normalMap: '../normal.png' }))
    const present = files('main.scene.json', 'world.tilemap.json', 'art/hero.sprite.json', 'mount.glb', 'normal.png', 'art/Hero.png')
    expect(checks.notes(present).join(' ')).toContain('“art/hero.png” in art/hero.sprite.json')
    expect(checks.notes([...present, ...files('art/hero.png')])).toEqual([])
    expect(checks.notes(files('main.scene.json', 'art/hero.sprite.json')).join(' ')).toContain('4 referenced files')
    expect(checks.notes(present).join(' ')).toContain('use “art/Hero.png”')
    expect(checks.notes(files('main.scene.json', 'world.tilemap.json', 'art/hero.sprite.json', 'art/hero.png', 'normal.png')).join(' ')).toContain('“mount.glb” in main.scene.json')
    expect(checks.notes([])).toEqual([])
  })

  it('checks local model buffers and textures without fetching or printing external URLs', () => {
    const checks = new WebChecks([])
    checks.visit('models/cart.gltf', JSON.stringify({
      buffers: [{ uri: 'data:application/octet-stream;base64,AAAA' }, { uri: 'mesh%200.bin' }],
      images: [{ uri: '../paint/body.png' }, { uri: 'https://example.com/secret.jpg?token=abc' }, { bufferView: 1 }],
    }))
    const notes = checks.notes(files('models/cart.gltf', 'models/mesh 0.bin')).join(' ')
    expect(notes).toContain('1 referenced file')
    expect(notes).toContain('“paint/body.png” in models/cart.gltf')
    expect(notes).toContain('outside the project')
    expect(notes).not.toMatch(/secret|token|AAAA/)
  })

  it('uses actual map, tileset, terrain, rig, effect, material and sound file conventions', () => {
    const checks = new WebChecks([])
    const docs = {
      'maps/walk.tilemap.json': { terrains: [{ source: 'art/water.tileset.json#pond' }], tiles: ['builtin/grass', 'art/shore.png/5'] },
      'art/water.tileset.json': { image: 'water.png' },
      'maps/other.tileset.json': { image: 'art/other.png' },
      'models/player.motion.json': { libraries: ['moves.glb', 'pack:walk/clip.glb'] },
      'maps/land.terrain.json': { layers: [{ material: 'grass' }, { material: 'art/sand.png' }], scatter: [{ source: 'tree' }, { source: 'tree.glb' }] },
      'art/climber.rig.json': { parts: [{ name: 'arm', image: 'arm.png', variants: { winter: { sheet: 'sleeve.sprite.json', frame: 1 } } }], use: ['../walk.anims.json'] },
      'art/sleeve.sprite.json': { image: './atlas.png' },
      'a.effect.json': { emitters: [{ render: { picture: { file: 'art/sleeve.sprite.json' } } }], sound: 'sound/a.sound.json' },
      'sound/a.sound.json': { files: ['sound/step.wav'] },
      'art/floor.material.json': { map: 'art/sand.png', normalMap: 'art/N.png', layers: [{ material: 'builtin:rust' }] },
    }
    for (const [path, doc] of Object.entries(docs)) checks.visit(path, JSON.stringify(doc))
    const included = files(...Object.keys(docs), 'art/arm.png', 'art/other.png', 'art/sand.png', 'tree.glb', 'moves.glb', 'art/shore.png', 'walk.anims.json', 'art/N.png')
    const notes = checks.notes(included).join(' ')
    expect(notes).toContain('3 referenced files')
    expect(notes).toContain('“art/water.png” in art/water.tileset.json')
    expect(notes).toContain('“art/atlas.png” in art/sleeve.sprite.json')
    expect(notes).toContain('“sound/step.wav” in sound/a.sound.json')
    expect(checks.notes([...included, ...files('art/water.png', 'art/atlas.png', 'sound/step.wav')])).toEqual([])
    expect(checks.notes(files('art/climber.rig.json')).join(' ')).toContain('art/sleeve.sprite.json')
    expect(checks.notes(files('models/player.motion.json')).join(' ')).toContain('moves.glb')
    expect(checks.notes(files('a.effect.json')).join(' ')).toContain('sound/a.sound.json')
    expect(checks.notes(files('art/floor.material.json')).join(' ')).toContain('art/N.png')
  })

  it('checks scene music, replaced sounds and the music code plays', () => {
    const checks = new WebChecks(['code/main.ts'])
    checks.visit('a.scene.json', JSON.stringify({ entities: [], environment: { sound: { music: 'music/town.song.json' } } }))
    checks.visit('sounds/sounds.json', JSON.stringify({ swaps: { 'builtin:coin': { to: 'assets/sounds/mine.wav' }, 'builtin:hurt': { to: 'builtin:hit' } } }))
    checks.visit('code/main.ts', 'game.music.sting("music/win.song.json")')
    expect(checks.notes(files('a.scene.json', 'sounds/sounds.json')).join(' ')).toMatch(/missing 3 referenced files.*town\.song\.json.*mine\.wav.*win\.song\.json/)
  })

  it('checks linked objects, masks and sound, deduplicating references from included owners only', () => {
    const checks = new WebChecks([])
    const entities = [{ components: {
      mesh: { material: 'builtin:rock' }, sprite: { stack: [{ image: 'coat.png' }] },
      surface: { paint: { file: 'mask.png' } }, sound: { sound: 'tap.wav' },
      copyOf: { file: 'crate.object.json' }, behaviors: [{ file: 'anything.js', params: { image: 'unknown.png' } }],
    } }]
    for (const owner of ['build/old.scene.json', 'main.scene.json', 'crate.object.json']) checks.visit(owner, JSON.stringify({ entities }))
    const notes = checks.notes(files('main.scene.json', 'crate.object.json')).join(' ')
    expect(notes).toContain('3 referenced files')
    expect(notes).toContain('“mask.png” in main.scene.json')
    expect(notes).toContain('“tap.wav”')
    expect(notes).toContain('“coat.png”')
    expect(notes).not.toMatch(/build\/old|unknown\.png/)
  })

  it('checks UI actions, nested images and fonts, treating templates as dynamic', () => {
    const checks = new WebChecks([])
    checks.visit('ui/main.ui.json', JSON.stringify({
      format: 'foliage.ui', version: 1, name: 'Main', layer: 'screen', style: { fontFile: 'heading.woff' },
      nodes: [{ type: 'panel', id: 'menu', children: [
        { type: 'image', id: 'logo', image: 'art/logo.png' },
        { type: 'image', id: 'dynamic', image: 'art/{data.name}.png' },
        { type: 'button', id: 'open', text: 'Open', action: { do: 'open', screen: 'shop' } },
        { type: 'button', id: 'go', text: 'Go', action: { do: 'scene', path: 'scenes/grove' } },
      ] }],
    }))
    const notes = checks.notes(files('ui/main.ui.json', 'heading.woff')).join(' ')
    expect(notes).toContain('3 referenced files')
    expect(notes).toContain('art/logo.png')
    expect(notes).toContain('ui/shop.ui.json')
    expect(notes).toContain('scenes/grove.scene.json')
    expect(notes).toContain('depend on the running game')
    expect(notes).not.toContain('{data.name}')
  })

  it('uses syntax and the bundle input list, without executing code or guessing values', () => {
    const checks = new WebChecks(['behaviors/Start.ts'])
    checks.visit('behaviors/Unused.ts', 'game.url("unused.png")')
    checks.visit('behaviors/Start.ts', [
      'throw new Error("never run")',
      '// game.url("comment.png")',
      'const text: string = "game.url(escaped)"',
      'other.url("other.png")',
      'game.url("art/head.png")',
      'game.url(`art/${who}.png`)',
      'game.loadScene(`start.scene.json`)',
      'game.screens.open("main")',
      'game.sound.play("coin")',
      'game.sound.play("tap.sound.json")',
      'game.music.play("music/first.ogg")',
    ].join('\n'))
    const notes = checks.notes(files('start.scene.json', 'ui/main.ui.json')).join(' ')
    expect(notes).toContain('“art/head.png” in behaviors/Start.ts')
    expect(notes).toContain('“tap.sound.json” in behaviors/Start.ts')
    expect(notes).toContain('“music/first.ogg” in behaviors/Start.ts')
    expect(notes).not.toContain('coin')
    expect(notes).toContain('depend on the running game')
    expect(notes).not.toMatch(/unused|comment|other\.png|escaped|\$\{who\}/)
  })

  it('checks a file named by a setting in the scene, not as a path that depends on the running game', () => {
    const checks = new WebChecks(['behaviors/Prize.ts'])
    checks.visit('behaviors/Prize.ts', 'const picture = game.url(params.picture)')
    const prize = (picture: string) => ({ components: { behaviors: { Prize: { picture, text: 'red and/or blue' } } } })
    checks.visit('main.scene.json', JSON.stringify({ entities: [prize('art/cup.png'), prize('art/gone.png')] }))
    const notes = checks.notes(files('main.scene.json', 'art/cup.png')).join(' ')
    expect(notes).toContain('1 referenced file.')
    expect(notes).toContain('“art/gone.png” in main.scene.json')
    expect(notes).not.toContain('depend on the running game')
  })

  it('makes incomplete checks visible without reading beyond corpus limits or failing the export', async () => {
    const checks = new WebChecks([])
    const input = [{ path: 'huge.gltf', size: 8_500_000, absolute: 'not-read' }]
    expect(await readCorpus(input, [], checks)).toBe('')
    checks.visit('invalid.sound.json', '{')
    checks.visit('bad.tilemap.json', '{"tiles":[null]}')
    checks.visit('captions.json', '{')
    const notes = checks.notes([...input, ...files('invalid.sound.json', 'captions.json', 'bad.tilemap.json')]).join(' ')
    expect(notes).toContain('could not check')
    expect(notes).toContain('huge.gltf')
    expect(notes).toContain('bad.tilemap.json')
    expect(notes).toContain('invalid.sound.json')
    expect(notes).not.toContain('captions.json')
  })

  it('advises about the largest shipped files, capped at three examples', () => {
    const checks = new WebChecks([])
    const items = [15, 16, 17, 18, 19].map((n) => ({ path: n + '.wav', size: n * 1024 * 1024 }))
    expect(checks.notes(items)).toEqual([expect.stringContaining('19.wav (19.0 MiB), 18.wav (18.0 MiB), 17.wav (17.0 MiB)')])
    expect(checks.notes(items.slice(0, 1))).toEqual([])
  })
})

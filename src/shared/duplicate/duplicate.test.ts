import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkProjectFile } from '../file-check'
import { mapJsonStrings, mapStrings } from './json-text'
import { DuplicatePlan, numberedStems, renameBehavior, type CopyOptions } from './plan'
import { assetKind, isMadeOf, sharesAssets, splitAssetPath } from './rules'

type Files = Record<string, string>

const json = (value: unknown) => JSON.stringify(value, null, 2)

function planFor(files: Files): DuplicatePlan {
  let n = 0
  return new DuplicatePlan({ paths: Object.keys(files), readText: async (p) => files[p] ?? null, newObjectId: () => `obj_new${++n}` })
}

/** Runs a plan on files in memory. Checks what always holds: nothing is written over. */
async function made(files: Files, plan: DuplicatePlan): Promise<Files> {
  const out: Files = {}
  const taken = new Set(Object.keys(files).map((p) => p.toLowerCase()))
  for (const file of await plan.files()) {
    expect(taken.has(file.path.toLowerCase()), `${file.path} is written over`).toBe(false)
    taken.add(file.path.toLowerCase())
    out[file.path] = file.text ?? files[file.from]!
  }
  return out
}

async function duplicate(files: Files, path: string, options?: CopyOptions) {
  const plan = planFor(files)
  const copy = await plan.copy(path, options)
  return { copy, files: await made(files, plan), plan }
}

const names = (files: Files) => Object.keys(files).sort()
const pixel = (stem: string, extra: object = {}) => json({ format: 'foliage.pixel', version: 1, size: [8, 8], export: { enabled: true, image: `${stem}.png`, sheet: `${stem}.sprite.json`, normalMap: `${stem}_n.png` }, ...extra })
const sheet = (stem: string, normal = false) => json({ format: 'foliage.sprite', version: 1, image: `${stem}.png`, ...(normal ? { normalMap: `${stem}_n.png` } : {}) })

describe('changing strings in JSON text', () => {
  it('replaces only the values asked for and keeps every other character', () => {
    const text = '{\n  "a": "x",  "list": [1, "x", {"b":"q\\"x\\\\"}], "x": true,\n  "n": -1.5e3 }\n'
    expect(mapJsonStrings(text, (v, path) => (v === 'x' && path[0] === 'list' ? 'y"z' : undefined))).toBe(text.replace('[1, "x"', '[1, "y\\"z"'))
    expect(mapJsonStrings(text, () => undefined)).toBe(text)
    const seen: string[] = []
    mapJsonStrings(text, (v, path) => void seen.push(`${path.join('.')}=${v}`))
    expect(seen).toEqual(['a=x', 'list.1=x', 'list.2.b=q"x\\'])
    expect(() => mapJsonStrings('{ "a": ', () => undefined)).toThrow()
  })

  it('keeps the same value in memory when nothing changes', () => {
    const value = { a: ['x', { b: null }], c: 2 }
    expect(mapStrings(value, () => undefined)).toBe(value)
    expect(mapStrings(value, (v) => `${v}!`)).toEqual({ a: ['x!', { b: null }], c: 2 })
  })
})

describe('names of copies', () => {
  const first = (stem: string, kind: Parameters<typeof numberedStems>[1] = 'image') => numberedStems(stem, kind).next().value
  it('follows the way the original is written', () => {
    expect(first('bat')).toBe('bat-2')
    expect(first('Bat')).toBe('Bat 2')
    expect(first('cave bat')).toBe('cave bat 2')
    expect(first('cave_bat')).toBe('cave_bat_2')
    expect(first('bat-2')).toBe('bat-3')
    expect(first('Bat 9')).toBe('Bat 10')
    expect(first('tiles16')).toBe('tiles16-2')
    expect(first('Gem', 'code')).toBe('Gem2')
    expect(first('Gem2', 'code')).toBe('Gem3')
  })
  it('splits names at the ending that says what a file is', () => {
    expect(splitAssetPath('art/bat.pixel.json')).toEqual({ folder: 'art', stem: 'bat', ending: '.pixel.json' })
    expect(splitAssetPath('a/b.c.wav')).toEqual({ folder: 'a', stem: 'b.c', ending: '.wav' })
    expect(splitAssetPath('m/sword.blender.py').ending).toBe('.blender.py')
  })
})

describe('pictures', () => {
  const files: Files = {
    'art/bat.pixel.json': pixel('bat', { references: [{ image: 'sketch.png' }], scripts: [{ uses: ['art/leaf.paint.js'] }] }),
    'art/bat.png': 'PNG',
    'art/bat_n.png': 'NORMAL',
    'art/bat.sprite.json': sheet('bat', true),
    'art/sketch.png': 'SKETCH',
    'art/leaf.paint.js': '//',
  }

  it('copies pixel art with everything it exports, from any of its files', async () => {
    for (const path of ['art/bat.pixel.json', 'art/bat.png', 'art/bat.sprite.json', 'art/bat_n.png']) {
      const result = await duplicate(files, path)
      expect(result.copy).toBe(path.replace('bat', 'bat-2'))
      expect(names(result.files)).toEqual(['art/bat-2.pixel.json', 'art/bat-2.png', 'art/bat-2.sprite.json', 'art/bat-2_n.png'])
      const doc = JSON.parse(result.files['art/bat-2.pixel.json']!)
      expect(doc.export).toMatchObject({ image: 'bat-2.png', sheet: 'bat-2.sprite.json', normalMap: 'bat-2_n.png' })
      // Reference pictures stay shared.
      expect(doc.references[0].image).toBe('sketch.png')
      expect(JSON.parse(result.files['art/bat-2.sprite.json']!)).toMatchObject({ image: 'bat-2.png', normalMap: 'bat-2_n.png' })
    }
  })

  it('never lets a copy that was not exported yet write over the original', async () => {
    const { files: out } = await duplicate({ 'art/bat.pixel.json': pixel('bat') }, 'art/bat.pixel.json')
    expect(names(out)).toEqual(['art/bat-2.pixel.json'])
    expect(JSON.parse(out['art/bat-2.pixel.json']!).export.image).toBe('bat-2.png')
  })

  it('takes a name that is free for every file of the copy', async () => {
    const { copy } = await duplicate({ ...files, 'art/bat-2.png': 'taken', 'art/BAT-3.sprite.json': sheet('x') }, 'art/bat.pixel.json')
    expect(copy).toBe('art/bat-4.pixel.json')
  })

  it('copies an image with its sheet, and a sheet with its image though another sheet uses it', async () => {
    const plain: Files = { 'a/gem.png': 'G', 'a/gem.sprite.json': sheet('gem'), 'a/gem-big.sprite.json': sheet('gem') }
    expect(names((await duplicate(plain, 'a/gem.png')).files)).toEqual(['a/gem-2.png', 'a/gem-2.sprite.json'])
    const big = await duplicate(plain, 'a/gem-big.sprite.json')
    expect(big.copy).toBe('a/gem-big-2.sprite.json')
    expect(big.files).toHaveProperty([`a/${JSON.parse(big.files[big.copy]!).image}`], 'G')
    expect(JSON.parse(big.files[big.copy]!).image).not.toBe('gem.png')
  })

  it('uses a typed name exactly as typed', async () => {
    const { copy, files: out } = await duplicate(files, 'art/bat.pixel.json', { rename: { from: 'bat', to: 'Ice Bat' }, literal: true })
    expect(copy).toBe('art/Ice Bat.pixel.json')
    expect(JSON.parse(out['art/Ice Bat.sprite.json']!).image).toBe('Ice Bat.png')
  })
})

describe('characters, models and bakes', () => {
  it('copies every part of a layered character, keeping them together', async () => {
    const rig = (folder: string) =>
      json({
        format: 'foliage.rig',
        version: 1,
        name: 'Hero',
        parts: [
          { name: 'arm', image: `${folder}arm.png`, variants: { fist: { image: `${folder}fist.png` } } },
          { name: 'head', image: `${folder}head.png`, views: { up: { image: `${folder}head-up.png` } } },
        ],
        use: [{ file: 'walks.anims.json' }],
      })
    const parts = (folder: string): Files => ({
      [`c/${folder}arm.png`]: 'A',
      [`c/${folder}arm.pixel.json`]: json({ format: 'foliage.pixel', export: { image: 'arm.png', sheet: 'arm.sprite.json', normalMap: null, imageOnly: true } }),
      [`c/${folder}fist.png`]: 'F',
      [`c/${folder}head.png`]: 'H',
      [`c/${folder}head-up.png`]: 'U',
    })
    for (const folder of ['hero/', 'parts/', '']) {
      const { copy, files: out } = await duplicate({ 'c/hero.rig.json': rig(folder), 'c/walks.anims.json': '{}', ...parts(folder) }, 'c/hero.rig.json')
      expect(copy).toBe('c/hero-2.rig.json')
      expect(names(out)).toEqual(['c/hero-2.rig.json', 'c/hero-2/arm.pixel.json', 'c/hero-2/arm.png', 'c/hero-2/fist.png', 'c/hero-2/head-up.png', 'c/hero-2/head.png'])
      const doc = JSON.parse(out['c/hero-2.rig.json']!)
      expect(doc.name).toBe('Hero 2')
      expect(doc.parts[0]).toMatchObject({ image: 'hero-2/arm.png', variants: { fist: { image: 'hero-2/fist.png' } } })
      expect(doc.parts[1].views.up.image).toBe('hero-2/head-up.png')
      expect(doc.use[0].file).toBe('walks.anims.json')
    }
  })

  it('copies a bake with its outputs and its model, and the model with what makes it', async () => {
    const files: Files = {
      'm/bat.glb': 'GLB',
      'm/bat.motion.json': json({ libraries: ['assets/motion/pack.glb'] }),
      'm/bat.animator.json': json({ clips: {} }),
      'm/bat.blender.py': 'foliage.export_glb("m/bat.glb")\nfoliage.save_blend("bat.blend")\n# acrobat.glb\n',
      'assets/motion/pack.glb': 'PACK',
      'm/bat-side.bake.json': json({ format: 'foliage.bake', version: 1, model: 'bat.glb', style: '/look.pixelstyle.json', outputs: { image: 'bat-side.png', normalMap: 'bat-side.normal.png', sheet: 'bat-side.sprite.json' } }),
      'm/bat-side.png': 'P',
      'm/bat-side.normal.png': 'N',
      'm/bat-side.sprite.json': json({ format: 'foliage.sprite', image: 'bat-side.png', normalMap: 'bat-side.normal.png' }),
      'look.pixelstyle.json': json({ palette: 'db32' }),
    }
    const { copy, files: out } = await duplicate(files, 'm/bat-side.sprite.json', { rename: { from: 'Bat', to: 'Ice bat' } })
    expect(copy).toBe('m/ice-bat-side.sprite.json')
    expect(names(out)).toEqual(
      ['m/ice-bat-side.bake.json', 'm/ice-bat-side.normal.png', 'm/ice-bat-side.png', 'm/ice-bat-side.sprite.json', 'm/ice-bat.animator.json', 'm/ice-bat.blender.py', 'm/ice-bat.glb', 'm/ice-bat.motion.json'].sort(),
    )
    expect(JSON.parse(out['m/ice-bat-side.bake.json']!)).toMatchObject({
      model: 'ice-bat.glb',
      style: '/look.pixelstyle.json',
      outputs: { image: 'ice-bat-side.png', normalMap: 'ice-bat-side.normal.png', sheet: 'ice-bat-side.sprite.json' },
    })
    expect(out['m/ice-bat.blender.py']).toContain('export_glb("m/ice-bat.glb")')
    expect(out['m/ice-bat.blender.py']).toContain('# acrobat.glb')
    // Animation packs stay shared.
    expect(JSON.parse(out['m/ice-bat.motion.json']!).libraries).toEqual(['assets/motion/pack.glb'])
  })

  it('keeps a built-in model of a bake', async () => {
    const { files: out } = await duplicate({ 'a/hero.bake.json': json({ model: 'builtin:hero' }) }, 'a/hero.bake.json')
    expect(JSON.parse(out['a/hero-2.bake.json']!).model).toBe('builtin:hero')
  })

  it('copies the buffers and textures of a .gltf', async () => {
    const files: Files = { 'm/my tree.gltf': json({ buffers: [{ uri: 'my%20tree.bin' }], images: [{ uri: 'bark.png' }, { uri: 'data:image/png;base64,AA' }] }), 'm/my tree.bin': 'B', 'm/bark.png': 'I' }
    const { files: out } = await duplicate(files, 'm/my tree.gltf')
    expect(names(out)).toEqual(['m/bark-2.png', 'm/my tree 2.bin', 'm/my tree 2.gltf'])
    expect(JSON.parse(out['m/my tree 2.gltf']!)).toEqual({ buffers: [{ uri: 'my%20tree%202.bin' }], images: [{ uri: 'bark-2.png' }, { uri: 'data:image/png;base64,AA' }] })
  })
})

describe('materials, effects and sounds', () => {
  it('copies textures but not the materials used as layers', async () => {
    const files: Files = {
      'mat/wall.material.json': json({ map: 'tex/brick.png', normalMap: 'tex/brick_n.png', layers: [{ id: 'm', material: 'mat/moss.material.json' }] }),
      'mat/moss.material.json': json({ map: 'tex/moss.png' }),
      'tex/brick.png': '1',
      'tex/brick_n.png': '2',
      'tex/moss.png': '3',
    }
    const { files: out } = await duplicate(files, 'mat/wall.material.json')
    expect(names(out)).toEqual(['mat/wall-2.material.json', 'tex/brick-2.png', 'tex/brick_n_2.png'])
    expect(JSON.parse(out['mat/wall-2.material.json']!)).toMatchObject({ map: 'tex/brick-2.png', layers: [{ material: 'mat/moss.material.json' }] })
  })

  it('copies the pictures and the sound recipe of an effect, not its palette or recordings', async () => {
    const files: Files = {
      'effects/burst.effect.json': json({
        format: 'foliage.effect',
        version: 1,
        name: 'Gold burst',
        emitters: [{ name: 'coins', render: { picture: { file: 'effects/burst/coin.pixel.json' } } }],
        pixel: { palette: 'art/style.pixelstyle.json' },
        sound: 'sounds/ting.sound.json',
      }),
      'effects/burst/coin.pixel.json': pixel('coin'),
      'effects/burst/coin.png': 'C',
      'art/style.pixelstyle.json': '{}',
      'sounds/ting.sound.json': json({ name: 'Ting', files: ['sounds/ting.wav'] }),
      'sounds/ting.wav': 'W',
    }
    const { files: out } = await duplicate(files, 'effects/burst.effect.json')
    expect(names(out)).toEqual(['effects/burst-2.effect.json', 'effects/burst-2/coin.pixel.json', 'effects/burst-2/coin.png', 'sounds/ting-2.sound.json'])
    const doc = JSON.parse(out['effects/burst-2.effect.json']!)
    expect(doc).toMatchObject({ name: 'Gold burst 2', pixel: { palette: 'art/style.pixelstyle.json' }, sound: 'sounds/ting-2.sound.json' })
    expect(doc.emitters[0].render.picture.file).toBe('effects/burst-2/coin.pixel.json')
    expect(JSON.parse(out['sounds/ting-2.sound.json']!).files).toEqual(['sounds/ting.wav'])
    // The code a sound or a song is made by: the copy can be reworked without changing the original.
    const made: Files = { 'sounds/ting.sound.json': json({ name: 'Ting', code: 'sounds/ting.js' }), 'sounds/ting.js': 'export default 1', 'music/sea.song.json': json({ name: 'Sea', code: 'music/sea.js' }), 'music/sea.js': 'export default 2' }
    const sound = (await duplicate(made, 'sounds/ting.sound.json')).files
    expect(JSON.parse(sound['sounds/ting-2.sound.json']!)).toMatchObject({ code: 'sounds/Ting2.js' })
    expect(sound['sounds/Ting2.js']).toBe('export default 1')
    expect(names((await duplicate(made, 'music/sea.song.json')).files)).toEqual(['music/Sea2.js', 'music/sea-2.song.json'])
    // Asked for by itself, a recording is copied like any file.
    expect((await duplicate(files, 'sounds/ting.wav')).files).toEqual({ 'sounds/ting-2.wav': 'W' })
  })
})

describe('maps, scenes, screens, boards, code', () => {
  const map: Files = {
    'maps/cave.tilemap.json': json({ format: 'foliage.tilemap', tiles: ['tiles/set.sprite.json/3'] }),
    'maps/cave.tilemap/0-0.chunk': 'c00',
    'maps/cave.tilemap/chunks.pack': 'pack',
    'tiles/set.sprite.json': sheet('set'),
    'tiles/set.png': 'T',
  }
  it('copies a map with its data folder and shares its tile set', async () => {
    for (const path of ['maps/cave.tilemap.json', 'maps/cave.tilemap/0-0.chunk']) {
      const { files: out } = await duplicate(map, path)
      expect(names(out)).toEqual(['maps/cave-2.tilemap.json', 'maps/cave-2.tilemap/0-0.chunk', 'maps/cave-2.tilemap/chunks.pack'])
    }
    const terrain = await duplicate({ 't/isle.terrain.json': json({ layers: [{ material: 'tex/a.png' }] }), 't/isle.terrain/h-0-0.bin': 'h', 'tex/a.png': 'a' }, 't/isle.terrain.json')
    expect(names(terrain.files)).toEqual(['t/isle-2.terrain.json', 't/isle-2.terrain/h-0-0.bin'])
  })

  it('gives a copied scene maps and painted layers of its own, and shares its objects and art', async () => {
    const scene = {
      format: 'foliage.scene',
      name: 'Level 1',
      entities: [
        { id: 'm', components: { tilemap: { file: 'maps/cave.tilemap.json' } } },
        { id: 'r', components: { surface: { paint: { file: 'assets/paint/r.paint.png' } } } },
        { id: 'b', components: { sprite: { image: 'tiles/set.sprite.json' }, copyOf: { file: 'assets/objects/bat.object.json', id: 'obj_bat' } } },
      ],
    }
    const { copy, files: out } = await duplicate({ ...map, 'scenes/level-1.scene.json': json(scene), 'assets/paint/r.paint.png': 'P', 'assets/objects/bat.object.json': '{"id":"obj_bat"}' }, 'scenes/level-1.scene.json')
    expect(copy).toBe('scenes/level-2.scene.json')
    expect(names(out)).toEqual(['assets/paint/r-2.paint.png', 'maps/cave-2.tilemap.json', 'maps/cave-2.tilemap/0-0.chunk', 'maps/cave-2.tilemap/chunks.pack', 'scenes/level-2.scene.json'])
    const doc = JSON.parse(out['scenes/level-2.scene.json']!)
    expect(doc.name).toBe('Level 2')
    expect(doc.entities[2]).toEqual(scene.entities[2])
  })

  it('copies screens, boards and filters alone', async () => {
    expect((await duplicate({ 'ui/hud.ui.json': json({ name: 'HUD', root: { image: 'ui/heart.png' } }), 'ui/heart.png': 'H' }, 'ui/hud.ui.json')).files).toEqual({ 'ui/hud-2.ui.json': json({ name: 'HUD 2', root: { image: 'ui/heart.png' } }) })
    expect(JSON.parse((await duplicate({ 'boards/plan.board.json': json({ title: 'Plan', cards: [] }) }, 'boards/plan.board.json')).files['boards/plan-2.board.json']!).title).toBe('Plan 2')
    expect((await duplicate({ 'filters/crt.filter.json': json({ fragment: '' }) }, 'filters/crt.filter.json', { rename: { from: 'crt', to: 'Old TV' }, literal: true })).copy).toBe('filters/old-tv.filter.json')
  })

  it('gives copied behavior code a name of its own', async () => {
    const source = "import { defineBehavior } from 'engine'\nconst x = { name: 'Gem' }\nexport default defineBehavior({\n  name: 'Gem',\n  params: { label: { type: 'string', default: 'Gem' } },\n  setup() { return { name: 'Gem' } },\n})\n"
    const { copy, files: out } = await duplicate({ 'behaviors/Gem.ts': source }, 'behaviors/Gem.ts')
    expect(copy).toBe('behaviors/Gem2.ts')
    expect(out['behaviors/Gem2.ts']).toBe(source.replace("\n  name: 'Gem',", "\n  name: 'Gem2',"))
    expect((await duplicate({ 'behaviors/Gem.ts': source }, 'behaviors/Gem.ts', { rename: { from: 'Gem', to: 'ice gem' }, literal: true })).copy).toBe('behaviors/IceGem.ts')
    expect(renameBehavior('export const a = 1', 'A', 'A2')).toBe('export const a = 1')
  })
})

describe('objects', () => {
  const object = (id: string, name: string, components: object, more: object[] = []) => json({ format: 'foliage.object', version: 1, id, name, entities: [{ id: 'root', name, parent: null, components }, ...more] })
  const files: Files = {
    'assets/objects/bat.object.json': object(
      'obj_bat',
      'Bat',
      { sprite: { image: 'art/bat.sprite.json' }, behaviors: { Enemy: { hitEffect: 'effects/poof.effect.json', hitSound: 'sounds/hit.wav', drop: 'assets/objects/coin.object.json', next: 'scenes/a.scene.json' } } },
      [
        { id: 'wing', name: 'Wing', parent: 'root', components: { copyOf: { file: 'assets/objects/wing.object.json', id: 'obj_wing', changes: { 'sprite.image': 'art/red.png' } } } },
        { id: 'torch', name: 'Torch', parent: 'root', components: { copyOf: { file: 'assets/objects/kit2d/rich-top/torch.object.json', id: 'kit_torch' } } },
      ],
    ),
    'assets/objects/wing.object.json': object('obj_wing', 'Wing', { sprite: { image: 'builtin:kit/rich/top/wing' } }),
    'assets/objects/coin.object.json': object('obj_coin', 'Coin', {}),
    'assets/objects/kit2d/rich-top/torch.object.json': object('kit_torch', 'Torch', {}),
    'art/bat.sprite.json': sheet('bat'),
    'art/bat.png': 'B',
    'art/red.png': 'R',
    'effects/poof.effect.json': json({ name: 'Poof', emitters: [] }),
    'sounds/hit.wav': 'H',
    'scenes/a.scene.json': '{}',
  }

  it('copies an object with what it is made of, and shares what it points at', async () => {
    const { copy, files: out, plan } = await duplicate(files, 'assets/objects/bat.object.json', { rename: { from: 'Bat', to: 'Ice bat' } })
    expect(copy).toBe('assets/objects/ice-bat.object.json')
    expect(names(out)).toEqual(['art/ice-bat.png', 'art/ice-bat.sprite.json', 'art/red-2.png', 'assets/objects/ice-bat.object.json', 'assets/objects/wing-2.object.json', 'effects/poof-2.effect.json'])
    const doc = JSON.parse(out[copy]!)
    expect(doc.name).toBe('Ice bat')
    expect(doc.id).toMatch(/^obj_new/)
    expect(plan.idOf('obj_bat')).toBe(doc.id)
    expect(doc.entities[0].components).toEqual({
      sprite: { image: 'art/ice-bat.sprite.json' },
      behaviors: { Enemy: { hitEffect: 'effects/poof-2.effect.json', hitSound: 'sounds/hit.wav', drop: 'assets/objects/coin.object.json', next: 'scenes/a.scene.json' } },
    })
    // A nested copy follows the new original, by file and by id.
    const wing = JSON.parse(out['assets/objects/wing-2.object.json']!)
    expect(doc.entities[1].components.copyOf).toEqual({ file: 'assets/objects/wing-2.object.json', id: wing.id, changes: { 'sprite.image': 'art/red-2.png' } })
    expect(wing.id).not.toBe('obj_wing')
    // Kit pieces placed inside it stay linked.
    expect(doc.entities[2].components.copyOf).toEqual({ file: 'assets/objects/kit2d/rich-top/torch.object.json', id: 'kit_torch' })
  })

  it('shares nothing it is made of with the original, however deep', async () => {
    const { copy, files: out } = await duplicate(files, 'assets/objects/bat.object.json')
    const all = { ...files, ...out }
    const closure = (path: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(path)) return seen
      seen.add(path)
      if (!path.endsWith('.json')) return seen
      const kind = assetKind(path)
      mapStrings(JSON.parse(all[path]!) as unknown, (value, at) => {
        const target = kind === 'sprite' ? `${splitAssetPath(path).folder}/${value}` : value
        if (target in all && isMadeOf(kind, target, at)) closure(target, seen)
        return undefined
      })
      return seen
    }
    const original = closure('assets/objects/bat.object.json')
    expect(original.size).toBeGreaterThan(4)
    expect([...closure(copy)].filter((p) => original.has(p))).toEqual([])
  })

  it('copies what objects in the world use once, and points them at it', async () => {
    const plan = planFor(files)
    const components = [{ sprite: { image: 'art/bat.sprite.json' } }, { sprite: { image: 'art/bat.sprite.json' }, copyOf: { file: 'assets/objects/wing.object.json', id: 'obj_wing' } }]
    await plan.copyUsed(components, { rename: { from: 'Bat', to: 'Bat 4' } })
    expect(names(await made(files, plan))).toEqual(['art/bat-4.png', 'art/bat-4.sprite.json', 'assets/objects/wing-2.object.json'])
    expect(plan.repoint(components)).toEqual([
      { sprite: { image: 'art/bat-4.sprite.json' } },
      { sprite: { image: 'art/bat-4.sprite.json' }, copyOf: { file: 'assets/objects/wing-2.object.json', id: plan.idOf('obj_wing') } },
    ])
  })

  it('gives a chosen name to the main picture, also one named otherwise, and a number to the rest', async () => {
    const project: Files = { 'c/hero.rig.json': json({ format: 'foliage.rig', name: 'Hero', parts: [{ name: 'arm', image: 'hero/arm.png' }] }), 'c/hero/arm.png': 'A', 'art/hat.png': 'H' }
    const plan = planFor(project)
    await plan.copyUsed([{ sprite: { image: 'c/hero.rig.json' } }, { sprite: { image: 'art/hat.png' } }], { rename: { from: 'Player', to: 'Ember', chosen: true } })
    const out = await made(project, plan)
    expect(names(out)).toEqual(['art/hat-2.png', 'c/ember.rig.json', 'c/ember/arm.png'])
    expect(JSON.parse(out['c/ember.rig.json']!)).toMatchObject({ name: 'Ember', parts: [{ image: 'ember/arm.png' }] })
  })

  it('finds an original that was moved by its id', async () => {
    const moved: Files = { 'things/bat.object.json': files['assets/objects/coin.object.json']! }
    const plan = new DuplicatePlan({ paths: Object.keys(moved), readText: async (p) => moved[p] ?? null, objectPath: (_, id) => (id === 'obj_coin' ? 'things/bat.object.json' : null), newObjectId: () => 'obj_x' })
    const value = { copyOf: { file: 'assets/objects/coin.object.json', id: 'obj_coin' } }
    await plan.copyUsed(value)
    expect(plan.repoint(value)).toEqual({ copyOf: { file: 'things/bat-2.object.json', id: 'obj_x' } })
  })

  it('survives objects that contain each other', async () => {
    const loop: Files = { 'a.object.json': object('a', 'A', { copyOf: { file: 'b.object.json', id: 'b' } }), 'b.object.json': object('b', 'B', { copyOf: { file: 'a.object.json', id: 'a' } }) }
    expect(names((await duplicate(loop, 'a.object.json')).files)).toEqual(['a-2.object.json', 'b-2.object.json'])
  })

  it('knows when a plain duplicate would share something', () => {
    const exists = (p: string) => p in files
    const shares = (...components: object[]) => sharesAssets(components.map((c) => ({ components: c as never })), exists)
    expect(shares({ mesh: { shape: 'box', material: 'builtin:wood' } })).toBe(false)
    expect(shares({ behaviors: { Door: { scene: 'scenes/a.scene.json', sound: 'sounds/hit.wav' } } })).toBe(false)
    expect(shares({}, { sprite: { image: 'art/bat.sprite.json' } })).toBe(true)
    expect(shares({ copyOf: { file: 'assets/objects/kit/crate.object.json' } })).toBe(true)
  })
})

describe('the files of a real project', () => {
  const root = join(__dirname, '../../test-projects/lantern-platformer')
  const files: Files = {}
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else files[relative(root, path).replaceAll('\\', '/')] = readFileSync(path, /\.(json|ts)$/.test(name) ? 'utf8' : 'latin1')
    }
  }
  walk(root)

  it('duplicates every file of the demo into valid files', async () => {
    for (const path of Object.keys(files)) {
      const { files: out } = await duplicate(files, path)
      expect(Object.keys(out).length, path).toBeGreaterThan(0)
      for (const [name, text] of Object.entries(out)) if (name.endsWith('.json')) expect(checkProjectFile(name, text), name).toBeNull()
    }
  })

  it('copies the layered hero whole', async () => {
    const { files: out } = await duplicate(files, 'assets/characters/hero.rig.json')
    const parts = Object.keys(files).filter((p) => p.startsWith('assets/characters/hero/'))
    expect(Object.keys(out).filter((p) => p.startsWith('assets/characters/hero-2/')).length).toBe(parts.length)
    expect(out['assets/characters/hero-2.rig.json']).not.toContain('"hero/')
  })
})

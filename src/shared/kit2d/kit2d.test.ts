/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest'
import { parseObject, serializeObject } from '../objects/format'
import { isKitPath, kitDoc, kitProjectPath } from '../objects/kit'
import { builtinSpriteSheet, isBuiltinSprite } from '../character2d/placeholder'
import { SpriteSheetSchema } from '../sprite'
import {
  KIT2D_ITEMS,
  itemViews,
  kit2dDoc,
  kitFacts,
  kit2dItem,
  kitItemFor,
  kitObjectPath,
  kitSpriteProblem,
  kitSpriteValue,
  kitStill,
  parseKitObjectPath,
  parseKitSprite,
  viewForGravity,
} from './catalog'
import { buildKitSheet, KIT_CATEGORIES } from './item'
import { humanoidPose } from './items/humanoid'
import { isKitMaterial, KIT_LOOKS, KIT_MATERIALS } from './looks'
import { dressMarks, KIT_SETS } from './sets'
import { kit2dReference } from './reference'
import { kitGameplay } from '../gameplay/kit-defaults'

describe('2D kit looks', () => {
  it('gives every material a ramp in both looks (classic 4 tones, rich 6)', () => {
    for (const name of Object.keys(KIT_MATERIALS) as (keyof typeof KIT_MATERIALS)[]) {
      expect(KIT_LOOKS.classic.ramps[name]).toHaveLength(4)
      expect(KIT_LOOKS.rich.ramps[name]).toHaveLength(6)
      for (const hex of [...KIT_LOOKS.classic.ramps[name], ...KIT_LOOKS.rich.ramps[name]]) expect(hex).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(KIT_LOOKS.classic.pixelsPerUnit).toBe(16)
    expect(KIT_LOOKS.rich.pixelsPerUnit).toBe(32)
  })
})

describe('2D kit declarations', () => {
  it('has unique ids, names, a category and search tags for every item', () => {
    const ids = new Set<string>()
    for (const d of KIT2D_ITEMS) {
      expect(d.id).toMatch(/^[a-z0-9-]+$/)
      expect(ids.has(d.id), d.id).toBe(false)
      ids.add(d.id)
      expect(d.name.length).toBeGreaterThan(1)
      expect(KIT_CATEGORIES).toContain(d.category)
      expect(d.tags.length, d.id).toBeGreaterThanOrEqual(2)
      expect(itemViews(d).length).toBeGreaterThan(0)
    }
    expect(KIT2D_ITEMS.length).toBeGreaterThan(150)
    for (const c of KIT_CATEGORIES) expect(KIT2D_ITEMS.some((d) => d.category === c), c).toBe(true)
  })

  it('covers what the brief asks for', () => {
    const want = ['oak', 'pine', 'birch', 'dead-tree', 'palm', 'bush', 'flowers-red', 'tall-grass', 'rock', 'boulder', 'log', 'stump', 'mushrooms', 'reeds', 'crop-wheat',
      'cottage', 'shop', 'inn', 'barn', 'tower', 'house-wall', 'fence', 'fence-corner', 'fence-gate', 'stone-wall', 'well', 'market-stall', 'signpost', 'lamp-post', 'cart', 'bench', 'barrel', 'crate', 'sacks', 'haystack', 'bridge',
      'table', 'chair', 'bed', 'bookshelf', 'chest', 'chest-open', 'door', 'door-open', 'torch', 'brazier', 'pillar', 'stairs-down', 'rug', 'lever', 'spikes', 'pressure-plate',
      'coin', 'gem', 'key', 'heart', 'potion', 'sword', 'shield', 'bow', 'apple',
      'knight', 'adventurer', 'villager', 'merchant', 'slime', 'bat', 'skeleton', 'goblin', 'wolf', 'spider',
      'platform-grass', 'moving-platform', 'spring', 'checkpoint', 'exit-door', 'ladder', 'vines', 'bg-trees', 'bg-hills']
    for (const id of want) expect(KIT2D_ITEMS.some((d) => d.id === id), id).toBe(true)
  })

  it('models every item in every view and animation it declares (shapes only, nothing drawn)', () => {
    for (const d of KIT2D_ITEMS) {
      for (const view of itemViews(d)) {
        const anims = d.anims ? Object.keys(d.anims) : ['']
        for (const anim of anims) {
          for (const t of [0, 0.5]) {
            const shapes = d.model({ view, look: 'classic', anim, frame: 0, t })
            expect(shapes.length, `${d.id} ${view} ${anim}`).toBeGreaterThan(0)
            for (const sh of shapes) {
              expect(Number.isFinite(sh.p[0] + sh.p[1] + sh.p[2]), `${d.id} ${sh.part}`).toBe(true)
              expect(isKitMaterial(sh.mat), `${d.id} ${sh.part} ${sh.mat}`).toBe(true)
            }
          }
        }
      }
    }
  })

  it('draws small items with their feet at the pivot', () => {
    for (const [id, view] of [['coin', 'top'], ['rug', 'top'], ['crate', 'side'], ['flowers-red', 'top'], ['torch', 'top'], ['bg-hills', 'side']] as const) {
      const still = kitStill({ look: 'classic', view, id })
      const { width, height, ox, oy } = still.frame
      // The pivot sits on the frame's middle column (mirrored facings line up) and inside the frame.
      expect(Math.abs(ox - width / 2), id).toBeLessThanOrEqual(0.5)
      expect(oy, id).toBeGreaterThan(0)
      expect(oy, id).toBeLessThanOrEqual(height)
      const [px, py] = still.sheet.pivot
      expect(px).toBeCloseTo(ox / width, 5)
      expect(py).toBeCloseTo(1 - oy / height, 5)
      // Something is drawn, with a normal map of the same size.
      let opaque = 0
      for (let i = 3; i < still.image.data.length; i += 4) if (still.image.data[i]) opaque++
      expect(opaque, id).toBeGreaterThan(3)
      expect(still.normal.width).toBe(still.image.width)
      const ppu = KIT_LOOKS.classic.pixelsPerUnit
      expect(height / ppu, id).toBeLessThan(12)
      expect(width / ppu, id).toBeLessThan(id.startsWith('bg-') ? 32 : 4)
    }
  })

  it('draws a sample of every category in the rich look, twice the resolution of classic', () => {
    for (const c of KIT_CATEGORIES) {
      const d = KIT2D_ITEMS.find((x) => x.category === c && !x.facings) ?? KIT2D_ITEMS.find((x) => x.category === c)!
      const view = itemViews(d)[0]!
      const rich = kitStill({ look: 'rich', view, id: d.id })
      const classic = kitStill({ look: 'classic', view, id: d.id })
      expect(rich.sheet.pixelsPerUnit).toBe(32)
      expect(rich.frame.height / classic.frame.height, d.id).toBeGreaterThan(1.6)
      expect(rich.frame.height / classic.frame.height, d.id).toBeLessThan(2.4)
    }
  })

  it('collides where things stand: a tree at its trunk, a house at its walls, flat things not at all', () => {
    const oak = kitFacts({ look: 'rich', view: 'top', id: 'oak' })
    expect(oak.collider).not.toBeNull()
    expect(oak.collider!.size[0]).toBeLessThan(1)
    expect(oak.collider!.size[0]).toBeLessThan(oak.size[0] / 2)
    expect(oak.collider!.offset[1]).toBeLessThan(0.6)
    const cottage = kitFacts({ look: 'rich', view: 'top', id: 'cottage' })
    expect(cottage.collider!.size[0]).toBeGreaterThan(4.5)
    expect(cottage.collider!.size[0]).toBeLessThan(6)
    expect(kitFacts({ look: 'rich', view: 'top', id: 'rug' }).sort).toBe('flat')
    expect(kitFacts({ look: 'rich', view: 'top', id: 'flowers-red' }).collider).toBeNull()
    const crate = kitFacts({ look: 'classic', view: 'side', id: 'crate' })
    expect(crate.collider!.size[1]).toBeGreaterThan(0.6)
    expect(crate.collider!.offset[1]).toBeGreaterThan(0.3)
    expect(kitFacts({ look: 'rich', view: 'top', id: 'torch' }).sortOffset).toBeLessThan(0)
  })
})

describe('2D kit characters', () => {
  // A knight with short clips: the sheet's shape (clips, facings, speeds) without drawing 111 frames.
  const short = (facings: 'four' | 'eight') => {
    const knight = kit2dItem('knight')!
    const anims = Object.fromEntries(Object.entries(knight.anims!).map(([k, a]) => [k, { ...a, frames: k === 'walk' ? 4 : 1 }]))
    return buildKitSheet({ ...knight, facings, anims }, 'classic', 'top')
  }

  it('animates idle, walk, run, attack, hurt and die in four facings with a walking speed', () => {
    const sheet = SpriteSheetSchema.parse(short('four').sheet)
    for (const anim of ['idle', 'walk', 'run', 'attack', 'hurt', 'die']) {
      for (const dir of ['down', 'right', 'up']) expect(sheet.animations[`${anim}@${dir}`], `${anim}@${dir}`).toBeDefined()
      expect(sheet.animations[anim]).toBeDefined()
    }
    expect(sheet.animations['walk@down']!.speed).toBeGreaterThan(0)
    expect(sheet.animations['run@down']!.speed).toBeGreaterThan(sheet.animations['walk@down']!.speed!)
    expect(sheet.animations['die']!.loop).toBe(false)
    expect(sheet.directions).toEqual(['down', 'right', 'up'])
    expect(sheet.mirror).toEqual({ left: 'right' })
    // Walking frames differ from each other (the legs move).
    const walk = sheet.animations['walk@right']!.frames as number[]
    expect(new Set(walk).size).toBe(walk.length)
  })

  it('draws the diagonals when asked for eight directions (?directions=8), four by default', () => {
    const sheet = short('eight').sheet
    expect(sheet.directions).toContain('down-right')
    expect(sheet.directions).toContain('up-right')
    expect(sheet.animations['walk@down-right']).toBeDefined()
    expect(parseKitSprite('builtin:kit/rich/top/knight?directions=8')).toEqual({ look: 'rich', view: 'top', id: 'knight', directions: 8 })
    expect(kitSpriteValue({ look: 'rich', view: 'top', id: 'knight', directions: 8 })).toBe('builtin:kit/rich/top/knight?directions=8')
    expect(kitItemFor({ look: 'rich', view: 'top', id: 'knight' })!.facings).toBe('four')
    expect(kitItemFor({ look: 'rich', view: 'top', id: 'knight', directions: 8 })!.facings).toBe('eight')
    expect(parseKitSprite('builtin:kit/rich/top/oak?directions=8')).toBeNull()
    expect(kitSpriteProblem('builtin:kit/rich/top/oak?directions=8')).toMatch(/only characters/)
  })

  it('poses the actions with weight: a wind-up before the strike, a smear on it, a snap back when hurt, a fall when defeated', () => {
    const at = (anim: string, frame: number, frames: number) => humanoidPose(anim, frame / frames)
    // Attack: the arm goes back over the head (anticipation), then the fast strike carries a smear and the body leans in.
    expect(at('attack', 1, 6).armR).toBeGreaterThan(120)
    expect(at('attack', 1, 6).lean).toBeLessThan(0)
    expect(at('attack', 3, 6).smear.length).toBe(2)
    expect(at('attack', 3, 6).lean).toBeGreaterThan(0)
    expect(at('attack', 5, 6).smear.length).toBe(0)
    // Walk: weight shifts side to side and the arms swing against the legs.
    const w2 = at('walk', 2, 8)
    expect(Math.abs(at('walk', 0, 8).sway - at('walk', 4, 8).sway)).toBeGreaterThan(0.02)
    expect(Math.sign(w2.armL)).toBe(-Math.sign(w2.hipL))
    // Hurt snaps back; defeated ends lying down.
    expect(at('hurt', 0, 3).lean).toBeLessThan(-15)
    expect(at('die', 5, 6).fall).toBe(90)
    expect(at('die', 2, 6).kneeL).toBeGreaterThan(60)
  })

  it('people jump, fall, land and climb in side view only, after the older clips (their frames keep their places)', () => {
    const knight = kit2dItem('knight')!
    const anims = Object.fromEntries(Object.entries(knight.anims!).map(([k, a]) => [k, { ...a, frames: Math.min(a.frames, 2) }]))
    const side = buildKitSheet({ ...knight, anims }, 'classic', 'side').sheet
    const top = buildKitSheet({ ...knight, anims }, 'classic', 'top').sheet
    const older = ['idle', 'walk', 'run', 'attack', 'hurt', 'die']
    for (const anim of ['jump', 'fall', 'land', 'climb']) {
      expect(side.animations[anim], anim).toBeDefined()
      expect(top.animations[anim], anim).toBeUndefined()
      expect(top.animations[`${anim}@down`], anim).toBeUndefined()
    }
    const first = (a: string) => Math.min(...(side.animations[a]!.frames as number[]))
    const lastOlder = Math.max(...older.map((a) => Math.max(...(side.animations[a]!.frames as number[]))))
    expect(first('jump')).toBeGreaterThan(lastOlder)
    expect(side.animations.jump!.loop).toBe(false)
    expect(side.animations.land!.loop).toBe(false)
    expect(side.animations.fall!.loop).toBe(true)
    expect(side.animations.climb!.speed).toBeGreaterThan(0)
    // Creatures keep their sets.
    expect(kit2dItem('slime')!.anims!.jump).toBeUndefined()
  })

  it('poses the platformer moves: a tucked rise, legs reaching down to fall, feet planted in the landing crouch, hands free on a ladder', () => {
    const jump = humanoidPose('jump', 0.5)
    expect(jump.kneeL).toBeGreaterThan(80)
    expect(jump.hipL).toBeGreaterThan(jump.hipR)
    const fall = humanoidPose('fall', 0)
    expect(fall.cloak).toBeGreaterThan(40)
    expect(fall.raiseL).toBeGreaterThan(20)
    // Landing: the pelvis drops exactly what the bent legs lose, so the feet stay on the ground.
    const land = humanoidPose('land', 0)
    const H = { thigh: 0.28, shin: 0.26 }
    const rad = (d: number) => (d * Math.PI) / 180
    const legDrop = H.thigh * (1 - Math.cos(rad(land.hipL))) + H.shin * (1 - Math.cos(rad(land.hipL - land.kneeL)))
    expect(land.bob).toBeCloseTo(-legDrop, 6)
    expect(land.kneeL).toBeGreaterThan(60)
    expect(humanoidPose('land', 2 / 3).kneeL).toBeLessThan(20)
    const climb = [0, 0.25, 0.5, 0.75].map((t) => humanoidPose('climb', t))
    expect(climb.every((p) => p.stow)).toBe(true)
    expect(Math.sign(climb[1]!.armL - climb[1]!.armR)).toBe(-Math.sign(climb[3]!.armL - climb[3]!.armR))
  })
})

describe('2D kit gameplay colliders', () => {
  it('gives every item used with interact or that blocks (door, chest, lever, sign, crate, villager) a solid collider, in both looks and views', () => {
    const solid = new Set(['Door', 'Chest', 'Switch', 'Sign', 'Breakable', 'Talk'])
    const checked: string[] = []
    for (const d of KIT2D_ITEMS) {
      const play = kitGameplay(d.id, d.tags)
      if (!play || !Object.keys(play.behaviors).some((b) => solid.has(b))) continue
      for (const look of ['classic', 'rich'] as const) {
        for (const view of itemViews(d)) {
          const c = kit2dDoc({ look, view, id: d.id }).entities[0]!.components.collider as { size: number[]; trigger?: boolean } | undefined
          expect(c, `${d.id} ${look} ${view}`).toBeDefined()
          expect(c!.size[0]! * c!.size[1]!, `${d.id} ${look} ${view}`).toBeGreaterThan(0.03)
          if (Object.keys(play.behaviors).some((b) => b === 'Door' || b === 'Chest')) expect(c!.trigger, d.id).toBeFalsy()
        }
      }
      checked.push(d.id)
    }
    expect(checked).toEqual(expect.arrayContaining(['door', 'chest', 'lever', 'signpost', 'crate']))
  }, 60_000)
})

describe('2D kit gameplay on Play', () => {
  const play = (id: string) => kit2dDoc({ look: 'classic', view: 'top', id }).entities[0]!.components as Record<string, any>

  it('makes a coin collectable, a slime an enemy, a chest open', () => {
    const coin = play('coin')
    expect(coin.behaviors.Pickup).toMatchObject({ name: 'coins' })
    expect(coin.collider.trigger).toBe(true)
    const slime = play('slime')
    expect(Object.keys(slime.behaviors)).toEqual(expect.arrayContaining(['Enemy', 'Health']))
    expect(slime.body.kind).toBe('kinematic')
    expect(slime.tags).toContain('enemy')
    expect(play('chest').behaviors.Chest).toBeDefined()
    // Heroes are left for Add > Playable character; townsfolk talk.
    expect(play('knight').behaviors).toBeUndefined()
    expect(play('villager').behaviors.Talk).toBeDefined()
  })
})

describe('2D kit names and objects', () => {
  it('formats and parses sprite values and object paths', () => {
    const ref = { look: 'rich' as const, view: 'top' as const, id: 'oak' }
    expect(kitSpriteValue(ref)).toBe('builtin:kit/rich/top/oak')
    expect(parseKitSprite('builtin:kit/rich/top/oak')).toEqual(ref)
    expect(parseKitSprite('builtin:kit/rich/top/nothing')).toBeNull()
    expect(parseKitSprite('builtin:kit/rich/top/platform-grass')).toBeNull()
    expect(kitSpriteProblem('builtin:kit/fancy/top/oak')).toMatch(/look/)
    expect(kitSpriteProblem('builtin:kit/rich/top/platform-grass')).toMatch(/side/)
    expect(isBuiltinSprite('builtin:kit/classic/side/crate')).toBe(true)
    expect(kitObjectPath(ref)).toBe('2D kit/rich/top/oak.object.json')
    expect(parseKitObjectPath('2D kit/oak', { look: 'classic', view: 'side' })).toEqual({ look: 'classic', view: 'side', id: 'oak' })
    expect(parseKitObjectPath('2D kit/rich/top/platform-grass.object.json')?.view).toBe('side')
    expect(viewForGravity([0, 0, 0])).toBe('top')
    expect(viewForGravity([0, -9.81, 0])).toBe('side')
  })

  it('gives the built-in sprite hook a sheet with a normal map', () => {
    const built = builtinSpriteSheet('builtin:kit/classic/top/barrel')!
    expect(built.normal).toBeDefined()
    expect(SpriteSheetSchema.safeParse(built.sheet).success).toBe(true)
  })

  it('makes valid reusable objects that the object kit functions find', () => {
    const path = '2D kit/rich/top/torch.object.json'
    expect(isKitPath(path)).toBe(true)
    const doc = kitDoc(path)!
    expect(doc.entities[0]!.components.sprite).toMatchObject({ image: 'builtin:kit/rich/top/torch', animation: 'idle', sortOffset: expect.any(Number) })
    expect(doc.entities.some((e) => e.components.light)).toBe(true)
    expect(parseObject(serializeObject(doc)).ok).toBe(true)
    expect(kitProjectPath(path)).toBe('assets/objects/kit2d/rich-top/torch.object.json')
    const rug = kit2dDoc({ look: 'classic', view: 'top', id: 'rug' })
    expect((rug.entities[0]!.components.sprite as { sort?: string }).sort).toBe('flat')
    expect(rug.entities[0]!.components.collider).toBeUndefined()
  })
})

describe('2D kit sets', () => {
  it('dresses marks deterministically and only with known items', () => {
    const marks = [
      { kind: 'building' as const, rect: { x: 0, y: 10, w: 5, h: 3 } },
      { kind: 'yard' as const, rect: { x: 10, y: 0, w: 6, h: 5 } },
      { kind: 'plaza' as const, rect: { x: 0, y: 0, w: 9, h: 7 } },
      { kind: 'forest-edge' as const, points: [[0, 20], [20, 20]] as [number, number][], side: 'left' as const },
      { kind: 'camp' as const, at: [30, 5] as [number, number] },
      { kind: 'room' as const, rect: { x: 40, y: 0, w: 8, h: 6 } },
      { kind: 'exit' as const, at: [1, 1] as [number, number] },
    ]
    const a = dressMarks(marks, { look: 'rich', view: 'top', seed: 7 })
    const b = dressMarks(marks, { look: 'rich', view: 'top', seed: 7 })
    expect(a).toEqual(b)
    expect(a.length).toBeGreaterThan(40)
    for (const p of a) expect(KIT2D_ITEMS.some((d) => `2D kit/${d.id}` === p.source), p.source).toBe(true)
    // The house stands on its plot with its feet on the plot's front edge.
    const house = a.find((p) => p.mark === 0 && /cottage|house|shop/.test(p.source))!
    expect(house).toMatchObject({ x: 2.5, y: 10 })
    // The yard is fenced, with a gate.
    const yard = a.filter((p) => p.mark === 1)
    expect(yard.filter((p) => p.source === '2D kit/fence').length).toBeGreaterThanOrEqual(8)
    expect(yard.some((p) => p.source === '2D kit/fence-gate')).toBe(true)
    // A camp has its fire; the exit mark has no set.
    expect(a.some((p) => p.source === '2D kit/campfire')).toBe(true)
    expect(a.some((p) => p.mark === 6)).toBe(false)
  })

  it('picks buildings by their actual footprint and respects residential plots and named items', () => {
    const choices = (w: number, h: number, item?: string) => {
      const mark = { kind: 'building' as const, item, rect: { x: 0, y: 0, w, h } }
      return new Set(Array.from({ length: 64 }, (_, seed) =>
        dressMarks([mark], { look: 'rich', view: 'top', seed })[0]?.source))
    }
    expect(choices(7, 4)).toEqual(new Set(['2D kit/house-brick', '2D kit/barn', '2D kit/inn', '2D kit/farmhouse']))
    expect(choices(7, 3)).toEqual(new Set(['2D kit/house-brick', '2D kit/farmhouse']))
    expect(choices(8, 6, 'house')).toEqual(new Set(['2D kit/cottage', '2D kit/cottage-thatch', '2D kit/house-stone', '2D kit/house-brick', '2D kit/farmhouse']))
    expect(choices(8, 6, 'shop')).toEqual(new Set(['2D kit/shop']))
    expect(choices(2, 2)).toEqual(new Set([undefined]))
  })

  it('keeps tall props clear of the windows and inside the plot width', () => {
    for (const w of [5, 6, 7, 9]) {
      const mark = { kind: 'building' as const, item: 'cottage', rect: { x: 0, y: 0, w, h: 4 } }
      const props = Array.from({ length: 16 }, (_, seed) => dressMarks([mark], { look: 'rich', view: 'top', seed, density: 1 }))
        .flat().filter((p) => /barrel|crate|sacks/.test(p.source))
      expect(props.length > 0).toBe(w >= 7)
      for (const p of props) {
        const radius = p.source.endsWith('barrels') ? 0.85 : p.source.endsWith('sacks') ? 0.65 : 0.5
        expect(p.x - radius).toBeGreaterThanOrEqual(w / 2 + 2.5 - 0.16)
        expect(p.x + radius).toBeLessThanOrEqual(w)
      }
    }
  })

  it('leaves no doorstep props when the building itself is blocked', () => {
    const mark = { kind: 'building' as const, rect: { x: 0, y: 0, w: 7, h: 4 } }
    expect(dressMarks([mark], { look: 'classic', view: 'top', density: 1, blocked: (x) => x === 3.5 })).toEqual([])
    expect(dressMarks([mark, mark], { look: 'classic', view: 'top', density: 1 }).every((p) => p.mark === 0)).toBe(true)
  })

  it('dresses a plot once and still dresses standalone door marks', () => {
    for (const w of [7, 8]) {
      const plot = { kind: 'building' as const, rect: { x: 0, y: 0, w, h: 6 }, item: 'house' }
      const door = { kind: 'door' as const, at: [Math.floor(w / 2) + 0.5, -1] as [number, number], facing: 'down' as const }
      const options = { look: 'classic' as const, view: 'top' as const, seed: 7, density: 1 }
      expect(dressMarks([plot, door], options)).toEqual(dressMarks([plot], options))
      expect(dressMarks([door], options).length).toBeGreaterThan(0)
    }
  })

  it('places few lamp posts, apart from each other: by the square, along the path, at doors', () => {
    const marks = [
      { kind: 'plaza' as const, rect: { x: -8, y: -5, w: 16, h: 10 } },
      { kind: 'path' as const, points: [[-30, -8], [0, -8], [0, -30]] as [number, number][] },
      { kind: 'door' as const, at: [-6, 6] as [number, number] },
      { kind: 'door' as const, at: [6, 6] as [number, number] },
    ]
    for (const seed of [1, 2, 3]) {
      const lamps = dressMarks(marks, { look: 'classic', view: 'top', seed, density: 1 }).filter((p) => p.source === '2D kit/lamp-post')
      expect(lamps.length).toBeGreaterThan(0)
      expect(lamps.length).toBeLessThanOrEqual(9)
      for (const a of lamps) for (const b of lamps) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(8)
    }
  })

  it('hangs a room\'s torches on its back wall, between the pillars and beside an opening, and lights deep rooms', () => {
    const rect = { x: 0, y: 0, w: 13, h: 12 }
    const dress = (open: (x: number) => boolean) => dressMarks([{ kind: 'room' as const, rect }], { look: 'rich', view: 'top', seed: 4, blocked: (x, y) => x < 0 || x > 13 || y < 0 || (y > 12 && !open(x)) })
    for (const open of [() => false, (x: number) => x > 3 && x < 5, (x: number) => x > 7 && x < 10]) {
      const placed = dress(open)
      const torches = placed.filter((p) => p.source === '2D kit/torch')
      const pillars = placed.filter((p) => p.source === '2D kit/pillar')
      expect(torches.length).toBeGreaterThan(0)
      expect(pillars).toHaveLength(4)
      for (const t of torches) {
        expect(open(t.x - 0.5) || open(t.x + 0.5), `torch at ${t.x} hangs in the opening`).toBe(false)
        for (const p of pillars) expect(Math.abs(t.x - p.x), 'a torch is behind a pillar').toBeGreaterThanOrEqual(0.5)
      }
      expect(placed.some((p) => p.source === '2D kit/brazier')).toBe(true)
    }
    // A back wall that is all opening gets none.
    expect(dress(() => true).some((p) => p.source === '2D kit/torch')).toBe(false)
  })

  it('keeps out of blocked places and honours chosen sets', () => {
    const marks = [{ kind: 'clearing' as const, rect: { x: 0, y: 0, w: 10, h: 10 } }]
    const all = dressMarks(marks, { look: 'classic', view: 'top', seed: 3, blocked: (x) => x < 5 })
    expect(all.length).toBeGreaterThan(0)
    for (const p of all) expect(p.x).toBeGreaterThanOrEqual(5)
    expect(dressMarks(marks, { look: 'classic', view: 'top', seed: 3, sets: ['camp'] })).toEqual([])
    expect(KIT_SETS.map((s) => s.id)).toEqual(expect.arrayContaining(['forest-edge', 'village-square', 'farmyard', 'dungeon-room', 'camp']))
  })

  it('writes a reference listing every item', () => {
    const text = kit2dReference()
    for (const d of KIT2D_ITEMS) expect(text).toContain(`- ${d.id}: `)
    expect(text).toContain('builtin:kit/<look>/<view>/<id>')
  })
})

describe('2D kit scenes', () => {
  it('gets an untouched top-down scene ready for rich art in one plan, and leaves hand-set cameras alone', async () => {
    const { kitScenePlan, applyKitScenePlan } = await import('./catalog')
    const cam = (ppu: number, ortho: number) => ({ id: 'cam', components: { camera: { projection: 'orthographic', pixelsPerUnit: ppu, orthoSize: ortho } } })
    const scene = { mode: '2d', gravity: [0, 0, 0], entities: [cam(16, 5.625)] }
    const plan = kitScenePlan(scene, 'rich')
    expect(plan).toEqual({ sort: true, camera: { id: 'cam', pixelsPerUnit: 32, orthoSize: 6 } })
    const next = applyKitScenePlan(scene, plan) as typeof scene & { sort2d?: string }
    expect(next.sort2d).toBe('feet')
    expect((next.entities[0]!.components.camera as { pixelsPerUnit: number }).pixelsPerUnit).toBe(32)
    expect(kitScenePlan({ ...scene, entities: [cam(24, 5.625)] }, 'rich').camera).toBeNull()
    expect(kitScenePlan(scene, 'classic').camera).toBeNull()
    expect(kitScenePlan({ ...scene, gravity: [0, -9.81, 0] }, 'rich').sort).toBe(false)
  })

  it("takes the scene's look from its tilemap first, then kit things already in it, then rich", async () => {
    const { lookOfScene, setKitTilemapLook } = await import('./catalog')
    const tilemap = { components: { tilemap: { file: 'maps/town.tilemap.json', collider: true } } }
    const richThing = { components: { sprite: { image: 'builtin:kit/rich/top/oak' } } }
    setKitTilemapLook((file) => (file === 'maps/town.tilemap.json' ? 'classic' : null))
    expect(lookOfScene([richThing, tilemap])).toBe('classic')
    expect(lookOfScene([richThing])).toBe('rich')
    expect(lookOfScene([{ components: { copyOf: { file: 'assets/objects/kit2d/classic-top/oak.object.json' } } }])).toBe('classic')
    expect(lookOfScene([])).toBe('rich')
    setKitTilemapLook(null)
    // A map not loaded yet does not count.
    expect(lookOfScene([tilemap, { components: { sprite: { image: 'builtin:kit/classic/top/oak' } } }])).toBe('classic')
  })

  it('resolves short kit paths with the scene defaults', async () => {
    const { canonicalKitPath, setKit2dDefaults, kit2dDocAt } = await import('./catalog')
    setKit2dDefaults({ look: 'classic', view: 'side' })
    expect(canonicalKitPath('2D kit/crate')).toBe('2D kit/classic/side/crate.object.json')
    expect(kit2dDocAt('2D kit/crate')!.id).toBe('obj_kit2d_classic_side_crate')
    expect(kitDoc('2D kit/cottage')).not.toBeNull()
    expect(kitDoc('2D kit/no-such-thing')).toBeNull()
    setKit2dDefaults({ look: 'rich', view: 'top' })
    expect(canonicalKitPath('2D kit/crate')).toBe('2D kit/rich/top/crate.object.json')
  })
})

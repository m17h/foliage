/**
 * Effect files edited in the editor (effect-files.ts): changes are saved and
 * become undo steps undone field by field; a slider drag is one step; a
 * built-in becomes the project's own copy on the first change; "Make a copy
 * for this object"; the AI's merged changes keep the user's hand-set values.
 * The bridge, the world history and the scene are small fakes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EffectDoc } from '@shared/effects/format'

const disk = new Map<string, string>()
const history: { label: string; undo(): void; redo(): void }[] = []
const redoStack: typeof history = []
const puts: string[] = []
let aiEdit = false
/** While set, writes wait for it (a write still on its way to the disk). */
let gate: Promise<void> | null = null

vi.mock('@/lib/bridge', () => ({
  bridge: {
    invoke: vi.fn(async (channel: string, path: string, text: string) => {
      if (channel !== 'project:writeFile') throw new Error(`unexpected ${channel}`)
      if (gate) await gate
      disk.set(path, text)
      return { ok: true }
    }),
    on: vi.fn(() => () => {}),
  },
}))
vi.mock('@/lib/project-files', () => ({ readProjectText: vi.fn(async (path: string) => disk.get(path) ?? null), projectFileUrl: (p: string) => p }))
vi.mock('@/components/ui', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('@/viewport/handle', () => ({ getViewportHandle: () => ({ sync: { effects: { assets: { put: (path: string, _doc: EffectDoc) => puts.push(path) } } } }) }))
vi.mock('@/store/ai-edits', () => ({ isAiEdit: () => aiEdit }))
vi.mock('@/terrain/store', () => ({
  pushWorldStep: (_path: string, label: string, custom: { undo(): void; redo(): void }) => {
    history.push({ label, ...custom })
    redoStack.length = 0
  },
}))
vi.mock('@/store/project', () => ({ projectStore: { getState: () => ({ files: [], project: { path: '/p' } }), subscribe: () => () => {} } }))
const scene = {
  doc: {
    entities: [
      { id: 'a', name: 'Fire A', components: { effect: { effect: 'effects/fire.effect.json' } } },
      { id: 'b', name: 'Fire B', components: { effect: { effect: 'effects/fire.effect.json' } } },
      { id: 'c', name: 'Camp', components: { effect: { effect: 'builtin:campfire' } } },
    ],
  },
  labels: [] as string[],
}
vi.mock('@/store/scene', () => ({
  sceneStore: {
    getState: () => ({
      commit: (label: string, fn: (doc: typeof scene.doc) => typeof scene.doc) => {
        scene.labels.push(label)
        scene.doc = fn(scene.doc)
      },
    }),
  },
}))

const files = await import('./effect-files')

const FIRE = {
  format: 'foliage.effect',
  version: 1,
  name: 'Fire',
  color: '#ff7a1f',
  emitters: [
    { name: 'flames', rate: 40, color: ['#fff2c0', '#c03010'], forces: { gravity: -2 } },
    { name: 'smoke', rate: 4, render: { shape: 'smoke', blend: 'normal' } },
  ],
}

const read = (path: string) => JSON.parse(disk.get(path)!) as { emitters: Record<string, unknown>[]; [k: string]: unknown }
const undo = () => {
  const step = history.pop()!
  step.undo()
  redoStack.push(step)
}
const redo = () => {
  const step = redoStack.pop()!
  step.redo()
  history.push(step)
}
const flush = () => new Promise((r) => setTimeout(r, 0))

async function open(path: string) {
  files.ensureEffectFile(path)
  for (let i = 0; i < 5 && files.effectFile(path)?.loading !== false; i++) await flush()
  expect(files.effectFile(path)?.doc).toBeTruthy()
}

beforeEach(() => {
  files.reset()
  disk.clear()
  history.length = 0
  redoStack.length = 0
  puts.length = 0
  aiEdit = false
  gate = null
  disk.set('effects/fire.effect.json', JSON.stringify(FIRE))
  for (const e of scene.doc.entities) if (e.id !== 'c') e.components.effect.effect = 'effects/fire.effect.json'
  scene.doc.entities[2]!.components.effect.effect = 'builtin:campfire'
  scene.labels.length = 0
})

describe('editing effect files', () => {
  it('a late look at the disk never takes back a change on its way there (watcher events of older saves)', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    const rate = () => (files.effectFile(path)!.raw!.emitters as Record<string, unknown>[])[0]!.rate
    files.changeEffect(path, 'Effect flames: per second 50', [{ emitter: 'flames', path: ['rate'], value: 50 }])
    await flush()
    // The watcher tells of that save (an echo), then a newer change starts on its way.
    await files.reload(path)
    let land = () => {}
    gate = new Promise((r) => (land = r))
    files.changeEffect(path, 'Effect flames: per second 60', [{ emitter: 'flames', path: ['rate'], value: 60 }])
    // The watcher tells of the first save again, and of a change by someone else, while the disk has older text.
    await files.reload(path)
    expect(rate()).toBe(60)
    disk.set(path, JSON.stringify({ ...FIRE, name: 'Changed elsewhere' }))
    await files.reload(path)
    expect(rate()).toBe(60)
    // Once the write lands, the disk is read again: the editor's own text.
    land()
    gate = null
    for (let i = 0; i < 5; i++) await flush()
    expect(read(path).emitters[0]!.rate).toBe(60)
    expect(rate()).toBe(60)
  })

  it('saves a change, shows it at once and undoes and redoes it as one step', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    expect(files.changeEffect(path, 'Effect flames: per second 60', [{ emitter: 'flames', path: ['rate'], value: 60 }])).toBe(true)
    await flush()
    expect(read(path).emitters[0]!.rate).toBe(60)
    expect(puts).toContain(path)
    expect(history.map((h) => h.label)).toEqual(['Effect flames: per second 60'])
    undo()
    await flush()
    expect(read(path).emitters[0]!.rate).toBe(40)
    redo()
    await flush()
    expect(read(path).emitters[0]!.rate).toBe(60)
  })

  it('refuses a change that would break the effect', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    expect(files.changeEffect(path, 'bad', [{ emitter: 'flames', path: ['rate'], value: -1 }])).toBe(false)
    expect(history).toHaveLength(0)
    expect(read(path).emitters[0]!.rate).toBe(40)
  })

  it('undo puts back only its own field: a change the AI made meanwhile stays', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    files.changeEffect(path, 'rate', [{ emitter: 'flames', path: ['rate'], value: 60 }])
    aiEdit = true
    await files.aiChangeEffect(path, { emitters: [{ name: 'smoke', rate: 9 }] }, false)
    aiEdit = false
    // Undo the AI's step, then the user's.
    undo()
    await flush()
    expect(read(path).emitters[1]!.rate).toBe(4)
    expect(read(path).emitters[0]!.rate).toBe(60)
    // The user's own step, undone after an AI change to another field that is still there:
    files.changeEffect(path, 'spread', [{ emitter: 'flames', path: ['spread'], value: 30 }])
    aiEdit = true
    await files.aiChangeEffect(path, { emitters: [{ name: 'smoke', spread: 5 }] }, false)
    aiEdit = false
    const aiStep = history.pop()!
    void aiStep
    undo() // the user's spread
    await flush()
    expect(read(path).emitters[0]).not.toHaveProperty('spread')
    expect(read(path).emitters[1]!.spread).toBe(5)
  })

  it('a slider drag shows every value live and makes one undo step when let go', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    const gesture = files.effectGesture<number>(() => path, (v) => `gravity ${v}`, (v) => [{ emitter: 'flames', path: ['forces', 'gravity'], value: v }])
    gesture.begin()
    gesture.live(-3)
    gesture.live(-4)
    expect((files.effectFile(path)!.raw!.emitters as Record<string, { gravity: number }>[])[0]!.forces!.gravity).toBe(-4)
    gesture.end(-5)
    await flush()
    expect(history.map((h) => h.label)).toEqual(['gravity -5'])
    expect((read(path).emitters[0]!.forces as { gravity: number }).gravity).toBe(-5)
    undo()
    await flush()
    expect((read(path).emitters[0]!.forces as { gravity: number }).gravity).toBe(-2)
    // A drag that ends where it started leaves no step.
    gesture.begin()
    gesture.live(-9)
    gesture.end(-2)
    expect(history).toHaveLength(0)
  })

  it('the first change to a built-in makes the object its own copy, then changes that', async () => {
    const path = files.ownCopy(['c'], 'builtin:campfire')
    expect(path).toBe('effects/my-campfire.effect.json')
    await flush()
    expect(scene.doc.entities[2]!.components.effect.effect).toBe(path)
    expect(scene.labels).toEqual(['Make my own copy of Campfire'])
    expect(read(path!).name).toBe('My campfire')
    // It sounds like the built-in: the copy carries the built-in's sound itself (in the editor and the game).
    expect(read(path!).sound).toBe('builtin:fire')
    // The other objects are untouched.
    expect(scene.doc.entities[0]!.components.effect.effect).toBe('effects/fire.effect.json')
    const first = files.effectFile(path!)!.doc!.emitters[0]!.name
    expect(files.changeEffect(path!, 'spread', [{ emitter: first, path: ['spread'], value: 33 }])).toBe(true)
    await flush()
    expect(read(path!).emitters[0]!.spread).toBe(33)
  })

  it('copying a built-in into the project alone changes no object, and a project effect is its own already', async () => {
    const path = files.copyBuiltin('builtin:sparks')
    expect(path).toBe('effects/my-sparks.effect.json')
    expect(scene.labels).toEqual([])
    await files.flushEffectSaves(path!)
    expect(read(path!).name).toBe('My sparks')
    // A second copy gets a free name.
    expect(files.copyBuiltin('builtin:sparks')).toBe('effects/my-sparks-2.effect.json')
    expect(files.copyBuiltin('effects/fire.effect.json')).toBe('effects/fire.effect.json')
    expect(files.copyBuiltin('builtin:nope')).toBeNull()
  })

  it('copies an effect to a chosen path (with its sound), refusing a path that is taken or not an effect file', async () => {
    const source = (await import('@shared/effects/library')).builtinEffectSource('hit')!
    const path = files.copyEffectTo(source, 'effects/goblin-hit.effect.json', { builtin: true })
    await files.flushEffectSaves(path)
    expect(path).toBe('effects/goblin-hit.effect.json')
    expect(read(path).name).toBe('Goblin hit')
    expect(read(path).sound).toBe('builtin:hit')
    expect(() => files.copyEffectTo(source, 'effects/goblin-hit.effect.json', { builtin: true })).toThrow(/exists already/)
    expect(() => files.copyEffectTo(source, 'effects/goblin.json', { builtin: true })).toThrow(/\.effect\.json/)
    expect(() => files.copyEffectTo(source, '../outside.effect.json', { builtin: true })).toThrow(/inside the project/)
    expect(scene.labels).toEqual([])
    // A behavior setting pointed at it (one undo step on the scene).
    const withHealth = scene.doc.entities[0] as unknown as { components: Record<string, unknown> }
    withHealth.components.behaviors = { Health: { max: 3 } }
    files.pointSettingAt('a', 'Health', 'hurtEffect', path, 'Use it')
    expect((scene.doc.entities[0] as unknown as { components: { behaviors: Record<string, Record<string, unknown>> } }).components.behaviors.Health).toEqual({ max: 3, hurtEffect: path })
    delete withHealth.components.behaviors
  })

  it("a whole-file write by someone else during a slider drag is kept, with the drag on top (and its undo)", async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    const rate = (raw = read(path)) => raw.emitters[0]!.rate
    const gesture = files.effectGesture<number>(() => path, (v) => `rate ${v}`, (v) => [{ emitter: 'flames', path: ['rate'], value: v }])
    gesture.begin()
    gesture.live(45)
    // Claude rewrites the whole file meanwhile, from what it read before the drag: a new color and a new part.
    disk.set(path, JSON.stringify({ ...FIRE, color: '#3080ff', emitters: [...FIRE.emitters, { name: 'sparks', rate: 10 }] }))
    await files.reload(path)
    for (let i = 0; i < 3; i++) await flush()
    expect(read(path).color).toBe('#3080ff')
    expect(rate()).toBe(45)
    gesture.live(50)
    gesture.end(55)
    for (let i = 0; i < 3; i++) await flush()
    const now = read(path)
    expect(now.color).toBe('#3080ff')
    expect(now.emitters.map((e) => e.name)).toEqual(['flames', 'smoke', 'sparks'])
    expect(rate(now)).toBe(55)
    expect(files._tunedKeys(path)).toEqual(['flames/rate'])
    // Undo puts back the rate it had before the drag; Claude's change stays.
    undo()
    await flush()
    expect(rate()).toBe(40)
    expect(read(path).color).toBe('#3080ff')
    expect(read(path).emitters).toHaveLength(3)
  })

  it("the AI's set during a slider drag stays, and the drag goes on from it", async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    const gesture = files.effectGesture<number>(() => path, (v) => `rate ${v}`, (v) => [{ emitter: 'flames', path: ['rate'], value: v }])
    gesture.begin()
    gesture.live(45)
    aiEdit = true
    await files.aiChangeEffect(path, { color: '#30ff80', emitters: [{ name: 'smoke', rate: 7 }] }, false)
    aiEdit = false
    gesture.live(60)
    gesture.end(60)
    for (let i = 0; i < 3; i++) await flush()
    const now = read(path)
    expect(now.color).toBe('#30ff80')
    expect(now.emitters[1]!.rate).toBe(7)
    expect(now.emitters[0]!.rate).toBe(60)
  })

  it("a copy is made in the project's effect style: its palette (colors moved) and its look", async () => {
    const { useEffectStyle } = await import('./effect-style')
    const { paletteColors } = await import('@shared/effects/picture')
    const { defaultEffectStyle } = await import('@shared/effects/style')
    const before = useEffectStyle.getState()
    const colors = paletteColors('ember')!
    useEffectStyle.setState({ style: { ...defaultEffectStyle(), palette: 'ember', look: 'chunky' }, colors, exists: true, loaded: true })
    try {
      const path = files.copyBuiltin('builtin:sparks')!
      await files.flushEffectSaves(path)
      const copy = read(path)
      expect(copy.pixel).toMatchObject({ palette: 'ember', fps: 12, colors: 3 })
      const on = new Set(colors)
      for (const e of copy.emitters) for (const c of [e.color].flat() as string[]) expect(on.has(c), c).toBe(true)
      // No hand marks: nothing here was set by the user.
      expect(copy.hand).toBeUndefined()
    } finally {
      useEffectStyle.setState(before)
    }
  })

  it('"Make a copy for this object" gives only the selected object a new file', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    const copy = files.copyForObjects(['b'], path)
    expect(copy).toBe('effects/fire-copy.effect.json')
    await flush()
    expect(scene.doc.entities[1]!.components.effect.effect).toBe(copy)
    expect(scene.doc.entities[0]!.components.effect.effect).toBe(path)
    expect(read(copy!).name).toBe('Fire copy')
    expect(read(copy!).emitters).toEqual(read(path).emitters)
    // Changing the copy leaves the original alone.
    files.changeEffect(copy!, 'rate', [{ emitter: 'flames', path: ['rate'], value: 99 }])
    await flush()
    expect(read(copy!).emitters[0]!.rate).toBe(99)
    expect(read(path).emitters[0]!.rate).toBe(40)
  })

  it('"Start from" replaces the settings with a built-in, keeping the name, as one undo step', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    expect(files.startFrom(path, 'builtin:sparks')).toBe(true)
    await flush()
    expect(read(path).name).toBe('Fire')
    expect(read(path).emitters).not.toEqual(FIRE.emitters)
    undo()
    await flush()
    expect(read(path).emitters).toEqual(FIRE.emitters)
  })
})

describe("the AI's changes and the user's values", () => {
  it('keeps what the user set by hand unless forced, and says so', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    files.changeEffect(path, 'rate', [{ emitter: 'flames', path: ['rate'], value: 60 }])
    expect(files._tunedKeys(path)).toEqual(['flames/rate'])
    aiEdit = true
    const kept = await files.aiChangeEffect(path, { emitters: [{ name: 'flames', rate: 20, spread: 15 }] }, false)
    expect(kept.kept.map((k) => k.value)).toEqual([60])
    expect(read(path).emitters[0]!.rate).toBe(60)
    expect(read(path).emitters[0]!.spread).toBe(15)
    const forced = await files.aiChangeEffect(path, { emitters: [{ name: 'flames', rate: 20 }] }, true)
    expect(forced.kept).toEqual([])
    expect(read(path).emitters[0]!.rate).toBe(20)
    // Forced over: no longer the user's to keep.
    expect(files._tunedKeys(path)).toEqual([])
  })

  it("the AI's own changes are not remembered as the user's, and an undone hand change is forgotten", async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    aiEdit = true
    files.changeEffect(path, 'rate', [{ emitter: 'flames', path: ['rate'], value: 70 }])
    expect(files._tunedKeys(path)).toEqual([])
    aiEdit = false
    files.changeEffect(path, 'size', [{ emitter: 'flames', path: ['size'], value: 0.5 }])
    expect(files._tunedKeys(path)).toEqual(['flames/size'])
    undo()
    expect(files._tunedKeys(path)).toEqual([])
  })

  it('saves what the user set by hand in the file, so it is kept after the editor restarts', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    files.changeEffect(path, 'rate', [{ emitter: 'flames', path: ['rate'], value: 60 }])
    files.changeEffect(path, 'loop', [{ emitter: null, path: ['loop'], value: false }])
    await flush()
    expect(read(path).hand).toEqual({ flames: ['rate'], '@effect': ['loop'] })
    // A restart: nothing in memory, only the file.
    files.reset()
    history.length = 0
    await open(path)
    expect(files._tunedKeys(path)).toEqual(['flames/rate', '/loop'])
    aiEdit = true
    const result = await files.aiChangeEffect(path, { loop: true, emitters: [{ name: 'flames', rate: 5 }] }, false)
    expect(result.kept.map((k) => k.value)).toEqual([false, 60])
    expect(read(path).emitters[0]!.rate).toBe(60)
    expect(read(path).loop).toBe(false)
  })

  it('an old file without a record opens and saves unchanged until a hand change', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    expect(files._tunedKeys(path)).toEqual([])
    aiEdit = true
    files.changeEffect(path, 'rate', [{ emitter: 'flames', path: ['rate'], value: 41 }])
    await flush()
    expect(read(path)).not.toHaveProperty('hand')
  })

  it('removing a part by hand drops its marks; undo brings them back', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    files.changeEffect(path, 'smoke rate', [{ emitter: 'smoke', path: ['rate'], value: 6 }])
    const raw = files.effectFile(path)!.raw!
    files.replaceEffect(path, 'Remove smoke', { ...raw, emitters: (raw.emitters as unknown[]).slice(0, 1) })
    await flush()
    expect(read(path)).not.toHaveProperty('hand')
    undo()
    await flush()
    expect(read(path).hand).toEqual({ smoke: ['rate'] })
  })

  it('reports a mistake in the change without touching the file', async () => {
    const path = 'effects/fire.effect.json'
    await open(path)
    const before = disk.get(path)
    await expect(files.aiChangeEffect(path, { emitters: [{ name: 'flames', lifetime: 'long' }] }, false)).rejects.toThrow(/lifetime/)
    expect(disk.get(path)).toBe(before)
    expect(history).toHaveLength(0)
  })
})

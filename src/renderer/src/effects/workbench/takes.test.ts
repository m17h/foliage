/**
 * The workbench's Takes (takes.ts): keeping a take is one undo step that pins
 * what it changed; Claude's takes reach the strip (or a message when the
 * workbench shows another effect) and keep the user's hand-set values;
 * pins are one undo step each. The bridge, history, shell and scene are fakes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const disk = new Map<string, string>()
const history: { label: string; undo(): void; redo(): void }[] = []
const shell = { screen: 'effect' }
const info = vi.fn()

vi.mock('@/lib/bridge', () => ({
  bridge: {
    invoke: vi.fn(async (channel: string, path: string, text: string) => {
      if (channel !== 'project:writeFile') throw new Error(`unexpected ${channel}`)
      disk.set(path, text)
      return { ok: true }
    }),
    on: vi.fn(() => () => {}),
  },
}))
vi.mock('@/lib/project-files', () => ({ readProjectText: vi.fn(async (path: string) => disk.get(path) ?? null), projectFileUrl: (p: string) => p }))
vi.mock('@/components/ui', () => ({ toast: { error: vi.fn(), success: vi.fn(), info }, Tooltip: () => null }))
vi.mock('@/viewport/handle', () => ({ getViewportHandle: () => null }))
vi.mock('@/store/ai-edits', () => ({ isAiEdit: () => false }))
vi.mock('@/terrain/store', () => ({ pushWorldStep: (_path: string, label: string, custom: { undo(): void; redo(): void }) => history.push({ label, ...custom }) }))
vi.mock('@/store/project', () => ({ projectStore: { getState: () => ({ files: [], project: { path: '/p' } }), subscribe: () => () => {} } }))
vi.mock('@/store/scene', () => ({ sceneStore: { getState: () => ({ doc: { entities: [] }, commit: () => {} }) } }))
vi.mock('@/shell/shell-store', () => ({ shellStore: { getState: () => ({ screen: shell.screen, setScreen: (s: string) => (shell.screen = s) }) } }))

const files = await import('../effect-files')
const { workbenchStore } = await import('./store')
const takes = await import('./takes')
const { setWorkbenchPins } = await import('./pins')
const { makeTakes, isPinned } = await import('@shared/effects/takes')
const { readField } = await import('@shared/effects/edit')

const PATH = 'effects/fire.effect.json'
const FIRE = {
  format: 'foliage.effect',
  version: 1,
  name: 'Fire',
  color: '#ff7a1f',
  emitters: [
    { name: 'flames', rate: 40, lifetime: [0.4, 0.8], speed: [0.6, 1.2], size: [0.3, 0.5], spread: 12, color: ['#fff2c0', '#ffa040', '#c03010'], forces: { gravity: -2, turbulence: 0.8 } },
    { name: 'sparks', rate: 0, bursts: [{ time: 0, count: 20 }], lifetime: 0.6, speed: [2, 4], size: 0.05, color: '#ffd080' },
  ],
  hand: { flames: ['rate'] },
}
const raw = () => files.effectFile(PATH)!.raw!

beforeEach(async () => {
  files.reset()
  disk.clear()
  history.length = 0
  info.mockClear()
  shell.screen = 'effect'
  disk.set(PATH, JSON.stringify(FIRE))
  files.ensureEffectFile(PATH)
  await vi.waitFor(() => expect(files.effectFile(PATH)?.raw).toBeTruthy())
  workbenchStore.getState().open(PATH)
  takes.takesStore.setState({ claude: null, open: false, tab: 'engine' })
})

describe('keeping a take', () => {
  it('changes the effect to it as one undo step, pinning what it changed; undo puts it all back', () => {
    const before = JSON.stringify(raw())
    const take = makeTakes(raw(), { seed: 9 })[0]!
    expect(takes.keepEngineTake(0, 'Bluer, faster', take.ops)).toBe(true)
    expect(history).toHaveLength(1)
    expect(history[0]!.label).toBe('Keep take 1: bluer, faster')
    for (const op of take.ops) {
      expect(readField(raw(), op)).toEqual(op.value)
      expect(isPinned(raw(), op)).toBe(true)
    }
    // What was set by hand before stays set by hand.
    expect(isPinned(raw(), { emitter: 'flames', path: ['rate'] })).toBe(true)
    history[0]!.undo()
    expect(JSON.stringify(raw())).toBe(before)
  })
})

describe("Claude's takes", () => {
  const patches = [{ emitters: [{ name: 'flames', rate: 90, color: ['#ffffff', '#4080ff'] }] }, { duration: 3 }]

  it('show in the strip when the workbench is on that effect, and keep the hand-set values when kept', () => {
    takes.showClaudeTakes({ ref: PATH, name: 'Fire', patches, force: false, ids: [] })
    expect(takes.takesStore.getState()).toMatchObject({ open: true, tab: 'claude' })
    expect(info).not.toHaveBeenCalled()
    expect(takes.keepClaudeTake(0)).toBe(true)
    expect(readField(raw(), { emitter: 'flames', path: ['color'] })).toEqual(['#ffffff', '#4080ff'])
    expect(readField(raw(), { emitter: 'flames', path: ['rate'] })).toBe(40) // set by hand: Claude's take keeps it
    expect(isPinned(raw(), { emitter: 'flames', path: ['color'] })).toBe(true)
    expect(history).toHaveLength(1)
  })

  it('offer to open the workbench when it shows something else', () => {
    shell.screen = 'world'
    takes.showClaudeTakes({ ref: PATH, name: 'Fire', patches, force: false, ids: ['obj'] })
    expect(takes.takesStore.getState().open).toBe(false)
    expect(info).toHaveBeenCalledWith('Claude made 2 takes of Fire', expect.objectContaining({ action: expect.objectContaining({ label: 'See them' }) }))
  })

  it('are merged on the effect as it is now', () => {
    takes.showClaudeTakes({ ref: PATH, name: 'Fire', patches, force: false, ids: [] })
    const claude = takes.takesStore.getState().claude!
    files.changeEffect(PATH, 'Change', [{ emitter: 'sparks', path: ['size'], value: 0.2 }])
    const next = takes.claudeTakeRaw(raw(), claude, 1)!
    expect(next.duration).toBe(3)
    expect(readField(next, { emitter: 'sparks', path: ['size'] })).toBe(0.2)
  })
})

describe('pins', () => {
  it('pin and unpin a setting as one undo step each', () => {
    const speed = { emitter: 'flames', path: ['speed'] }
    expect(setWorkbenchPins([speed], true, 'flames speed')).toBe(true)
    expect(isPinned(raw(), speed)).toBe(true)
    expect(history.at(-1)!.label).toBe('Pin flames speed')
    expect(setWorkbenchPins([speed, { emitter: 'flames', path: ['rate'] }], false, 'flames')).toBe(true)
    expect(raw().hand).toBeUndefined()
    history.at(-1)!.undo()
    expect(isPinned(raw(), speed)).toBe(true)
    // Takes leave pinned settings alone.
    for (const t of makeTakes(raw(), { seed: 2, amount: 1 })) expect(t.ops.some((op) => op.emitter === 'flames' && op.path[0] === 'speed')).toBe(false)
  })
})

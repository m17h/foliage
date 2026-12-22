/**
 * Live numbers in the editor, end to end against the real scanner and writer
 * (main/live-numbers) behind a pretend bridge: a drag changes the running
 * game at once and writes the file on release (one undo step that writes it
 * back and gives the game the old value), a stale game is left alone, the
 * rebuild after a write keeps the game running, a Tuning slider drives a code
 * value, and Claude hears what changed.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostMessage } from '@shared/play'
import type { LiveBuildInfo, LiveWriteRequest } from '@shared/live-numbers/format'
import { scanLiveNumbers, sha1 } from '../../../main/live-numbers/scan'
import { publicNumber, publicScan, rewriteLiveNumber } from '../../../main/live-numbers/write'
import { resolveTarget, planSlider } from '@shared/sliders/apply'
import { parseOn } from '@shared/sliders/address'
import type { Slider } from '@shared/sliders/format'
import { parseGameEnvelope } from '@/play/protocol'

const FILE = 'behaviors/Hero.ts'
const SOURCE = `import { defineBehavior } from 'engine'

const JUMP_POWER = 7

export default defineBehavior({
  name: 'Hero',
  setup({ entity }) {
    const tint = '#ff8800'
    return {
      update(dt: number) {
        entity.position.x += 4.5 * dt
      },
    }
  },
})
`

let text = SOURCE
const writes: string[] = []
let m: typeof import('./store')
let world: typeof import('@/terrain/store')

beforeAll(async () => {
  vi.stubGlobal('window', {
    bridge: {
      invoke: vi.fn(async (channel: string, arg: unknown) => {
        if (channel === 'live:scan') return arg === FILE ? publicScan(scanLiveNumbers(text, FILE)) : null
        if (channel === 'live:write') {
          const request = arg as LiveWriteRequest
          const r = rewriteLiveNumber(text, request)
          if (!r.ok) return { ok: false, error: r.error, scan: publicScan(r.scan) }
          text = r.text
          writes.push(text)
          return { ok: true, scan: publicScan(r.scan), number: publicNumber(r.number), from: r.from, to: r.to }
        }
        return { ok: true, value: null }
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    },
  })
  m = await import('./store')
  world = await import('@/terrain/store')
})

const posted: HostMessage[] = []
const build = (source: string): LiveBuildInfo => ({ shape: 'same', files: { [FILE]: sha1(source) }, values: {} })

beforeEach(() => {
  text = SOURCE
  writes.length = 0
  posted.length = 0
  m.resetLiveNumbers()
  m.connectLiveGame({ post: (message) => (posted.push(message), true), restartGame: () => undefined })
})

const jump = async () => (await m.loadLiveScan(FILE))!.numbers.find((n) => n.label === 'Jump power')!

describe('changing a value by hand', () => {
  it('a drag changes the game at once and writes the file on release, as one undo step', async () => {
    m.setLiveSession(build(SOURCE))
    const n = await jump()
    m.beginLive(n)
    m.previewLive(n, 8)
    m.previewLive(n, 9.5)
    expect(posted.map((p) => (p.type === 'set-live-value' ? p.value : null))).toEqual([8, 9.5])
    expect(writes).toEqual([])
    m.endLive()
    await m.flushLiveWrites()
    expect(text).toBe(SOURCE.replace('const JUMP_POWER = 7', 'const JUMP_POWER = 9.5'))
    expect(m.useLiveNumbers.getState().past.map((s) => [s.before, s.after])).toEqual([[7, 9.5]])
    expect(m.liveChangesSince(0).map((c) => [c.label, c.from, c.to, c.line])).toEqual([['Jump power', '7', '9.5', 3]])
    // The world's Ctrl+Z takes it: the file and the game go back.
    posted.length = 0
    world.worldUndoTarget().undo()
    await m.flushLiveWrites()
    expect(text).toBe(SOURCE)
    expect(posted.some((p) => p.type === 'set-live-value' && p.value === 7)).toBe(true)
    world.worldUndoTarget().redo()
    await m.flushLiveWrites()
    expect(text).toContain('const JUMP_POWER = 9.5')
  })

  it('a value typed past the slider widens it; colors and numbers keep their style', async () => {
    m.setLiveSession(build(SOURCE))
    const n = await jump()
    await m.commitLive(n, 60)
    expect(text).toContain('const JUMP_POWER = 60')
    expect(m.rangeOf(m.useLiveNumbers.getState(), n).max).toBeGreaterThanOrEqual(60)
    const tint = m.useLiveNumbers.getState().scans[FILE]!.numbers.find((x) => x.kind === 'color')!
    await m.commitLive(tint, '#00aa44')
    expect(text).toContain(`const tint = '#00aa44'`)
    // The game reads the color as the code writes it.
    expect(posted.at(-1)).toMatchObject({ type: 'set-live-value', value: '#00aa44', report: true })
  })

  it('leaves a game running older code alone (its values may be elsewhere), and says so', async () => {
    m.setLiveSession(build('// an older version\n'))
    const n = await jump()
    m.previewLive(n, 12)
    expect(posted).toEqual([])
    const s = m.useLiveNumbers.getState()
    expect(m.gameStateOf(s.session, FILE, s.scans[FILE]?.hash)).toBe('stale')
    m.cancelLive()
  })

  it('refuses gently when Claude changed the value meanwhile', async () => {
    m.setLiveSession(null)
    const n = await jump()
    text = text.replace('const JUMP_POWER = 7', 'const JUMP_POWER = 11')
    const ok = await m.commitLive(n, 8)
    expect(ok).toBe(false)
    expect(text).toContain('const JUMP_POWER = 11')
    expect(m.useLiveNumbers.getState().past).toEqual([])
  })

  it('the rebuild after a write only changes values the game has: it keeps running', async () => {
    const before: LiveBuildInfo = { shape: 'S', files: { [FILE]: sha1(SOURCE) }, values: { 'x#a@n0': 7, 'x#b@n0': 1 } }
    m.setLiveSession(before)
    const n = await jump()
    await m.commitLive(n, 9)
    const sent = posted.find((p) => p.type === 'set-live-value')
    expect(sent).toBeTruthy()
    const id = (sent as { id: string }).id
    const after = { shape: 'S', files: { [FILE]: sha1(text) }, values: { ...before.values, [id]: 9 } }
    expect(m.liveValuesOnly({ ...before, values: { ...before.values, [id]: 7 } }, after)).toBe(true)
    // A value the game was not given (Claude changed it), or other code: a restart as before.
    expect(m.liveValuesOnly({ ...before, values: { ...before.values, [id]: 7 } }, { ...after, values: { ...after.values, 'x#b@n0': 2 } })).toBe(false)
    expect(m.liveValuesOnly(before, { ...after, shape: 'T' })).toBe(false)
    // After the write the game's copy and the file agree again for the next drag.
    const s = m.useLiveNumbers.getState()
    expect(m.gameStateOf(s.session, FILE, s.scans[FILE]?.hash)).toBe('running')
  })
})

describe('Tuning sliders on code values', () => {
  it('a build that finishes a step behind what was written keeps later changes reaching the game', async () => {
    m.setLiveSession(build(SOURCE))
    await m.loadLiveScan(FILE)
    const jump = () => m.liveNumber(FILE, 'JUMP_POWER@n0')!
    await m.commitLive(jump(), 9)
    // The build of an earlier change (another file) comes in only now, still with the old text of this one.
    m.adoptLiveBuild(build(SOURCE))
    posted.length = 0
    await m.commitLive(jump(), 11)
    expect(posted.some((p) => p.type === 'set-live-value' && p.value === 11)).toBe(true)
    // Code the game never had is still older code.
    m.adoptLiveBuild(build('something else'))
    posted.length = 0
    await m.commitLive(jump(), 12)
    expect(posted).toEqual([])
  })

  it('a code target is a valid address that resolves to the value and plans a write', async () => {
    const n = await jump()
    const parsed = parseOn(`code:${FILE}`)
    expect(parsed).toEqual({ ok: true, on: { type: 'code', file: FILE } })
    expect(parseOn('code:../outside.ts').ok).toBe(false)
    expect(parseOn('code:notes.txt').ok).toBe(false)
    const ctx = { scenePath: null, doc: null, terrain: () => null, material: () => null, code: (file: string, anchor: string) => m.liveNumber(file, anchor) }
    const target = { on: `code:${FILE}`, field: n.anchor, map: 'set' as const }
    const r = resolveTarget(target, 0, ctx)
    expect(r.error).toBeNull()
    expect(r.kind).toBe('code')
    expect(r.matches[0]).toMatchObject({ key: n.id, value: 7 })
    const slider: Slider = { id: 'jump', label: 'Jump power', kind: 'number', min: 0, max: 20, value: 12, targets: [target] }
    const plan = planSlider(slider, 12, ctx)
    expect(plan.writes).toEqual([{ kind: 'code', key: n.id, segs: [n.anchor], value: 12 }])
    const gone = resolveTarget({ ...target, field: 'nothing@n0' }, 0, ctx)
    expect(gone.error).toMatch(/has no value/)
  })

  it('driving it changes the game while moving and the file when the move ends (no step of its own)', async () => {
    m.setLiveSession(build(SOURCE))
    const n = await jump()
    m.driveLive(n, 10, true)
    expect(writes).toEqual([])
    expect(posted.at(-1)).toMatchObject({ type: 'set-live-value', value: 10 })
    m.driveLive(n, 10, false)
    await m.flushLiveWrites()
    expect(text).toContain('const JUMP_POWER = 10')
    expect(m.useLiveNumbers.getState().past).toEqual([])
    expect(m.liveChangesSince(0).at(-1)).toMatchObject({ label: 'Jump power', from: '7', to: '10' })
  })
})

describe('messages', () => {
  it('validates what the game says about live values', () => {
    const ok = parseGameEnvelope({ channel: 'age-game', message: { type: 'live-value-applied', id: `${FILE}#JUMP_POWER@n0`, reads: 'start', behaviors: ['Hero'] } })
    expect(ok).toMatchObject({ type: 'live-value-applied', reads: 'start' })
    expect(parseGameEnvelope({ channel: 'age-game', message: { type: 'live-value-applied', id: 'x'.repeat(500), reads: 'start', behaviors: [] } })).toBeNull()
    expect(parseGameEnvelope({ channel: 'age-game', message: { type: 'live-value-applied', id: 'a#b', reads: 'sometimes', behaviors: [] } })).toBeNull()
    expect(parseGameEnvelope({ channel: 'age-game', message: { type: 'behaviors-restarted', names: ['Hero'], restarted: 2, failed: 0 } })).toMatchObject({ restarted: 2 })
    expect(parseGameEnvelope({ channel: 'age-game', message: { type: 'behaviors-restarted', names: ['Hero'], restarted: -1, failed: 0 } })).toBeNull()
  })
})

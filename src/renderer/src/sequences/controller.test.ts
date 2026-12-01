/**
 * The editor's sequence preview with the real scene store: the view shows
 * the sequence while its tab is up and the document again (exactly) when it
 * goes; hand moves become keys (one undo step) or stay; the camera is put
 * back; playing in the editor plays its sounds.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window = { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => null } }
})
const handle = vi.hoisted(() => ({
  preview: null as null | ((doc: unknown) => unknown),
  setDocPreview: vi.fn(),
  setPreviewOpacity: vi.fn(),
  viewFrom: vi.fn(),
  saveCamera: vi.fn(() => 'saved-camera'),
  restoreCamera: vi.fn(),
}))
handle.setDocPreview.mockImplementation((fn: null | ((doc: unknown) => unknown)) => (handle.preview = fn))
vi.mock('@/viewport/handle', () => ({ getViewportHandle: () => handle }))
const sounds = vi.hoisted(() => ({ previewSound: vi.fn(async () => undefined) }))
vi.mock('@/sound/preview', () => sounds)

const { createEmptyScene } = await import('@shared/scene')
const { addEntity, createEntity } = await import('@shared/scene-ops')
const { sceneStore } = await import('@/store/scene')
const { editorStore } = await import('@/store/editor')
const { useSequenceView } = await import('./store')
const { keepPending, keyNow, putBackPending, startSequencePreview, togglePlay, usePreviewInfo, _resetSequencePreview } = await import('./controller')
type Entity = import('@shared/scene').Entity
type SceneDoc = import('@shared/scene').SceneDoc
type SequenceComponent = import('@shared/sequence/format').SequenceComponent

const doorSeq: SequenceComponent = {
  length: 2,
  tracks: [
    { target: 'door', property: 'rotation', keys: [{ time: 1, value: [0, 90, 0], ease: 'linear' }] },
    { target: 'door', property: 'sound', keys: [{ time: 0.25, sound: 'builtin:door' }] },
  ],
}

function load(seq: SequenceComponent = doorSeq): void {
  let doc = createEmptyScene('S')
  doc = addEntity(doc, { ...createEntity('box', { id: 'door' }), name: 'Door' })
  doc = addEntity(doc, { ...createEntity('box', { id: 'crate' }), name: 'Crate', transform: { position: [3, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } })
  doc = addEntity(doc, { ...createEntity('camera', { id: 'cam' }), name: 'Cam', transform: { position: [0, 2, 8], rotation: [0, 0, 0], scale: [1, 1, 1] } })
  doc = addEntity(doc, { ...createEntity('empty', { id: 'seq' }), name: 'Door opens', components: { sequence: seq, behaviors: { Sequence: {} } } as Entity['components'] })
  sceneStore.getState().load(doc, 'scenes/main.scene.json', 'raw')
}
const doc = () => sceneStore.getState().doc!
const ent = (d: SceneDoc, id: string) => d.entities.find((e) => e.id === id)!
const shown = () => handle.preview!(doc()) as SceneDoc
const seqOf = () => ent(doc(), 'seq').components.sequence as SequenceComponent
const moveDoor = (rotation: [number, number, number]) => sceneStore.getState().commit('Rotate', (d) => ({ ...d, entities: d.entities.map((e) => (e.id === 'door' ? { ...e, transform: { ...e.transform, rotation } } : e)) }))

beforeEach(() => {
  load()
  editorStore.setState({ bottomTab: 'assets', panels: { ...editorStore.getState().panels, bottom: false } })
  useSequenceView.setState({ id: null, time: 0, playing: false, selected: [], lookThrough: true })
  startSequencePreview()
  vi.clearAllMocks()
  handle.preview = null
})
afterEach(() => {
  useSequenceView.getState().close()
  _resetSequencePreview()
  sceneStore.getState().unload()
})

describe('previewing a sequence in the editor', () => {
  it('shows the sequence while its tab is up and the document again, exactly, when it goes', () => {
    const before = doc()
    useSequenceView.getState().open('seq')
    expect(editorStore.getState().bottomTab).toBe('sequence')
    expect(usePreviewInfo.getState().active).toBe(true)
    useSequenceView.getState().seek(0.5)
    expect(ent(shown(), 'door').transform.rotation).toEqual([0, 45, 0])
    // The document never changed.
    expect(doc()).toBe(before)
    editorStore.getState().setBottomTab('assets')
    expect(handle.setDocPreview).toHaveBeenLastCalledWith(null)
    expect(handle.setPreviewOpacity).toHaveBeenLastCalledWith([])
    expect(usePreviewInfo.getState().active).toBe(false)
    expect(doc()).toBe(before)
    expect(sceneStore.getState().past).toHaveLength(0)
  })

  it('stops showing it when the game plays, the dock closes, or the sequence object is removed', () => {
    useSequenceView.getState().open('seq')
    expect(usePreviewInfo.getState().active).toBe(true)
    editorStore.getState().setPanelVisible('bottom', false)
    expect(usePreviewInfo.getState().active).toBe(false)
    editorStore.getState().showBottomTab('sequence')
    expect(usePreviewInfo.getState().active).toBe(true)
    sceneStore.getState().commit('Delete', (d) => ({ ...d, entities: d.entities.filter((e) => e.id !== 'seq') }))
    expect(usePreviewInfo.getState().active).toBe(false)
    expect(handle.setDocPreview).toHaveBeenLastCalledWith(null)
  })
})

describe('Key', () => {
  it('turns a hand move into a key at the playhead and puts the object back, in one undo step', () => {
    useSequenceView.getState().open('seq')
    useSequenceView.getState().seek(1.5)
    moveDoor([0, 120, 0])
    expect(usePreviewInfo.getState().pending.map((p) => p.property)).toEqual(['rotation'])
    // The view shows where it was put, not the sequence's value.
    expect(ent(shown(), 'door').transform.rotation).toEqual([0, 120, 0])
    keyNow()
    expect(seqOf().tracks[0]!.keys).toEqual([{ time: 1, value: [0, 90, 0], ease: 'linear' }, { time: 1.5, value: [0, 120, 0], hand: true }])
    expect(ent(doc(), 'door').transform.rotation).toEqual([0, 0, 0])
    expect(usePreviewInfo.getState().pending).toEqual([])
    expect(ent(shown(), 'door').transform.rotation).toEqual([0, 120, 0])
    sceneStore.getState().undo()
    expect(seqOf().tracks[0]!.keys).toHaveLength(1)
    expect(ent(doc(), 'door').transform.rotation).toEqual([0, 120, 0])
    expect(usePreviewInfo.getState().pending).toHaveLength(1)
  })

  it('keys a selected object without tracks as it is (Move and Turn in 3D)', () => {
    useSequenceView.getState().open('seq')
    sceneStore.getState().select('crate', 'replace')
    useSequenceView.getState().seek(0)
    keyNow()
    const tracks = seqOf().tracks.filter((t) => t.target === 'crate')
    expect(tracks.map((t) => t.property)).toEqual(['position', 'rotation'])
    expect(tracks[0]!.keys).toEqual([{ time: 0, value: [3, 0, 0], hand: true }])
  })

  it('Keep leaves a hand move as the object’s own place; Put back undoes it', () => {
    useSequenceView.getState().open('seq')
    useSequenceView.getState().seek(1.5)
    moveDoor([0, 10, 0])
    keepPending()
    expect(usePreviewInfo.getState().pending).toEqual([])
    // Now the sequence starts from there.
    useSequenceView.getState().seek(0.5)
    expect(ent(shown(), 'door').transform.rotation[1]).toBeCloseTo(50)
    moveDoor([0, 33, 0])
    expect(usePreviewInfo.getState().pending).toHaveLength(1)
    putBackPending()
    expect(ent(doc(), 'door').transform.rotation).toEqual([0, 10, 0])
  })
})

describe('the camera and playing', () => {
  it('looks through the sequence’s camera and puts the editor camera back after', () => {
    load({ length: 2, tracks: [{ property: 'camera', keys: [{ time: 0, camera: 'cam', lookAt: 'door' }] }] })
    useSequenceView.getState().open('seq')
    expect(handle.saveCamera).toHaveBeenCalled()
    expect(handle.viewFrom).toHaveBeenLastCalledWith([0, 0, 0], [0, 2, 8])
    useSequenceView.getState().setLookThrough(false)
    expect(handle.restoreCamera).toHaveBeenCalledWith('saved-camera')
  })

  it('plays in the editor, playing the sounds it passes, and stops at the end', () => {
    const frames: ((t: number) => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (fn: (t: number) => void) => (frames.push(fn), frames.length))
    vi.stubGlobal('cancelAnimationFrame', () => undefined)
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    useSequenceView.getState().open('seq')
    togglePlay()
    let t = 0
    for (let i = 0; i < 40 && frames.length; i++) {
      t += 100
      frames.shift()!(t)
    }
    expect(sounds.previewSound).toHaveBeenCalledTimes(1)
    expect(sounds.previewSound).toHaveBeenCalledWith('builtin:door', {})
    expect(useSequenceView.getState().playing).toBe(false)
    expect(useSequenceView.getState().time).toBe(2)
    now.mockRestore()
    vi.unstubAllGlobals()
    ;(globalThis as { window?: unknown }).window = { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => null } }
  })
})

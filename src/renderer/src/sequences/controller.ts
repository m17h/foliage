/**
 * The sequence preview in the editor's view: while the Sequence tab shows a
 * sequence (and the game is not playing), the view draws the scene at the
 * playhead (sequences/preview.ts) through the viewport's document preview,
 * looks through the sequence's camera when asked, plays the sounds it
 * passes while playing, and shows the screen fade. The document is never
 * changed by any of it: when the preview stops (another tab, the dock
 * closed, Play, the sequence closed or removed) the view draws the document
 * again and the editor camera goes back where it was.
 *
 * It remembers each object as it was when the preview began (`bases`): a
 * track starts from there, and an object moved by hand since then is a
 * pending change that Key turns into a key (and puts back), Keep accepts as
 * its new place, Put back undoes.
 */
import { create } from 'zustand'
import type { Entity, SceneDoc } from '@shared/scene'
import { checkSequence, isValueProperty, sequenceLength, sequenceOf, type SequenceComponent, type SequenceProblem } from '@shared/sequence/format'
import { ensureTrack, setKey } from '@shared/sequence/edit'
import { keysPassed, sequenceTime, valueAt } from '@shared/sequence/evaluate'
import { withValue, entityValue } from '@shared/sequence/scene-values'
import { toast } from '@/components/ui'
import { sceneStore } from '@/store/scene'
import { editorStore } from '@/store/editor'
import { usePlayStore } from '@/store/play'
import { getViewportHandle } from '@/viewport/handle'
import { previewSound } from '@/sound/preview'
import { applyToEntities } from '@/panels/inspector/edit'
import { keyValue } from './actions'
import { showSequence, trackTarget, type Pending, type SequenceFrame } from './preview'
import { useSequenceView } from './store'

export interface PreviewInfo {
  /** The view shows the sequence now. */
  active: boolean
  pending: Pending[]
  problems: SequenceProblem[]
  /** Screen fade shown over the view (0: none). */
  fade: { amount: number; color: string; style?: string } | null
}

export const usePreviewInfo = create<PreviewInfo>(() => ({ active: false, pending: [], problems: [], fade: null }))

let started = false
let active = false
let bases = new Map<string, Entity>()
let savedCamera: unknown = null
let lastFrame: { doc: SceneDoc; id: string; time: number; selection: readonly string[]; frame: SequenceFrame } | null = null
let raf = 0
let lastTick = 0

const view = () => useSequenceView.getState()

/** The open sequence's object and its sequence (null: none, or removed). */
function openOne(doc: SceneDoc | null): { holder: Entity; seq: SequenceComponent } | null {
  const id = view().id
  const holder = id && doc ? doc.entities.find((e) => e.id === id) : undefined
  const seq = holder ? sequenceOf(holder.components as Record<string, unknown>) : null
  return holder && seq ? { holder, seq } : null
}

function shouldShow(): boolean {
  const editor = editorStore.getState()
  return !!view().id && editor.panels.bottom === true && editor.bottomTab === 'sequence' && usePlayStore.getState().status === 'stopped' && !!openOne(sceneStore.getState().doc)
}

/** The scene at the playhead (worked out once per document, time and selection). */
function frameFor(doc: SceneDoc): SequenceFrame {
  const id = view().id!
  const time = view().time
  const selection = sceneStore.getState().selection
  if (lastFrame && lastFrame.doc === doc && lastFrame.id === id && lastFrame.time === time && lastFrame.selection === selection) return lastFrame.frame
  const frame = showSequence(doc, id, time, bases, selection)
  lastFrame = { doc, id, time, selection, frame }
  return frame
}

/** Objects that are neither in a track nor selected follow the document (a move of them is not the sequence's). */
function updateBases(doc: SceneDoc): void {
  const open = openOne(doc)
  const tracked = new Set<string>()
  if (open) for (const t of open.seq.tracks) {
    const id = trackTarget(t.target, open.holder.id)
    if (id) tracked.add(id)
  }
  const selected = new Set(sceneStore.getState().selection)
  const alive = new Set<string>()
  for (const e of doc.entities) {
    alive.add(e.id)
    if (!bases.has(e.id) || (!tracked.has(e.id) && !selected.has(e.id))) bases.set(e.id, e)
  }
  for (const id of [...bases.keys()]) if (!alive.has(id)) bases.delete(id)
}

function begin(): void {
  active = true
  bases = new Map((sceneStore.getState().doc?.entities ?? []).map((e) => [e.id, e]))
  lastFrame = null
  getViewportHandle()?.setDocPreview?.((doc) => frameFor(doc).doc)
}

function end(): void {
  active = false
  stopLoop()
  const handle = getViewportHandle()
  handle?.setDocPreview?.(null)
  handle?.setPreviewOpacity?.([])
  if (savedCamera !== null) handle?.restoreCamera?.(savedCamera)
  savedCamera = null
  bases = new Map()
  lastFrame = null
  usePreviewInfo.setState({ active: false, pending: [], fade: null })
}

/** Brings the view in line with the playhead, the document and the selection. */
function refresh(): void {
  const show = shouldShow()
  if (!show) {
    if (active) end()
    const open = openOne(sceneStore.getState().doc)
    usePreviewInfo.setState({ problems: open ? checkSequence(open.seq, sceneStore.getState().doc!.entities) : [] })
    if (view().playing) useSequenceView.getState().setPlaying(false)
    return
  }
  if (!active) begin()
  const doc = sceneStore.getState().doc!
  updateBases(doc)
  const handle = getViewportHandle()
  // The view re-derives the shown scene from the document whenever either changes.
  handle?.setDocPreview?.((d) => frameFor(d).doc)
  const frame = frameFor(doc)
  handle?.setPreviewOpacity?.(frame.direct)
  const open = openOne(doc)!
  usePreviewInfo.setState({ active: true, pending: frame.pending, fade: frame.fade, problems: checkSequence(open.seq, doc.entities) })
  if (view().lookThrough && frame.camera && handle) {
    if (savedCamera === null) savedCamera = handle.saveCamera?.() ?? null
    const c = frame.camera
    if (c.flat) handle.viewFrom?.(c.at, undefined, c.half)
    else handle.viewFrom?.(c.at, c.from)
  } else if (savedCamera !== null) {
    handle?.restoreCamera?.(savedCamera)
    savedCamera = null
  }
}

// --- playing in the editor -------------------------------------------------------------------

function stopLoop(): void {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
}

function tick(now: number): void {
  raf = 0
  const st = view()
  const open = openOne(sceneStore.getState().doc)
  if (!st.playing || !open || !active) return
  const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000))
  lastTick = now
  const length = sequenceLength(open.seq)
  const loop = open.seq.loop === true
  const from = st.time
  let to = from + dt
  const ended = !loop && to >= length
  if (ended) to = length
  // Sounds it passes play (preview: waits don't wait, actions don't run).
  for (const track of open.seq.tracks) {
    if (track.property !== 'sound') continue
    const passes = loop && to >= length ? [...keysPassed(track, from, length), ...keysPassed(track, -1, to - length)] : keysPassed(track, from === 0 ? -1 : from, to)
    for (const i of passes) {
      const k = track.keys[i]!
      if (k.sound) void previewSound(k.sound, { ...(k.volume !== undefined ? { volume: k.volume } : {}) }).catch(() => undefined)
    }
  }
  useSequenceView.getState().seek(loop ? sequenceTime(to, length, true) : to)
  if (ended) {
    useSequenceView.getState().setPlaying(false)
    return
  }
  raf = requestAnimationFrame(tick)
}

/** Plays or pauses the preview (from the start when the playhead is at the end). */
export function togglePlay(): void {
  const st = view()
  const open = openOne(sceneStore.getState().doc)
  if (!open) return
  if (st.playing) {
    st.setPlaying(false)
    return
  }
  if (st.time >= sequenceLength(open.seq) - 1e-6) st.seek(0)
  st.setPlaying(true)
}

// --- Key -------------------------------------------------------------------------------------

/**
 * Key: what the user changed by hand since the preview began becomes keys
 * at the playhead (a track is added when there is none) and the objects go
 * back to their own place; with nothing changed, the selected objects' tracks
 * are keyed as they show now (Move and, in 3D, Turn for an object with none).
 */
export function keyNow(): void {
  const doc = sceneStore.getState().doc
  const open = openOne(doc)
  if (!doc || !open) return
  const id = open.holder.id
  const time = Math.round(view().time * 1000) / 1000
  const pending = active ? usePreviewInfo.getState().pending : []
  const at = `${Number(time.toFixed(2))} s`
  if (pending.length) {
    const names = [...new Set(pending.map((p) => p.name))]
    sceneStore.getState().commit(`Key ${names.length === 1 ? names[0] : `${names.length} objects`} at ${at}`, (d) => {
      let seq = sequenceOf(d.entities.find((e) => e.id === id)!.components as Record<string, unknown>)!
      for (const p of pending) {
        const made = ensureTrack(seq, p.id === id ? 'self' : p.id, p.property)
        seq = setKey(made.seq, made.index, time, { value: keyValue(p.value) }).seq
      }
      let next = applyToEntities(d, [id], () => ({ components: { sequence: seq } as Entity['components'] }))
      // The objects go back to their own place: the key holds where they were put.
      for (const p of pending) next = applyToEntities(next, [p.id], (e) => {
        return backPatch(e, p)
      })
      return next
    })
    return
  }
  const selection = sceneStore.getState().selection.filter((s) => s !== id && doc.entities.some((e) => e.id === s))
  if (!selection.length) {
    toast.info('Nothing to key', { description: 'Move, turn or change an object in the view (or select one), then press Key.' })
    return
  }
  const flat = doc.mode === '2d'
  sceneStore.getState().commit(`Key ${selection.length === 1 ? doc.entities.find((e) => e.id === selection[0])!.name : `${selection.length} objects`} at ${at}`, (d) => {
    let seq = sequenceOf(d.entities.find((e) => e.id === id)!.components as Record<string, unknown>)!
    for (const target of selection) {
      const e = d.entities.find((x) => x.id === target)!
      let tracks = seq.tracks.map((t, i) => (trackTarget(t.target, id) === target && isValueProperty(t.property) && t.property !== 'fade' ? i : -1)).filter((i) => i >= 0)
      if (!tracks.length) {
        for (const property of flat ? (['position'] as const) : (['position', 'rotation'] as const)) {
          const made = ensureTrack(seq, target === id ? 'self' : target, property)
          seq = made.seq
        }
        tracks = seq.tracks.map((t, i) => (trackTarget(t.target, id) === target && isValueProperty(t.property) ? i : -1)).filter((i) => i >= 0)
      }
      for (const i of tracks) {
        const track = seq.tracks[i]!
        const base = entityValue(bases.get(target) ?? e, track.property)
        if (base === undefined) continue
        const value = valueAt(track, time, base)
        if (value === null) continue
        seq = setKey(seq, i, time, { value: keyValue(value) }).seq
      }
    }
    return applyToEntities(d, [id], () => ({ components: { sequence: seq } as Entity['components'] }))
  })
}

/** The patch that puts one hand change back (only the part it changed). */
function backPatch(e: Entity, p: Pending) {
  const back = withValue(e, p.property, p.base)
  if (back === e) return null
  if (p.property === 'position' || p.property === 'rotation' || p.property === 'scale') return { transform: back.transform }
  if (p.property === 'visible') return { enabled: back.enabled }
  const key = p.property.startsWith('light.') ? 'light' : (['sprite', 'mesh', 'model'] as const).find((k) => (back.components as Record<string, unknown>)[k] !== (e.components as Record<string, unknown>)[k])
  return key ? { components: { [key]: (back.components as Record<string, unknown>)[key] } as Entity['components'] } : null
}

/** Keeps what was changed by hand as the objects' own place (no key). */
export function keepPending(): void {
  const doc = sceneStore.getState().doc
  if (!doc) return
  for (const p of usePreviewInfo.getState().pending) {
    const e = doc.entities.find((x) => x.id === p.id)
    if (e) bases.set(p.id, e)
  }
  lastFrame = null
  refresh()
}

/** Puts what was changed by hand back where it was when the preview began. One undo step. */
export function putBackPending(): void {
  const pending = usePreviewInfo.getState().pending
  if (!pending.length) return
  sceneStore.getState().commit('Put back', (d) => {
    let next = d
    for (const p of pending) next = applyToEntities(next, [p.id], (e) => {
      return backPatch(e, p)
    })
    return next
  })
}

/** Starts following the stores (once, when the Sequence tab first mounts). */
export function startSequencePreview(): void {
  if (started) return
  started = true
  useSequenceView.subscribe((state, prev) => {
    if (state.playing && !prev.playing) {
      lastTick = performance.now()
      if (!raf) raf = requestAnimationFrame(tick)
    }
    if (!state.playing && prev.playing) stopLoop()
    if (state.id !== prev.id) {
      if (active) end()
    }
    if (state.time !== prev.time || state.id !== prev.id || state.lookThrough !== prev.lookThrough) refresh()
  })
  sceneStore.subscribe((state, prev) => {
    if (state.doc !== prev.doc || state.selection !== prev.selection) refresh()
  })
  editorStore.subscribe((state, prev) => {
    if (state.bottomTab !== prev.bottomTab || state.panels.bottom !== prev.panels.bottom) refresh()
  })
  usePlayStore.subscribe((state, prev) => {
    if (state.status !== prev.status) refresh()
  })
  refresh()
}

/** For tests: forget everything. */
export function _resetSequencePreview(): void {
  if (active) end()
  stopLoop()
  bases = new Map()
  lastFrame = null
}

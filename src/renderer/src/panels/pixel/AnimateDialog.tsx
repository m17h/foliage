/**
 * "Move parts": animation by parts from the core (`animateParts`): each
 * chosen layer is a rigid part drawn once and placed in every new frame
 * (whole-pixel moves stay pixel-identical, turns use clean rotation,
 * squash scales about the pivot, easing between keys), so features never
 * boil. Ready-made motions (bob, breathe, float, sway, hop, shake, spin)
 * with a live preview of the new frames; the result is one undo step.
 * Characters with joints are better as layered characters.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { animateParts } from '@shared/pixel/animate'
import { presetSpec, type MotionPreset } from './motion'
import type { PixelDoc } from '@shared/pixel/format'
import { Button, Checkbox, Dialog, DialogContent, Input, NumberField, SegmentedControl, Slider } from '@/components/ui'
import { cn } from '@/lib/cn'
import { file as pixelFile, setPixelView } from '@/store/pixel'
import { activeFrame, activeLayerId, friendlyError, userReplace } from './actions'
import { composeRect } from './composite'
import { useStudio } from './studio-store'
import { freeAnimationName } from './timeline-model'

type Preset = MotionPreset

const PRESETS: { value: Preset; label: string; hint: string }[] = [
  { value: 'bob', label: 'Bob', hint: 'Up and down a pixel, like breathing while standing' },
  { value: 'breathe', label: 'Breathe', hint: 'Squashes a little and stretches back' },
  { value: 'float', label: 'Float', hint: 'Hovers up and down (ghosts, pickups)' },
  { value: 'sway', label: 'Sway', hint: 'Tilts left and right (plants, flags, hair)' },
  { value: 'squash-hop', label: 'Hop', hint: 'Squash, jump, land: a bouncy hop' },
  { value: 'shake', label: 'Shake', hint: 'Jitters left and right (hit, angry)' },
  { value: 'spin', label: 'Spin', hint: 'One full turn (coins, items)' },
]

interface AnimateState {
  path: string | null
  open(path: string): void
  close(): void
}

export const useAnimateDialog = create<AnimateState>((set) => ({ path: null, open: (path) => set({ path }), close: () => set({ path: null }) }))

export function openAnimate(path: string): void {
  useAnimateDialog.getState().open(path)
}

export function AnimateDialog() {
  const path = useAnimateDialog((s) => s.path)
  const close = useAnimateDialog((s) => s.close)
  const doc = path ? pixelFile(path)?.doc ?? null : null
  const [preset, setPreset] = useState<Preset>('bob')
  const [frames, setFrames] = useState(6)
  const [amount, setAmount] = useState(1)
  const [duration, setDuration] = useState(120)
  const [name, setName] = useState('')
  const [layers, setLayers] = useState<string[]>([])

  useEffect(() => {
    if (!doc || !path) return
    // Part layers by default, else the layer being drawn on.
    const parts = doc.layers.filter((l) => l.visible && l.tags.some((t) => t.startsWith('part:'))).map((l) => l.id)
    setLayers(parts.length ? parts : [activeLayerId(path, doc)])
    setName(freeAnimationName(doc.animations, 'idle'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  const result = useMemo(() => {
    if (!doc || !path || !layers.length) return null
    try {
      return animateParts(doc, presetSpec(preset, layers, { from: activeFrame(path, doc), frames, amount, name: name.trim() || 'motion', duration }))
    } catch (err) {
      return { error: friendlyError(err) }
    }
  }, [doc, path, preset, layers, frames, amount, name, duration])

  if (!path || !doc) return null
  const ok = result && 'doc' in result ? result : null
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        title="Move parts"
        description="New frames where the chosen layers move as solid pieces, so the drawing never wobbles. For creatures, props and simple motion; characters with arms and legs are easier as a layered character."
        size="lg"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!ok}
              onClick={() => {
                if (!ok) return
                const clip = name.trim() || 'motion'
                if (userReplace(path, ok.doc, `Animate “${clip}”`)) {
                  useStudio.getState().patchDoc(path, { frames: ok.frames, animation: clip, playing: true })
                  setPixelView(path, { frame: ok.frames[0]! })
                  close()
                }
              }}
            >
              Add {frames} frames
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <SegmentedControl<Preset> size="sm" fullWidth aria-label="Motion" value={preset} onValueChange={setPreset} options={PRESETS.map((p) => ({ value: p.value, label: p.label, tooltip: p.hint }))} />
          <p className="text-xs text-fg-muted">{PRESETS.find((p) => p.value === preset)!.hint}.</p>
          <Strip doc={ok?.doc ?? null} frames={ok?.frames ?? []} />
          {result && 'error' in result ? <p className="text-xs text-warning">{result.error}</p> : null}
          <div className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-x-3 gap-y-2 text-xs text-fg-muted">
            <span>Frames</span>
            <NumberField value={frames} min={2} max={24} step={1} precision={0} aria-label="Frames" onChange={(v) => setFrames(Math.round(v))} />
            <span>Each frame</span>
            <NumberField value={duration} min={20} max={1000} step={10} precision={0} unit=" ms" aria-label="Frame duration" onChange={(v) => setDuration(Math.round(v))} />
            <span>How much</span>
            <Slider value={amount} min={0.5} max={3} step={0.5} onChange={setAmount} />
            <span>Name</span>
            <Input size="sm" value={name} aria-label="Animation name" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <p className="mb-1 text-xs text-fg-muted">Parts that move</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {doc.layers.map((l) => (
                <Checkbox
                  key={l.id}
                  checked={layers.includes(l.id)}
                  label={l.name}
                  onCheckedChange={(on) => setLayers((cur) => (on ? [...cur, l.id] : cur.filter((x) => x !== l.id)))}
                />
              ))}
            </div>
            <p className="mt-1 text-2xs text-fg-faint">Layers not chosen stay as they are in frame {activeFrame(path, doc)}. Mark body parts with a part name in the layer menu to have them chosen for you.</p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** The new frames side by side, playing. */
function Strip({ doc, frames }: { doc: PixelDoc | null; frames: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 120)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !doc || !frames.length) return
    const f = frames[tick % frames.length]!
    canvas.width = doc.width
    canvas.height = doc.height
    canvas.getContext('2d')!.putImageData(new ImageData(composeRect(doc, f, { x: 0, y: 0, w: doc.width, h: doc.height }), doc.width, doc.height), 0, 0)
  }, [doc, frames, tick])
  const scale = doc ? Math.max(1, Math.min(6, Math.floor(160 / Math.max(doc.width, doc.height)))) : 1
  return (
    <div className={cn('pixel-transparent flex h-[176px] items-center justify-center rounded-md')}>
      {doc ? <canvas ref={ref} aria-label="Preview of the new frames" className="pixel-crisp block" style={{ width: doc.width * scale, height: doc.height * scale }} /> : null}
    </div>
  )
}

/**
 * "Polish shading": the core's `polish` operation (re-shades flat or rough
 * art from the light: shadow and core shadow along each ramp, highlights,
 * reflected light, occlusion, clean clusters, a fitting outline) shown as a
 * before/after of the current frame before anything changes. Meant for
 * drafts and flat colors (a first pass, a conversion, the AI's blocking),
 * not for art someone already shaded by hand.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { applyPixelOps, type PixelOp } from '@shared/pixel/ops'
import { Button, Checkbox, Dialog, DialogContent, SegmentedControl, Spinner } from '@/components/ui'
import { file as pixelFile } from '@/store/pixel'
import { activeFrame, activeLayerId, userApply } from './actions'
import { composeRect } from './composite'
import { scopeOf } from './edit-commands'

interface PolishState {
  path: string | null
  open(path: string): void
  close(): void
}

export const usePolish = create<PolishState>((set) => ({ path: null, open: (path) => set({ path }), close: () => set({ path: null }) }))

export function openPolish(path: string): void {
  usePolish.getState().open(path)
}

type Outline = 'auto' | 'selective' | 'dark' | 'keep'

export function PolishDialog() {
  const path = usePolish((s) => s.path)
  const close = usePolish((s) => s.close)
  const [strength, setStrength] = useState<'1' | '2'>('2')
  const [outline, setOutline] = useState<Outline>('auto')
  const [highlights, setHighlights] = useState(true)
  const [allLayers, setAllLayers] = useState(false)
  const before = useRef<HTMLCanvasElement>(null)
  const after = useRef<HTMLCanvasElement>(null)
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState('')

  const doc = path ? pixelFile(path)?.doc ?? null : null
  const scope = path ? scopeOf(path) : null
  const op = useMemo<PixelOp>(() => ({ op: 'polish', strength: Number(strength), outline, highlights }), [strength, outline, highlights])
  const ops = useMemo(() => {
    if (!doc || !path) return []
    const frame = activeFrame(path, doc)
    const layers = allLayers ? doc.layers.filter((l) => l.visible && !l.locked).map((l) => l.id) : [activeLayerId(path, doc)]
    return layers.map((layer) => ({ ...op, layer, frames: [frame] }))
  }, [doc, path, op, allLayers])

  // Before / after of the current frame, recomputed when an option changes.
  useEffect(() => {
    if (!doc || !path) return
    setBusy(true)
    const timer = setTimeout(() => {
      const frame = activeFrame(path, doc)
      const draw = (canvas: HTMLCanvasElement | null, d: typeof doc) => {
        if (!canvas) return
        canvas.width = d.width
        canvas.height = d.height
        canvas.getContext('2d')!.putImageData(new ImageData(composeRect(d, frame, { x: 0, y: 0, w: d.width, h: d.height }), d.width, d.height), 0, 0)
      }
      draw(before.current, doc)
      try {
        const result = applyPixelOps(doc, ops)
        draw(after.current, result.doc)
        setSummary(result.pixels ? `${result.pixels} pixels change.` : 'Nothing would change.')
      } catch (err) {
        setSummary(err instanceof Error ? err.message.replace(/^Operation \d+ \([^)]*\): /, '') : String(err))
      }
      setBusy(false)
    }, 30)
    return () => clearTimeout(timer)
  }, [doc, path, ops])

  if (!path || !doc) return null
  const scale = Math.max(1, Math.min(8, Math.floor(200 / Math.max(doc.width, doc.height))))
  const box = { width: doc.width * scale, height: doc.height * scale }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        title="Polish shading"
        description="Re-shades the art from the light along each color’s ramp: shadows, highlights, reflected light and clean clusters. Best on drafts and flat colors; art you shaded by hand may lose its look."
        size="md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => {
                if (userApply(path, ops, 'Polish shading')) close()
              }}
            >
              Apply
            </Button>
          </>
        }
      >
        <div className="flex items-start justify-center gap-4">
          {(['Before', 'After'] as const).map((label) => (
            <figure key={label} className="flex flex-col items-center gap-1.5">
              <div className="pixel-transparent flex items-center justify-center rounded-md p-2">
                <canvas ref={label === 'Before' ? before : after} className="pixel-crisp block" style={box} aria-label={`${label} polishing`} />
              </div>
              <figcaption className="text-xs text-fg-muted">{label}</figcaption>
            </figure>
          ))}
        </div>
        <p className="mt-2 flex h-4 items-center justify-center gap-1.5 text-2xs text-fg-subtle">{busy ? <Spinner size={10} label="Working" /> : null}{summary}</p>
        <div className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs text-fg-muted">
          <span>Shadow</span>
          <SegmentedControl size="sm" aria-label="Shadow depth" value={strength} onValueChange={setStrength} options={[{ value: '1', label: 'Soft' }, { value: '2', label: 'Deep' }]} />
          <span>Outline</span>
          <SegmentedControl<Outline>
            size="sm"
            aria-label="Outline"
            value={outline}
            onValueChange={setOutline}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'selective', label: 'Soft' },
              { value: 'dark', label: 'Dark' },
              { value: 'keep', label: 'Keep' },
            ]}
          />
        </div>
        <div className="mt-3 flex gap-4">
          <Checkbox checked={highlights} onCheckedChange={setHighlights} label="Highlights" />
          <Checkbox checked={allLayers} onCheckedChange={setAllLayers} label="Every visible layer" />
        </div>
        <p className="mt-2 text-2xs text-fg-faint">Applies to {allLayers ? 'every visible layer' : scope?.describe.split(',')[0]}, this frame. One step: Undo takes it back.</p>
      </DialogContent>
    </Dialog>
  )
}

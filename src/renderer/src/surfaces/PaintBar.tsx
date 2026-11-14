/**
 * While painting a layer onto an object: the brush family's rail (paint,
 * eraser) and bar (size, strength, Done), like the terrain and place
 * brushes (viewport/brush-kit). [ and ] change the size, E switches the
 * eraser, Esc is Done.
 */
import { useEffect } from 'react'
import { Eraser, Paintbrush } from 'lucide-react'
import { IconButton } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { findEntity } from '@shared/scene-ops'
import { BarDone, BarSlider, BrushBar, BrushRail, RailDivider } from '@/viewport/brush-kit'
import { paintStore, usePaintStore } from './paint-mode'
import { useWorldInFront } from '@/shell/shell-store'

const MIN = 0.02
const MAX = 5
const toSlider = (r: number) => Math.log(r / MIN) / Math.log(MAX / MIN)
const fromSlider = (t: number) => MIN * Math.pow(MAX / MIN, t)

export function PaintBar() {
  const target = usePaintStore((s) => s.target)
  const brush = usePaintStore()
  const name = useSceneStore((s) => (target && s.doc ? findEntity(s.doc, target.entityId)?.name : undefined))
  const selected = useSceneStore((s) => s.selection)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const worldInFront = useWorldInFront()

  // Selecting something else, playing or deleting the object ends painting.
  useEffect(() => {
    if (target && (playing || name === undefined || !selected.includes(target.entityId))) paintStore.getState().stop()
  }, [target, playing, name, selected])

  useEffect(() => {
    if (!target || !worldInFront) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      const s = paintStore.getState()
      if (e.key === 'Escape') {
        s.stop()
        e.stopPropagation()
      } else if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        if (e.shiftKey) s.set({ strength: Math.min(1, Math.max(0.05, Math.round((s.strength + (e.code === 'BracketRight' ? 0.1 : -0.1)) * 100) / 100)) })
        else s.set({ radius: Math.min(MAX, Math.max(MIN, s.radius * (e.code === 'BracketRight' ? 1.15 : 1 / 1.15))) })
        e.preventDefault()
        e.stopPropagation()
      } else if (e.code === 'KeyE' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        s.set({ erase: !s.erase })
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [target, worldInFront])

  if (!target || playing || !worldInFront) return null
  const meters = brush.radius >= 1 ? `${brush.radius.toFixed(1)} m` : `${Math.round(brush.radius * 100)} cm`
  return (
    <>
      <BrushRail label="Paint brush" testId="surface-paint-rail">
        <IconButton label="Paint the layer on" icon={Paintbrush} size="md" tooltipSide="right" pressed={!brush.erase} data-testid="surface-paint-on" onClick={() => brush.set({ erase: false })} />
        <RailDivider />
        <IconButton label="Eraser: take it off again (or hold Shift)" shortcut="E" icon={Eraser} tooltipSide="right" pressed={brush.erase} data-testid="surface-paint-erase" onClick={() => brush.set({ erase: true })} />
      </BrushRail>
      <BrushBar title={`${brush.erase ? 'Erasing on' : 'Painting'} ${name ?? ''}`} testId="surface-paint-bar" label="Paint brush">
        {(compact) => (
          <>
            <BarSlider label="Size" hint="Brush size" shortcut="[ ]" value={toSlider(brush.radius)} onChange={(t) => brush.set({ radius: fromSlider(t) })} text={meters} compact={compact} />
            <BarSlider label="Strength" hint="How strongly each stroke paints" shortcut="Shift+[ ]" min={0.05} max={1} step={0.01} value={brush.strength} onChange={(v) => brush.set({ strength: v })} width="w-20" compact={compact} />
            <BarDone onDone={() => paintStore.getState().stop()} testId="surface-paint-done" />
          </>
        )}
      </BrushBar>
    </>
  )
}

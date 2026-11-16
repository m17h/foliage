/**
 * The splat shaping tools over the viewport, in the brush family's rail and
 * bar (viewport/brush-kit.tsx): Erase, Crop, Lasso and Clean up for the
 * splat, then Paint away collision and Blockers for its collision; the bar
 * says what you are doing, its size (or strength), what to do with a lasso
 * selection, and Done. Same keys as every brush: [ and ] size, Esc is Done.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { BrickWall, Crop, Eraser, Footprints, Lasso, Scissors, Sparkles, Trash, EyeOff } from 'lucide-react'
import { Button, IconButton, NumberField, Switch, Tooltip, toast } from '@/components/ui'
import { usePlayStore } from '@/store/play'
import { useEditorStore } from '@/store/editor'
import { useSceneStore } from '@/store/scene'
import { useWorldInFront } from '@/shell/shell-store'
import { BarDone, BarMore, BarSlider, BrushBar, BrushKeysNote, BrushRail, RailDivider } from '@/viewport/brush-kit'
import { changeEdits, readEdits } from '../world/level'
import { normalizeSplat } from '@shared/splat/component'
import { findEntity } from '@shared/scene-ops'
import { closeSplatShaping, shapingStore, type ShapingTool } from './shaping-store'
import { applyRealSize, lassoPath, syncShapingTool, actOnSelection } from './tools'
import { create } from 'zustand'

const useShaping = <T,>(pick: (s: ReturnType<typeof shapingStore.getState>) => T) => {
  const [value, setValue] = useState(() => pick(shapingStore.getState()))
  useEffect(() => shapingStore.subscribe((s) => setValue(() => pick(s))), [pick])
  return value
}

const RAIL: { tool: ShapingTool; icon: typeof Eraser; label: string }[] = [
  { tool: 'erase', icon: Eraser, label: 'Erase: brush over parts of the splat to remove them' },
  { tool: 'crop', icon: Crop, label: 'Crop: drag a rectangle over the floor to keep only what is inside (Shift: remove it)' },
  { tool: 'lasso', icon: Lasso, label: 'Lasso: draw around something, then delete, hide or split it off' },
  { tool: 'clean', icon: Sparkles, label: 'Clean up: remove floaters and haze' },
]
const COLLISION_RAIL: { tool: ShapingTool; icon: typeof Eraser; label: string }[] = [
  { tool: 'unsolid', icon: Footprints, label: 'Paint away collision: nothing solid where you brush' },
  { tool: 'blocker', icon: BrickWall, label: 'Blocker: drag on the floor for an invisible wall' },
]

const TITLES: Record<ShapingTool, string> = {
  erase: 'Erasing',
  crop: 'Cropping',
  lasso: 'Lasso',
  clean: 'Cleaning up',
  unsolid: 'Removing collision',
  blocker: 'Adding blockers',
  floor: 'Click the floor',
  size: 'Real size',
}

const cleanUi = create<{ applied: boolean }>(() => ({ applied: false }))

function sizeText(r: number): string {
  return r < 1 ? `${Math.round(r * 100)} cm` : `${r.toFixed(1)} m`
}

export function ShapingOverlay() {
  const id = useShaping((s) => s.id)
  const tool = useShaping((s) => s.tool)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const flat = useEditorStore((s) => s.viewMode === '2d')
  const worldInFront = useWorldInFront()
  const selection = useSceneStore((s) => s.selection)
  const exists = useSceneStore((s) => !!(id && s.doc && findEntity(s.doc, id)))

  useEffect(() => syncShapingTool(), [])
  // Another selection (or the splat gone) puts the tools away.
  useEffect(() => {
    if (id && (!exists || !selection.includes(id))) closeSplatShaping()
  }, [id, exists, selection])
  useEffect(() => {
    if (!id) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      const s = shapingStore.getState()
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        const up = e.code === 'BracketRight'
        if (e.shiftKey) shapingStore.setState({ strength: Math.min(1, Math.max(0, Math.round((s.strength + (up ? 0.1 : -0.1)) * 10) / 10)) })
        else shapingStore.setState({ radius: Math.min(5, Math.max(0.05, s.radius * (up ? 1.25 : 0.8))) })
        e.preventDefault()
        e.stopPropagation()
      } else if (e.code === 'KeyE' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        shapingStore.setState({ tool: 'erase' })
        e.preventDefault()
        e.stopPropagation()
      } else if (e.code === 'Escape' && !e.defaultPrevented) {
        if (s.selection) shapingStore.setState({ selection: null })
        else closeSplatShaping()
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [id])

  if (!id || playing || flat || !worldInFront) return null
  return (
    <>
      <BrushRail label="Splat shaping tools" testId="splat-shaping-rail">
        {RAIL.map((r) => (
          <IconButton key={r.tool} label={r.label} icon={r.icon} size="md" tooltipSide="right" pressed={tool === r.tool} data-testid={`splat-tool-${r.tool}`} onClick={() => shapingStore.setState({ tool: r.tool, selection: null })} />
        ))}
        <RailDivider />
        {COLLISION_RAIL.map((r) => (
          <IconButton key={r.tool} label={r.label} icon={r.icon} size="md" tooltipSide="right" pressed={tool === r.tool} data-testid={`splat-tool-${r.tool}`} onClick={() => shapingStore.setState({ tool: r.tool, selection: null })} />
        ))}
      </BrushRail>
      <Bar id={id} tool={tool} />
      <LassoPath />
    </>
  )
}

function Bar({ id, tool }: { id: string; tool: ShapingTool }) {
  const radius = useShaping((s) => s.radius)
  const strength = useShaping((s) => s.strength)
  const selection = useShaping((s) => s.selection)
  const points = useShaping((s) => s.points)
  const [metres, setMetres] = useState(2)
  const applied = cleanUi((s) => s.applied)
  const before = useShaping((s) => s.before)
  const title = selection ? 'Selected' : TITLES[tool]
  return (
    <BrushBar title={title} testId="splat-shaping-bar" label="Splat shaping">
      {(compact) => (
        <>
          {tool === 'erase' || tool === 'unsolid' ? (
            <BarSlider label="Size" hint="Brush size" shortcut="[ ]" min={0.05} max={3} step={0.01} value={radius} onChange={(v) => shapingStore.setState({ radius: v })} text={sizeText(radius)} compact={compact} />
          ) : null}
          {tool === 'lasso' && selection ? (
            <>
              <Button size="sm" variant="secondary" icon={Trash} onClick={() => void actOnSelection('delete')}>Delete</Button>
              <Tooltip content="Hidden parts stay in the splat's edits and can be shown again">
                <Button size="sm" variant="secondary" icon={EyeOff} onClick={() => void actOnSelection('hide')}>Hide</Button>
              </Tooltip>
              <Button size="sm" variant="secondary" icon={Scissors} onClick={() => void actOnSelection('split')}>Split off</Button>
            </>
          ) : tool === 'lasso' ? (
            <span className="text-xs text-fg-subtle">Draw around what you want</span>
          ) : null}
          {tool === 'crop' ? <span className="text-xs text-fg-subtle">Drag over the floor{compact ? '' : ' (Shift: cut away)'}</span> : null}
          {tool === 'blocker' ? <span className="text-xs text-fg-subtle">Drag on the floor</span> : null}
          {tool === 'floor' ? <span className="text-xs text-fg-subtle">Click a floor of the splat</span> : null}
          {tool === 'size' ? (
            points.length < 2 ? (
              <span className="text-xs text-fg-subtle">Click {points.length ? 'the second' : 'two'} point{points.length ? '' : 's'} (a doorway, a table)</span>
            ) : (
              <>
                <NumberField aria-label="Real distance" value={metres} min={0.01} step={0.1} unit="m" onChange={setMetres} className="w-20" />
                <Button size="sm" variant="primary" onClick={() => applyRealSize(metres)}>Set size</Button>
              </>
            )
          ) : null}
          {tool === 'clean' ? (
            <>
              <BarSlider label="Strength" hint="How much haze and how big floaters are removed" shortcut="Shift+[ ]" min={0} max={1} step={0.05} value={strength} onChange={(v) => shapingStore.setState({ strength: v })} text={`${Math.round(strength * 100)}%`} compact={compact} />
              <Button size="sm" variant="primary" onClick={() => void applyClean(id, strength).then(() => cleanUi.setState({ applied: true }))}>{applied ? 'Update' : 'Clean up'}</Button>
              {applied ? (
                <Tooltip content="Show the splat as it was, to compare">
                  <label className="flex shrink-0 items-center gap-1.5 text-xs text-fg-muted">
                    <Switch checked={before} onCheckedChange={(on) => void compareClean(id, on)} aria-label="Before" />
                    {compact ? null : 'Before'}
                  </label>
                </Tooltip>
              ) : null}
            </>
          ) : null}
          <BarMore testId="splat-shaping-more">
            <p className="leading-4 text-fg-subtle">Every change is one undo step and is kept as an edit beside the splat file: the file itself is never changed. "Save as new file" in the splat's menu bakes the edits.</p>
            <BrushKeysNote strength={tool === 'clean'} erase={false} />
          </BarMore>
          <BarDone onDone={closeSplatShaping} testId="splat-shaping-done" />
        </>
      )}
    </BrushBar>
  )
}

/** Adds (or updates) the clean-up op. */
async function applyClean(id: string, strength: number): Promise<void> {
  const edits = await changeEdits(id, 'Clean up the splat', (e) => {
    const at = e.ops.findIndex((o) => o.op === 'clean')
    const op = { op: 'clean' as const, strength, label: 'Clean up' }
    if (at >= 0) e.ops[at] = op
    else e.ops.unshift(op)
    return e
  })
  shapingStore.setState({ before: false })
  if (edits) toast.success('Cleaned up', { description: 'Floaters and haze are gone. Turn on "Before" to compare.' })
}

/** Before/after: turns the clean-up op off and on (each switch is a step of the world's undo, like any edit). */
async function compareClean(id: string, showBefore: boolean): Promise<void> {
  shapingStore.setState({ before: showBefore })
  await changeEdits(id, showBefore ? 'Show before clean up' : 'Show after clean up', (e) => {
    for (const o of e.ops) if (o.op === 'clean') o.enabled = showBefore ? false : undefined
    return e
  })
}

function LassoPath() {
  const points = useSyncExternalStore(
    (fn) => {
      lassoPath.listeners.add(fn)
      return () => lassoPath.listeners.delete(fn)
    },
    () => lassoPath.points,
  )
  if (points.length < 2) return null
  return (
    <svg className="pointer-events-none absolute inset-0 z-10 size-full" aria-hidden>
      <polygon points={points.map((p) => p.join(',')).join(' ')} fill="rgba(94,234,212,0.12)" stroke="rgb(94,234,212)" strokeWidth={1.5} strokeDasharray="5 3" />
    </svg>
  )
}

/** Reads a splat's edits (for the inspector's edits list). */
export async function editsOf(id: string) {
  const doc = useSceneStore.getState().doc
  const e = doc ? findEntity(doc, id) : undefined
  const c = e ? normalizeSplat((e.components as { splat?: unknown }).splat) : null
  return c ? (await readEdits(c)).edits : null
}

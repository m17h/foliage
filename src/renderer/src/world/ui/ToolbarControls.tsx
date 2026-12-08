/**
 * The viewport toolbar's placing controls: the place brush button (the one
 * always-visible placing control, 3D only) and the Placing rows of Tool
 * options (stick to surfaces, lean with the ground, sides snap together).
 */
import { PaintbrushVertical } from 'lucide-react'
import { Field, IconButton, Switch, Tooltip } from '@/components/ui'
import { shortcutOf } from '@/shell/commands'
import { runCommand } from '@/shell/commands'
import { useEditorStore } from '@/store/editor'
import { useSceneStore } from '@/store/scene'
import { usePlacing } from '../placing-store'

export function BrushButton() {
  const brush = usePlacing((s) => s.brush)
  const flat = useEditorStore((s) => s.viewMode === '2d')
  const is2d = useSceneStore((s) => s.doc?.mode === '2d')
  if (flat || is2d) return null
  return (
    <IconButton
      label={brush ? 'Put the place brush away' : 'Place brush: paint objects onto any surface'}
      icon={PaintbrushVertical}
      shortcut={shortcutOf('world.brush')}
      pressed={brush}
      data-testid="toolbar-place-brush"
      onClick={() => runCommand('world.brush')}
    />
  )
}

/** 2D Tool options: whether dropped art comes with Collision (3D has it among the placing options). */
export function SolidDropsRow() {
  const solid = usePlacing((s) => s.solidDrops)
  const set = usePlacing((s) => s.set)
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-fg-muted">
      <Tooltip content="Solid-looking images and models dropped into a platformer scene get Collision. Remove Collision in the inspector to walk through one.">
        <span>Dropped art is solid</span>
      </Tooltip>
      <Switch checked={solid} onCheckedChange={(v) => set({ solidDrops: v })} aria-label="Dropped art is solid" />
    </div>
  )
}

export function PlacingOptions() {
  const stick = usePlacing((s) => s.stickToSurfaces)
  const lean = usePlacing((s) => s.lean)
  const sides = usePlacing((s) => s.snapSides)
  const set = usePlacing((s) => s.set)
  const solid = usePlacing((s) => s.solidDrops)
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-2 [--field-label-width:132px]">
      <span className="text-sm font-semibold text-fg">Placing</span>
      <Field label="Stick to surfaces" hint="Moving an object slides it along whatever is under the pointer. Shift does the opposite while you drag.">
        <Switch checked={stick} onCheckedChange={(v) => set({ stickToSurfaces: v })} aria-label="Stick to surfaces" />
      </Field>
      <Field label="Lean with the ground" hint="Things that stand on a slope tilt to follow it">
        <Switch checked={lean} onCheckedChange={(v) => set({ lean: v })} aria-label="Lean with the ground" />
      </Field>
      <Field label="Sides snap together" hint="Moving an object lines its sides up with nearby objects, so walls and floors click together. Hold Ctrl to move freely.">
        <Switch checked={sides} onCheckedChange={(v) => set({ snapSides: v })} aria-label="Sides snap together" />
      </Field>
      <Field label="Dropped art is solid" hint="Models and solid-looking images dropped into the world get Collision, like Shapes from the Add menu. The note after a drop says which, with one click to change it; your choice is kept for that art.">
        <Switch checked={solid} onCheckedChange={(v) => set({ solidDrops: v })} aria-label="Dropped art is solid" />
      </Field>
    </div>
  )
}

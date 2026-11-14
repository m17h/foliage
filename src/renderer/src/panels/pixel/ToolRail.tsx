/** The Pixel Studio's tool strip (left of the canvas) with the two current colors at its foot. */
import { ArrowLeftRight } from 'lucide-react'
import { toHex } from '@shared/pixel/color'
import { IconButton, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useDocField, useDocUi } from './hooks'
import { useStudio } from './studio-store'
import { TOOLS } from './tool-defs'

export function ToolRail({ path }: { path: string }) {
  const tool = useStudio((s) => s.tool)
  const setTool = useStudio((s) => s.setTool)
  let lastGroup = ''
  return (
    <nav aria-label="Tools" className="flex w-10 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-line bg-panel py-1.5">
      {TOOLS.map((t) => {
        const divider = lastGroup && lastGroup !== t.group
        lastGroup = t.group
        return (
          <div key={t.id} className="flex flex-col items-center">
            {divider ? <span aria-hidden className="mb-1 h-px w-5 bg-line" /> : null}
            <IconButton
              label={`${t.label}: ${t.description}`}
              icon={t.icon}
              shortcut={t.shortcut}
              tooltipSide="right"
              pressed={tool === t.id}
              onClick={() => setTool(t.id)}
            />
          </div>
        )
      })}
      <span className="flex-1" />
      <ColorChips path={path} />
    </nav>
  )
}

/** First and second color, overlapping like in paint programs; click the arrows (or press X) to swap. */
export function ColorChips({ path }: { path: string }) {
  const palette = useDocField(path, (d) => d.palette)
  const ui = useDocUi(path)
  const patchDoc = useStudio((s) => s.patchDoc)
  const swatch = (value: number) => {
    const c = value ? palette?.[value - 1] : null
    return c ? { background: toHex(c.color) } : undefined
  }
  const name = (value: number) => (value ? (palette?.[value - 1]?.name ?? 'missing') : 'transparent')
  return (
    <div className="relative mb-1 flex w-8 flex-col items-center gap-1">
      <div className="relative h-8 w-8">
      <Tooltip content={`First color: ${name(ui.primary)}`} side="right">
        <span
          role="img"
          aria-label={`First color: ${name(ui.primary)}`}
          className={cn('absolute top-0 left-0 z-10 size-5 rounded-sm border border-line-strong shadow-[0_0_0_1px_var(--color-panel)]', !ui.primary && 'pixel-transparent')}
          style={swatch(ui.primary)}
        />
      </Tooltip>
      <Tooltip content={`Second color: ${name(ui.secondary)}`} side="right">
        <span
          role="img"
          aria-label={`Second color: ${name(ui.secondary)}`}
          className={cn('absolute top-3 left-3 size-5 rounded-sm border border-line-strong', !ui.secondary && 'pixel-transparent')}
          style={swatch(ui.secondary)}
        />
      </Tooltip>
      </div>
      <IconButton
        label="Swap the two colors"
        shortcut="X"
        icon={ArrowLeftRight}
        size="sm"
        tooltipSide="right"
        onClick={() => patchDoc(path, (u) => ({ primary: u.secondary, secondary: u.primary }))}
      />
    </div>
  )
}

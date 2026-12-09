/**
 * The project's effect style by hand (effect-style.ts): a small card with
 * the palette its effects use, their look (soft or chunky), how big
 * particles are in pixel art, and the particle budget of a scene with this
 * scene's count against it. Opened from "Effect style…" in the inspector's
 * Effect section and the effect picker; Claude reads and writes the same
 * file (effects/style.json).
 */
import { useMemo, useState } from 'react'
import { Palette } from 'lucide-react'
import { BUILTIN_PALETTE_NAMES, isPaletteFile } from '@shared/effects/picture'
import { EFFECT_LOOKS, isPlainStyle, type EffectLook } from '@shared/effects/style'
import { Button, Field, NumberField, Popover, PopoverContent, PopoverTrigger, SegmentedControl, Select, Slider, toast, type SelectOptionEntry } from '@/components/ui'
import { cn } from '@/lib/cn'
import { getFileIndex } from '@/panels/assets/file-index'
import { useProjectStore } from '@/store/project'
import { editorPictures } from './pictures'
import { setEffectStyle, useProjectEffectStyle } from './effect-style'
import { useSceneParticleBudget } from './scene-budget'

const NONE = '\u0000none'
const LOOK_LABELS: Record<EffectLook, string> = { soft: 'Soft', chunky: 'Chunky' }
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const capital = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

function PaletteChoice() {
  const { style } = useProjectEffectStyle()
  const files = useProjectStore((s) => s.files)
  const [busy, setBusy] = useState(false)
  const project = useMemo(
    () =>
      getFileIndex(files)
        .all.filter((n) => n.kind === 'file' && isPaletteFile(n.path))
        .map((n) => n.path.replaceAll('\\', '/'))
        .sort((a, b) => Number(b.endsWith('.pixelstyle.json')) - Number(a.endsWith('.pixelstyle.json')) || a.localeCompare(b)),
    [files],
  )
  const value = style.palette === undefined ? NONE : Array.isArray(style.palette) ? 'colors' : style.palette
  const options = useMemo<SelectOptionEntry[]>(() => {
    const out: SelectOptionEntry[] = [{ value: NONE, label: 'Each effect’s own colors' }]
    if (value === 'colors') out.push({ value: 'colors', label: 'A list of colors' })
    if (value !== NONE && value !== 'colors' && !BUILTIN_PALETTE_NAMES.includes(value) && !project.includes(value)) out.push({ value, label: basename(value) })
    out.push('separator', { group: 'Built-in palettes', options: BUILTIN_PALETTE_NAMES.map((n) => ({ value: n, label: capital(n) })) })
    if (project.length) out.push({ group: 'This project', options: project.map((p) => ({ value: p, label: basename(p).replace(/\.(pixel|pixelstyle)\.json$/i, '') })) })
    return out
  }, [value, project])
  const pick = async (v: string) => {
    if (v === 'colors' || v === value) return
    if (v === NONE) return setEffectStyle({ palette: undefined }, 'Effects keep their own colors')
    if (isPaletteFile(v)) {
      setBusy(true)
      const colors = await editorPictures.paletteColors(v).catch(() => null)
      setBusy(false)
      if (!colors?.length) {
        toast.error('That palette could not be read', { description: `${basename(v)} has no colors effects can use.` })
        return
      }
    }
    setEffectStyle({ palette: v }, `Use the ${basename(v).replace(/\.(pixel|pixelstyle)\.json$/i, '')} palette for effects`)
  }
  return (
    <Field label="Palette" hint="The colors new effects are made in (Make my own, Draw your own…, Claude)">
      <Select value={value} options={options} disabled={busy} className="flex-1" aria-label="Effect palette" onValueChange={(v) => void pick(v)} />
    </Field>
  )
}

/** The card's rows (inside the popover). */
export function EffectStyleCard() {
  const { style, error } = useProjectEffectStyle()
  const scene = useSceneParticleBudget()
  return (
    <div className="flex flex-col gap-1" data-testid="effect-style-card">
      <div className="pb-1">
        <div className="text-sm font-medium text-fg">Effect style</div>
        <p className="text-xs text-fg-muted">How this game’s effects look. New effects follow it; each effect stays yours to change.</p>
      </div>
      {error ? <p className="pb-1 text-xs text-warning">{error} The default style is used until it is fixed.</p> : null}
      <PaletteChoice />
      <Field label="Look" hint={style.look === 'chunky' ? 'Pixel art moves in steps (12 a second) with fewer shades, like hand-drawn effects' : 'Pixel art moves smoothly with soft shading'}>
        <SegmentedControl<EffectLook>
          value={style.look}
          options={EFFECT_LOOKS.map((l) => ({ value: l, label: LOOK_LABELS[l] }))}
          fullWidth
          className="flex-1"
          aria-label="Look"
          onValueChange={(look) => setEffectStyle({ look }, look === 'chunky' ? 'Make effects chunky' : 'Make effects soft')}
        />
      </Field>
      <Field label="Pixel size" hint="How big particles are drawn in pixel art: 1 as made, 2 twice as big">
        <Slider
          value={style.pixelSize}
          min={0.5}
          max={3}
          step={0.25}
          withInput
          precision={2}
          unit="×"
          className="flex-1"
          aria-label="Pixel size"
          onCommit={(v) => setEffectStyle({ pixelSize: v }, 'Change the pixel size of effects')}
          onChangeEnd={(v) => setEffectStyle({ pixelSize: v }, 'Change the pixel size of effects')}
        />
      </Field>
      <Field label="Budget" hint="Particles the effects placed in one scene may reach together; above it the editor warns">
        <NumberField
          value={style.budget}
          min={50}
          max={100_000}
          step={100}
          precision={0}
          className="flex-1"
          aria-label="Particle budget"
          onCommit={(v) => setEffectStyle({ budget: Math.round(v) }, 'Change the particle budget')}
          onScrubEnd={(v) => setEffectStyle({ budget: Math.round(v) }, 'Change the particle budget')}
        />
      </Field>
      {scene ? (
        <p className={cn('px-1 pt-1 text-xs', scene.over ? 'text-warning' : 'text-fg-muted')} data-testid="effect-style-scene">
          {scene.total === 0 ? 'This scene has no placed effects.' : `This scene’s effects can reach about ${scene.total.toLocaleString()} particles together${scene.over ? ', over the budget.' : '.'}`}
        </p>
      ) : null}
    </div>
  )
}

/** "Effect style…": opens the card. */
export function EffectStyleButton({ className, variant = 'ghost', label = 'Effect style…' }: { className?: string; variant?: 'ghost' | 'secondary'; label?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant={variant} icon={label === 'Effect style…' ? Palette : undefined} className={className} data-testid="effect-style-open">
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(360px,calc(100vw-32px))]">
        <EffectStyleCard />
      </PopoverContent>
    </Popover>
  )
}

/** The Effect section's line about the project's effect style, with the card one click away. */
export function EffectStyleRow() {
  const { style, exists } = useProjectEffectStyle()
  const palette = style.palette === undefined ? null : typeof style.palette === 'string' ? capital(basename(style.palette).replace(/[.](pixel|pixelstyle)[.]json$/i, '')) : 'Own colors'
  const words = !exists || isPlainStyle(style) ? 'not set' : [palette, style.look === 'chunky' ? 'chunky' : null].filter(Boolean).join(', ') || 'soft'
  return (
    <div className="flex items-center gap-2 px-1 pt-2" data-testid="effect-style-row">
      <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">Game’s effect style: {words}</span>
      <EffectStyleButton label="Change…" />
    </div>
  )
}

/** The warning when the open scene's effects can reach more particles than the budget (shown in the Effect section). */
export function SceneBudgetWarning() {
  const scene = useSceneParticleBudget()
  if (!scene?.over) return null
  return (
    <div className="flex flex-col gap-0.5 px-1 pt-1" data-testid="effect-budget-warning">
      <p className="text-xs text-warning">
        This scene’s effects can reach about {scene.total.toLocaleString()} particles, more than the budget of {scene.budget.toLocaleString()}. Lower their amount, or raise the budget.
      </p>
      <div className="flex justify-end">
        <EffectStyleButton label="Budget…" />
      </div>
    </div>
  )
}

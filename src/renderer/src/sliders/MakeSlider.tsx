/**
 * "Make a slider for this": any setting wrapped in `SliderSource` offers, on
 * right-click, to become a slider (starting exactly where the setting is,
 * so nothing moves) or to follow an existing slider ("Add to slider ▸").
 * Used by the inspector's fields, behavior parameters, the Look and the
 * terrain section.
 */
import type { ReactNode } from 'react'
import { Eye, Palette, SlidersHorizontal, SunMedium } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { isOriginalId } from '@/world/originals'
import { revealSliders, useSlidersStore } from './store'
import { useDrivenBy } from './driven'
import { useSlidersPanel } from './describe'
import { addSettingToSlider, makeSliderFor, type SettingAddress } from './actions'

export type { SettingAddress }

/** Marks a field setter with the component field it writes (the inspector's `setField`). */
export interface SliderFieldTag {
  /** The range a slider made from it starts with, when the value alone cannot say (a turn at 0°). */
  sliderField?: { component: string; field: string; min?: number; max?: number; step?: number; unit?: string }
}

/** The address of a bound inspector field, when its setter says what it writes. */
export function boundAddress(ids: readonly string[], apply: unknown, label: string): SettingAddress | null {
  const tag = (apply as SliderFieldTag | null)?.sliderField
  if (!tag || !ids.length) return null
  const { min, max, step, unit } = tag
  return { on: ids.slice(0, 24).map((id) => `object:${id}`), field: `${tag.component}.${tag.field}`, label, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(step !== undefined ? { step } : {}), ...(unit !== undefined ? { unit } : {}) }
}

/** The dotted field an environment patch writes ({ fog: { amount } } -> "fog.amount"). */
export function patchField(patch: Record<string, unknown>): string | null {
  const keys = Object.keys(patch)
  if (keys.length !== 1) return null
  const key = keys[0]!
  const value = patch[key]
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const inner = patchField(value as Record<string, unknown>)
    return inner ? `${key}.${inner}` : null
  }
  return key
}

const SEP = '\u0000'

/** The quiet mark on a driven setting: hover says which slider, click shows it in the Tuning panel. */
export function DrivenMark({ ids }: { ids: string[] }) {
  const labels = useSlidersStore((s) => ids.map((id) => s.doc.sliders.find((x) => x.id === id)?.label ?? id).join(SEP))
  const handEdited = useSlidersStore((s) => ids.some((id) => s.handEdited.includes(id)))
  if (!ids.length) return null
  const names = labels.split(SEP)
  const text =
    (names.length === 1 ? `Driven by '${names[0]}' in Tuning` : `Driven by ${names.map((n) => `'${n}'`).join(', ')}`) +
    (handEdited ? '. Your change stays until the slider moves again.' : '. Your changes become its new starting point.')
  return (
    <Tooltip content={text}>
      <button
        type="button"
        aria-label={text}
        data-testid="driven-mark"
        className="-ml-0.5 flex size-4 shrink-0 items-center justify-center self-center rounded-sm text-accent-hover/80 hover:bg-hover hover:text-accent-hover"
        onClick={() => {
          useSlidersPanel.getState().setOpen(true)
          useSlidersPanel.getState().setCollapsed(false)
          revealSliders(ids)
        }}
      >
        <SlidersHorizontal size={11} strokeWidth={2} aria-hidden />
      </button>
    </Tooltip>
  )
}

export function SliderSource({
  address,
  children,
  className,
  menuLabel,
  color,
  choices,
}: {
  address: SettingAddress | null
  children: ReactNode
  className?: string
  /** Instead of "Make a slider for this" (rows that hold several settings say which). */
  menuLabel?: string
  /** A color setting: also offer a plain color slider (the default is a hue slider). */
  color?: boolean
  /** Several settings in one control (a vector's axes): one "Make a slider for …" each, instead of the address's own. */
  choices?: { label: string; address: SettingAddress }[]
}) {
  const connected = useSlidersStore((s) => s.connected && !s.loading)
  const sliders = useSlidersStore((s) => s.doc.sliders)
  const driven = useDrivenBy(address)
  // Sliders drive objects of the scene, not a reusable object's file (world/originals.ts).
  if (!address || !connected || address.on.some((on) => isOriginalId(on.slice('object:'.length)))) return <div className={cn('flex min-w-0 flex-1', className)}>{children}</div>
  // A color: the plain slider turns its hue, and the menu says so; a color control and brightness are beside it.
  const made = choices ?? [{ label: menuLabel ?? (color ? 'Make a hue slider for this' : 'Make a slider for this'), address }]
  // A color: the color control first (what fits it), then a hue and a brightness slider.
  const colorFirst = color && !choices
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className={cn('flex min-w-0 flex-1', driven.length && !className?.includes('gap-') && 'gap-1', className)} data-slider-source={address.field} data-driven={driven.length ? '' : undefined}>
          {driven.length ? <DrivenMark ids={driven} /> : null}
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {driven.length ? (
          <>
            <ContextMenuItem
              icon={Eye}
              onSelect={() => {
                useSlidersPanel.getState().setOpen(true)
                useSlidersPanel.getState().setCollapsed(false)
                revealSliders(driven)
              }}
            >
              Show the slider that drives this
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        {colorFirst ? (
          <ContextMenuItem icon={Palette} onSelect={() => void makeSliderFor(address, { hue: false })}>
            Make a color control for this
          </ContextMenuItem>
        ) : null}
        {made.map((choice) => (
          <ContextMenuItem key={choice.label} icon={SlidersHorizontal} onSelect={() => void makeSliderFor(choice.address)}>
            {choice.label}
          </ContextMenuItem>
        ))}
        {color ? (
          <>
            <ContextMenuItem icon={SunMedium} onSelect={() => void makeSliderFor(address, { brightness: true })}>
              Make a brightness slider for this
            </ContextMenuItem>
            {colorFirst ? null : (
              <ContextMenuItem icon={Palette} onSelect={() => void makeSliderFor(address, { hue: false })}>
                Make a color control for this
              </ContextMenuItem>
            )}
          </>
        ) : null}
        {sliders.length ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger inset>Add to slider</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {sliders.map((s) => (
                  <ContextMenuItem key={s.id} onSelect={() => void addSettingToSlider(s.id, choices?.[0]?.address ?? address)}>
                    {s.label}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}

const AXIS = ['x', 'y', 'z'] as const

/** "Make a slider for …" per axis of a transform row (2D rows show their own axes), and the size of a scale. */
export function transformSliderChoices(ids: readonly string[], field: 'position' | 'rotation' | 'scale', value: readonly number[], axes: readonly number[] | undefined, label: string): { label: string; address: SettingAddress }[] {
  const on = ids.slice(0, 24).map((id) => `object:${id}`)
  const shown = axes ?? [0, 1, 2]
  const name = label.toLowerCase()
  const out: { label: string; address: SettingAddress }[] = []
  if (field === 'scale' && shown.length > 1) out.push({ label: 'Make a slider for the size', address: { on, field: 'transform.scale', label: 'Size', min: 0, max: 3, step: 0.01, unit: '×' } })
  for (const i of shown) {
    const v = value[i] ?? 0
    const axis = AXIS[i]!
    const range =
      field === 'rotation' ? { min: Math.round(v) - 180, max: Math.round(v) + 180, step: 1, unit: '°' }
      : field === 'scale' ? { min: 0, max: Math.max(2, Math.ceil(v * 2)), step: 0.01 }
      : { min: Math.floor(v - 5), max: Math.ceil(v + 5), step: 0.05, unit: 'm' }
    out.push({ label: shown.length === 1 ? `Make a slider for ${name}` : `Make a slider for ${name} ${axis.toUpperCase()}`, address: { on, field: `transform.${field}.${axis}`, label: shown.length === 1 ? label : `${label} ${axis.toUpperCase()}`, ...range } })
  }
  return out
}

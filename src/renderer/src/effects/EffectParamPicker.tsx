/**
 * A behavior setting of type "effect" on its card (a pickup's sparkle, an
 * enemy's defeat puff): the effect's moving picture and name (or None), and
 * the effect picker on click, which shows the current choice with "Make my
 * own from this" and "No effect". An effect file dragged from Assets onto it
 * is used too. Values stay plain strings, as game code spawns them: picking
 * the setting's default stores the default as written ("dust-puff").
 */
import { useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { isEffectPath } from '@shared/effects/format'
import { effectDisplayName, effectRefOf, sameEffect } from '@shared/effects/refs'
import { IconButton, buttonFieldSurface } from '@/components/ui'
import { cn } from '@/lib/cn'
import { getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { useSceneStore } from '@/store/scene'
import { EffectThumbnail, openEffectPicker } from './EffectPicker'

export function EffectParamPicker({
  value,
  mixed,
  onChange,
  defaultValue,
  description,
  'aria-label': ariaLabel,
}: {
  value: string
  mixed: boolean
  onChange: (value: string) => void
  /** The setting's default as the behavior declares it: picking that effect stores it as written. */
  defaultValue?: string
  /** The setting's own sentence, under the picker's title. */
  description?: string
  'aria-label': string
}) {
  const [over, setOver] = useState(false)
  const pixel = useSceneStore((s) => s.doc?.mode === '2d')
  const ref = mixed ? '' : effectRefOf(value)
  const choose = (picked: string) => onChange(picked && defaultValue && sameEffect(picked, defaultValue) ? defaultValue : picked)
  return (
    <div
      className={cn('flex min-w-0 flex-1 items-center gap-1 rounded-md', over && 'ring-1 ring-accent')}
      onDragOver={(event) => {
        if (!hasAssetDrag(event.dataTransfer) || !isEffectPath(peekAssetDrag()?.path ?? '')) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        const path = getAssetDrag(event.dataTransfer)?.path ?? peekAssetDrag()?.path
        if (path && isEffectPath(path)) {
          event.preventDefault()
          choose(path)
        }
      }}
    >
      <button
        type="button"
        aria-label={`${ariaLabel}: ${mixed ? 'Mixed' : ref ? effectDisplayName(ref) : 'None'}`}
        data-effect-param={ariaLabel}
        onClick={() => openEffectPicker(choose, { title: `Choose: ${ariaLabel}`, description: description ?? 'The effect it plays.', current: mixed ? '' : value, none: true })}
        className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center gap-2 overflow-hidden pr-1.5 text-left text-xs')}
      >
        {ref ? <EffectThumbnail effect={ref} pixel={pixel} className="h-full w-8 shrink-0" /> : <span className="w-0.5 shrink-0" aria-hidden />}
        <span className={cn('min-w-0 flex-1 truncate', ref ? 'text-fg' : 'text-fg-subtle')}>{mixed ? 'Mixed' : ref ? effectDisplayName(ref) : 'None'}</span>
        <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-subtle" />
      </button>
      {ref ? <IconButton label="No effect" icon={X} onClick={() => onChange('')} /> : null}
    </div>
  )
}

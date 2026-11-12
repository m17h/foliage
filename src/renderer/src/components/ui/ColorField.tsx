import { useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { normalizeHex } from './color'
import { ColorPicker } from './ColorPicker'
import { Popover, PopoverContent, PopoverTrigger } from './Popover'
import { fieldSurface } from './styles'

export interface ColorFieldProps {
  /** `#rrggbb` */
  value: string
  /** Live value while dragging in the picker. Also receives discrete changes when `onCommit` is absent. */
  onChange?: (value: string) => void
  /** Discrete change (hex typed, preset, keyboard). One undo step each. */
  onCommit?: (value: string) => void
  /** A drag in the picker began. Open an undo group here. */
  onChangeStart?: () => void
  /** The drag ended with this value. */
  onChangeEnd?: (value: string) => void
  presets?: readonly string[]
  /** Multi-selection with differing colors. */
  mixed?: boolean
  size?: 'sm' | 'md'
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

/** Swatch + hex input. The swatch opens a popover color picker. */
export function ColorField({
  value,
  onChange,
  onCommit,
  onChangeStart,
  onChangeEnd,
  presets,
  mixed,
  size = 'sm',
  disabled,
  className,
  'aria-label': ariaLabel = 'Color',
}: ColorFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const skipCommit = useRef(false)
  const current = normalizeHex(value) ?? '#000000'

  const commit = () => {
    if (draft === null) return
    if (skipCommit.current) {
      skipCommit.current = false
      setDraft(null)
      return
    }
    const hex = normalizeHex(draft)
    setDraft(null)
    if (hex && (mixed || hex !== current)) (onCommit ?? onChange)?.(hex)
  }

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-1.5 pl-1 pr-2',
        size === 'sm' ? 'h-6' : 'h-7',
        fieldSurface,
        disabled && 'pointer-events-none opacity-40',
        className,
      )}
    >
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={`${ariaLabel}: open picker`}
            className={cn(
              'shrink-0 rounded-sm outline-1 -outline-offset-1 outline-white/15 transition-transform duration-100 ease-out hover:scale-105',
              size === 'sm' ? 'h-4 w-6' : 'h-5 w-7',
              mixed && 'bg-active',
            )}
            style={mixed ? undefined : { backgroundColor: current }}
          />
        </PopoverTrigger>
        <PopoverContent side="bottom" align="start" onOpenAutoFocus={(event) => event.preventDefault()}>
          <ColorPicker
            value={current}
            presets={presets}
            onChange={onChange}
            onCommit={onCommit}
            onChangeStart={onChangeStart}
            onChangeEnd={onChangeEnd}
          />
        </PopoverContent>
      </Popover>
      <span aria-hidden className="font-mono text-xs text-fg-faint">
        #
      </span>
      <input
        type="text"
        aria-label={`${ariaLabel} hex`}
        data-ui-consume-escape={draft !== null ? '' : undefined}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        maxLength={7}
        value={draft ?? (mixed ? '' : current.slice(1).toUpperCase())}
        placeholder={mixed ? '—' : undefined}
        onFocus={(event) => {
          setDraft(mixed ? '' : current.slice(1).toUpperCase())
          event.currentTarget.select()
        }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
            event.currentTarget.select()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            skipCommit.current = true
            event.currentTarget.blur()
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent font-mono text-xs text-fg tabular outline-none placeholder:text-fg-subtle"
      />
    </div>
  )
}

import { useRef } from 'react'
import type { KeyboardEvent, Ref } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Input } from './Input'
import type { InputProps } from './Input'
import { ICON_STROKE } from './styles'

export interface SearchInputProps extends Omit<InputProps, 'value' | 'onChange' | 'icon' | 'trailing' | 'type'> {
  value: string
  onValueChange: (value: string) => void
  /** Default "Search". */
  placeholder?: string
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value)
  else if (ref) ref.current = value
}

/** Search field with a clear button. Escape clears the text (and blurs when already empty). */
export function SearchInput({
  value,
  onValueChange,
  placeholder = 'Search',
  onKeyDown,
  ref,
  size = 'sm',
  'aria-label': ariaLabel,
  ...rest
}: SearchInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented || event.key !== 'Escape') return
    if (value) {
      event.preventDefault()
      event.stopPropagation()
      onValueChange('')
    } else {
      event.currentTarget.blur()
    }
  }

  return (
    <Input
      {...rest}
      ref={(node) => {
        inputRef.current = node
        assignRef(ref, node)
      }}
      size={size}
      type="text"
      role="searchbox"
      data-ui-consume-escape={value ? '' : undefined}
      aria-label={ariaLabel ?? placeholder}
      icon={Search}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
      onKeyDown={handleKeyDown}
      trailing={
        value ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Clear search"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              onValueChange('')
              inputRef.current?.focus()
            }}
            className={cn(
              'flex items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg',
              size === 'sm' ? 'size-5' : 'size-6',
            )}
          >
            <X size={12} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
        ) : null
      }
    />
  )
}

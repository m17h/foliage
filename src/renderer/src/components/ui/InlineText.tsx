import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { cn } from '@/lib/cn'
import { CONSUME_ESCAPE_ATTR } from './styles'

export interface InlineTextProps {
  value: string
  /** Called with the trimmed text when it changed (Enter or leaving the field). */
  onCommit: (value: string) => void
  /** Shown (muted) when the value is empty, e.g. "Add a description". */
  placeholder?: string
  /** Text classes shared by the display and the editing state (size, weight, color). */
  className?: string
  /** Refuse to commit an empty value (names). The edit is reverted instead. */
  required?: boolean
  maxLength?: number
  /** Start in the editing state (e.g. right after creating the item). */
  autoEdit?: boolean
  /** Called when editing starts or ends. */
  onEditingChange?: (editing: boolean) => void
  /** Native tooltip of the text (e.g. the full value, for when it is truncated). */
  title?: string
  'aria-label': string
}

/**
 * Text that turns into a field when clicked (or Enter / F2 when focused).
 * Enter or leaving the field saves, Escape reverts. Keeps the same size in
 * both states, so nothing around it moves.
 */
export function InlineText({
  value,
  onCommit,
  placeholder,
  className,
  required,
  maxLength,
  autoEdit,
  onEditingChange,
  title,
  'aria-label': ariaLabel,
}: InlineTextProps) {
  const [draft, setDraft] = useState<string | null>(autoEdit ? value : null)
  const inputRef = useRef<HTMLInputElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  const editing = draft !== null

  useEffect(() => {
    if (autoEdit) setDraft((d) => d ?? value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoEdit])

  useLayoutEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    } else if (refocus.current) {
      refocus.current = false
      buttonRef.current?.focus()
    }
  }, [editing])

  const onEditing = useRef(onEditingChange)
  onEditing.current = onEditingChange
  useEffect(() => onEditing.current?.(editing), [editing])

  const finish = (save: boolean, keepFocus: boolean) => {
    if (draft === null) return
    const next = draft.trim()
    if (save && next !== value.trim() && (!required || next)) onCommit(next)
    refocus.current = keepFocus
    setDraft(null)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      finish(true, true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      finish(false, true)
    }
  }

  // 4px of padding so the hover / editing surface has room; callers offset it (e.g. -ml-1) to align the text.
  const shared = 'block min-w-0 max-w-full truncate rounded-sm px-1 text-left'
  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        maxLength={maxLength}
        aria-label={ariaLabel}
        {...{ [CONSUME_ESCAPE_ATTR]: '' }}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => finish(true, false)}
        className={cn(shared, 'w-full bg-raised shadow-[0_0_0_1px_var(--color-accent)] outline-none', className)}
      />
    )
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={`${ariaLabel}: ${value || placeholder || 'empty'}. Click to edit.`}
      title={title}
      onClick={(event) => {
        event.stopPropagation()
        setDraft(value)
      }}
      onKeyDown={(event) => {
        if (event.key === 'F2') {
          event.preventDefault()
          setDraft(value)
        }
      }}
      className={cn(shared, 'cursor-text transition-colors duration-100 hover:bg-hover', className, !value && 'text-fg-faint')}
    >
      {value || placeholder || ' '}
    </button>
  )
}

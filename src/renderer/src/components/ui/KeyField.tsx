import { useEffect, useRef, useState } from 'react'
import { Keyboard, Mouse } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Kbd, isMac } from './Kbd'
import { isMouseCode, keyDisplayName, mouseButtonCode } from './key-names'
import { buttonFieldSurface, ICON_STROKE } from './styles'

export interface KeyFieldProps {
  /** `KeyboardEvent.code` ("Space", "KeyE") or "Mouse0".."Mouse2". */
  value: string
  /** Called once with the new binding. */
  onChange: (code: string) => void
  /** Multi-selection with differing values: shows "—". */
  mixed?: boolean
  /** Also accept mouse buttons (default true). */
  allowMouse?: boolean
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

/**
 * Key binding control. Shows the key's friendly name ("Space", "Left Shift",
 * "Left mouse button"); click it (or press Enter) and press the new key or
 * mouse button. Escape or leaving the field cancels. While listening, every
 * key goes to the field, so editor shortcuts cannot fire by accident.
 */
export function KeyField({
  value,
  onChange,
  mixed,
  allowMouse = true,
  disabled,
  className,
  'aria-label': ariaLabel,
}: KeyFieldProps) {
  const [listening, setListening] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    if (!listening) return
    // Ignore the click that started listening; take effect from the next press.
    let armed = false
    const arm = requestAnimationFrame(() => {
      armed = true
    })
    const finish = (code: string | null) => {
      setListening(false)
      if (code && code !== value) onChangeRef.current(code)
    }
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (event.code === 'Escape' || event.key === 'Escape') finish(null)
      else if (event.code) finish(event.code)
    }
    const swallow = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const onMouse = (event: MouseEvent) => {
      if (!armed) return
      swallow(event)
      // The press is the binding: the click that follows must not reach whatever is under the pointer.
      const swallowClick = (click: MouseEvent) => {
        swallow(click)
        window.removeEventListener('click', swallowClick, true)
        window.removeEventListener('auxclick', swallowClick, true)
      }
      window.addEventListener('click', swallowClick, true)
      window.addEventListener('auxclick', swallowClick, true)
      setTimeout(() => {
        window.removeEventListener('click', swallowClick, true)
        window.removeEventListener('auxclick', swallowClick, true)
      }, 1000)
      if (allowMouse) finish(mouseButtonCode(event.button))
      else finish(null)
    }
    const onBlur = () => finish(null)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', swallow, true)
    window.addEventListener('mousedown', onMouse, true)
    window.addEventListener('contextmenu', swallow, true)
    window.addEventListener('blur', onBlur)
    return () => {
      cancelAnimationFrame(arm)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', swallow, true)
      window.removeEventListener('mousedown', onMouse, true)
      // The context menu of a right-click binding arrives after mouseup; drop it too.
      setTimeout(() => window.removeEventListener('contextmenu', swallow, true), 0)
      window.removeEventListener('blur', onBlur)
    }
  }, [listening, allowMouse, value])

  const name = keyDisplayName(value, isMac ? 'mac' : 'other')
  const Icon = isMouseCode(value) ? Mouse : Keyboard

  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      aria-label={ariaLabel ? `${ariaLabel}: ${mixed ? 'mixed' : name}` : undefined}
      title={listening ? 'Press the new key (Esc cancels)' : 'Click, then press a key to change it'}
      aria-live={listening ? 'polite' : undefined}
      data-state={listening ? 'open' : 'closed'}
      onClick={() => setListening((on) => !on)}
      onBlur={() => setListening(false)}
      className={cn(
        'flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-2 text-left text-sm select-none',
        'disabled:pointer-events-none disabled:opacity-40',
        buttonFieldSurface,
        listening && 'border-accent bg-accent-soft',
        className,
      )}
    >
      {listening ? (
        <span className="min-w-0 flex-1 truncate text-accent-hover">{allowMouse ? 'Press a key or click…' : 'Press a key…'}</span>
      ) : mixed ? (
        <span className="min-w-0 flex-1 truncate text-fg-subtle">—</span>
      ) : (
        <>
          <Icon size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
          <span className="min-w-0 flex-1 truncate text-fg">{name}</span>
        </>
      )}
      {listening ? <Kbd keys="Esc" className="shrink-0 pr-0.5" /> : null}
    </button>
  )
}

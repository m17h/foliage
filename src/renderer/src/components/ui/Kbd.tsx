import { cn } from '@/lib/cn'

/** True on macOS (shortcuts render with ⌘ ⌥ ⇧ symbols). */
export const isMac = typeof navigator !== 'undefined' && /Macintosh|Mac OS X/.test(navigator.userAgent)

const MAC_SYMBOLS: Record<string, string> = {
  mod: '⌘',
  cmd: '⌘',
  meta: '⌘',
  ctrl: '⌃',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
  enter: '↩',
  backspace: '⌫',
  delete: '⌦',
  esc: 'Esc',
  escape: 'Esc',
  tab: '⇥',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
}

const WIN_NAMES: Record<string, string> = {
  mod: 'Ctrl',
  cmd: 'Ctrl',
  meta: 'Win',
  ctrl: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  enter: 'Enter',
  backspace: 'Backspace',
  delete: 'Del',
  esc: 'Esc',
  escape: 'Esc',
  tab: 'Tab',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  space: 'Space',
}

/**
 * Splits a shortcut like `"Mod+Shift+S"` into display keys for the current
 * platform. `Mod` is Ctrl on Windows/Linux and ⌘ on macOS.
 */
export function shortcutKeys(shortcut: string): string[] {
  return shortcut
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const key = part.toLowerCase()
      const mapped = isMac ? MAC_SYMBOLS[key] : WIN_NAMES[key]
      if (mapped) return mapped
      return part.length === 1 ? part.toUpperCase() : part
    })
}

/** Formats a shortcut as plain text: "Ctrl+Shift+S" on Windows, "⇧⌘S" on macOS. */
export function formatShortcut(shortcut: string): string {
  const keys = shortcutKeys(shortcut)
  return isMac ? keys.join('') : keys.join('+')
}

export interface KbdProps {
  /** Shortcut string, e.g. `"W"`, `"Mod+S"`, `"Shift+Alt+F"`. Rendered as separate key caps. */
  keys: string
  className?: string
}

/** Keyboard shortcut rendered as small key caps. */
export function Kbd({ keys, className }: KbdProps) {
  const parts = shortcutKeys(keys)
  return (
    <kbd className={cn('inline-flex items-center gap-0.5 font-sans', className)} aria-label={formatShortcut(keys)}>
      {parts.map((part, index) => (
        <span
          key={index}
          aria-hidden
          className="inline-flex h-4 min-w-4 items-center justify-center rounded-sm border border-line-strong bg-raised px-1 text-2xs leading-none font-medium text-fg-muted"
        >
          {part}
        </span>
      ))}
    </kbd>
  )
}

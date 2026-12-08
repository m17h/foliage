/**
 * Global keyboard shortcuts. One window-level keydown listener dispatches to
 * the command table in `commands.ts`.
 *
 * - Uses Cmd on macOS and Ctrl elsewhere for `Mod`.
 * - Ignores keystrokes while typing in inputs, textareas, selects and
 *   contenteditable elements, except commands marked `global` (New Project,
 *   panel toggles, ...).
 * - Ignores keystrokes while a menu, dialog, popover or listbox is open, and
 *   events a component already handled (`defaultPrevented`).
 */
import { useEffect } from 'react'
import { isMac } from '@/components/ui'
import { COMMANDS, canRun, getCommand, type CommandId } from './commands'

interface Binding {
  id: CommandId
  key: string
  mod: boolean
  shift: boolean
  alt: boolean
}

function parse(id: CommandId, shortcut: string): Binding {
  const parts = shortcut.split('+').map((p) => p.trim().toLowerCase())
  const key = parts[parts.length - 1] ?? ''
  const mods = new Set(parts.slice(0, -1))
  return { id, key, mod: mods.has('mod'), shift: mods.has('shift'), alt: mods.has('alt') }
}

const BINDINGS: Binding[] = (Object.keys(COMMANDS) as CommandId[]).flatMap((id) =>
  (getCommand(id).keys ?? []).map((shortcut) => parse(id, shortcut)),
)

/** Normalized key of an event, independent of Shift and of the keyboard layout where possible. */
function eventKey(event: KeyboardEvent): string {
  const key = event.key
  if (key.length === 1) {
    const lower = key.toLowerCase()
    if (lower >= 'a' && lower <= 'z') return lower
    if (/^Digit\d$/.test(event.code)) return event.code.slice(5)
    if (event.code === 'Slash') return '/'
    // Brackets by physical key, so Shift ({ }) still matches "Mod+Shift+]".
    if (event.code === 'BracketLeft') return '['
    if (event.code === 'BracketRight') return ']'
    // Non-latin layouts: fall back to the physical key.
    if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase()
    return lower
  }
  return key.toLowerCase()
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(type)
  }
  return false
}

/**
 * Open floating layers that own the keyboard: Radix menus, popovers and select
 * lists (rendered inside a popper wrapper; tooltips excluded) and modal dialogs.
 * Panels may use roles like `listbox` for their own content, so roles alone
 * are not enough.
 */
const OVERLAY_SELECTOR = [
  '[data-radix-popper-content-wrapper] [role="menu"]',
  '[data-radix-popper-content-wrapper] [role="dialog"]',
  '[data-radix-popper-content-wrapper] [role="listbox"]',
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
].join(', ')

function overlayOpen(): boolean {
  return document.querySelector(OVERLAY_SELECTOR) !== null
}

export function matchShortcut(event: KeyboardEvent): CommandId | null {
  const mod = isMac ? event.metaKey : event.ctrlKey
  const otherMod = isMac ? event.ctrlKey : event.metaKey
  if (otherMod) return null
  const key = eventKey(event)
  for (const binding of BINDINGS) {
    if (binding.key !== key || binding.mod !== mod || binding.alt !== event.altKey) continue
    // Shift is significant for modified shortcuts (Mod+Z vs Mod+Shift+Z) and for plain letters.
    if (binding.shift !== event.shiftKey) continue
    return binding.id
  }
  return null
}

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  const id = matchShortcut(event)
  if (!id) return
  const command = getCommand(id)
  if (!command.global && isTypingTarget(event.target)) return
  if (overlayOpen()) return
  if (event.repeat && !command.repeat) {
    event.preventDefault()
    return
  }
  if (!canRun(id)) {
    // Keep app-level chords from reaching Chromium / the native menu even when unavailable.
    if (command.keys?.some((k) => k.toLowerCase().startsWith('mod+'))) event.preventDefault()
    return
  }
  event.preventDefault()
  command.run()
}

/**
 * A play key forwarded by the main process (F5, F6, F7, Shift+F5 pressed anywhere, the game's frame
 * included): runs like the same key in the window, except while a menu or dialog owns the keyboard.
 */
export function runForwardedShortcut(id: CommandId, repeat = false): boolean {
  if (overlayOpen()) return false
  if (repeat && !getCommand(id).repeat) return false
  if (!canRun(id)) return false
  getCommand(id).run()
  return true
}

/** Installs the global shortcut listener for the lifetime of the calling component. */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}

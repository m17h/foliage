/**
 * Friendly names for key bindings stored as `KeyboardEvent.code` values
 * ("Space", "KeyE", "ShiftLeft") or mouse buttons ("Mouse0".."Mouse2").
 * Codes name physical keys, so "KeyW" is the key in the W position on any
 * keyboard layout; the names below describe that position the way a US
 * keyboard labels it.
 *
 * Used by the editor (key fields, the Controls screen) and by the game
 * runtime (`input.hint`).
 */
import { gamepadButtonLabel, isGamepadCode, type GamepadLayout } from './controls'

export type KeyPlatform = 'mac' | 'other'

const MOUSE_NAMES: Record<string, string> = {
  Mouse0: 'Left mouse button',
  Mouse1: 'Middle mouse button',
  Mouse2: 'Right mouse button',
  Mouse3: 'Back mouse button',
  Mouse4: 'Forward mouse button',
}

const NAMED: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Escape: 'Esc',
  CapsLock: 'Caps Lock',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  ArrowUp: 'Up Arrow',
  ArrowDown: 'Down Arrow',
  ArrowLeft: 'Left Arrow',
  ArrowRight: 'Right Arrow',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: '\\',
  ContextMenu: 'Menu',
  PrintScreen: 'Print Screen',
  ScrollLock: 'Scroll Lock',
  Pause: 'Pause',
  NumLock: 'Num Lock',
  NumpadAdd: 'Numpad +',
  NumpadSubtract: 'Numpad -',
  NumpadMultiply: 'Numpad *',
  NumpadDivide: 'Numpad /',
  NumpadDecimal: 'Numpad .',
  NumpadEnter: 'Numpad Enter',
  NumpadEqual: 'Numpad =',
}

function modifierName(base: string, platform: KeyPlatform): string {
  if (base === 'Shift') return 'Shift'
  if (base === 'Control') return platform === 'mac' ? 'Control' : 'Ctrl'
  if (base === 'Alt') return platform === 'mac' ? 'Option' : 'Alt'
  // Meta
  return platform === 'mac' ? 'Command' : 'Windows'
}

/** "Space", "E", "Left Shift", "Left mouse button". Never throws; unknown codes are split into words. */
export function keyDisplayName(code: string, platform: KeyPlatform = 'other'): string {
  if (!code) return 'None'
  const mouse = MOUSE_NAMES[code]
  if (mouse) return mouse
  const named = NAMED[code]
  if (named) return named
  let match = /^Key([A-Z])$/.exec(code)
  if (match) return match[1]!
  match = /^Digit(\d)$/.exec(code)
  if (match) return match[1]!
  match = /^Numpad(\d)$/.exec(code)
  if (match) return `Numpad ${match[1]}`
  match = /^F(\d{1,2})$/.exec(code)
  if (match) return code
  match = /^(Shift|Control|Alt|Meta|OS)(Left|Right)$/.exec(code)
  if (match) {
    const base = match[1] === 'OS' ? 'Meta' : match[1]!
    return `${match[2]} ${modifierName(base, platform)}`
  }
  // Fallback: split "AudioVolumeUp" into "Audio Volume Up".
  return code.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
}

/** Code stored for a mouse button (`MouseEvent.button`). */
export function mouseButtonCode(button: number): string {
  return `Mouse${Math.max(0, Math.min(4, Math.trunc(button)))}`
}

export function isMouseCode(code: string): boolean {
  return /^Mouse\d$/.test(code)
}

/**
 * Display name of any input code: keys and mouse buttons as above, controller
 * buttons as labelled on a controller of the given family ("A", "Cross", "B").
 */
export function inputDisplayName(code: string, options: { layout?: GamepadLayout; platform?: KeyPlatform } = {}): string {
  if (isGamepadCode(code)) return gamepadButtonLabel(code, options.layout ?? 'xbox')
  return keyDisplayName(code, options.platform ?? 'other')
}

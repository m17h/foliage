/**
 * Shared class recipes for the UI primitives. Components compose these so
 * that heights, surfaces and focus treatment stay identical everywhere.
 */

/** Standard control sizes: sm = 24px (panels, inspector), md = 28px, lg = 32px (dialogs, welcome). */
export type ControlSize = 'sm' | 'md' | 'lg'

export const controlHeight: Record<ControlSize, string> = {
  sm: 'h-6',
  md: 'h-7',
  lg: 'h-8',
}

/** Icon pixel size for a control size. */
export const controlIconSize: Record<ControlSize, number> = {
  sm: 14,
  md: 16,
  lg: 16,
}

/** Lucide stroke width used across the editor. */
export const ICON_STROKE = 1.75

const fieldBase = 'rounded-md border bg-raised transition-colors duration-100 ease-out'
const fieldStates = {
  default: 'border-line hover:not-focus-within:border-line-strong focus-within:border-accent',
  /** Being manipulated without focus (NumberField scrub). */
  active: 'border-line-strong focus-within:border-accent',
  invalid: 'border-danger',
} as const

/**
 * Classes for text-entry field wrappers (Input, NumberField, ColorField,
 * Textarea). The border turns accent while the field is being edited.
 * Border colors are mutually exclusive per state (no reliance on CSS order).
 */
export function fieldClass(state: keyof typeof fieldStates = 'default'): string {
  return `${fieldBase} ${fieldStates[state]}`
}

/** Default field surface (same as `fieldClass()`). */
export const fieldSurface = fieldClass()

/** Surface for button-like fields (Select trigger). Keyboard focus uses the global focus ring. */
export const buttonFieldSurface =
  'rounded-md border border-line bg-raised transition-colors duration-100 ease-out hover:border-line-strong data-[state=open]:border-accent'

/** Disabled treatment shared by every interactive element. */
export const disabledStyles = 'disabled:pointer-events-none disabled:opacity-40'

/** Floating layer surface (menus, popovers, select lists). */
export const floatingSurface = 'rounded-lg border border-line-strong bg-overlay shadow-popover'

/**
 * Attribute set on inputs that handle Escape themselves (revert an edit,
 * clear a search). Dialogs and popovers ignore Escape coming from them so the
 * first press only cancels the edit.
 */
export const CONSUME_ESCAPE_ATTR = 'data-ui-consume-escape'

/** For Radix `onEscapeKeyDown`: prevents closing when the key came from an input that consumes Escape. */
export function keepOpenForEditingEscape(event: KeyboardEvent) {
  const target = event.target
  if (target instanceof Element && target.closest(`[${CONSUME_ESCAPE_ATTR}]`)) event.preventDefault()
}

import { createElement, isValidElement } from 'react'
import type { ComponentType, ReactElement, ReactNode } from 'react'
import { ICON_STROKE } from './styles'

/** Props every icon component (lucide-react or custom) is rendered with. */
export interface IconProps {
  size?: number | string
  strokeWidth?: number | string
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}

/** A lucide icon component (preferred, e.g. `Move`) or a ready-made element. */
export type IconSource = ComponentType<IconProps> | ReactElement

/** Renders an icon at the given pixel size with the editor's stroke width. */
export function renderIcon(icon: IconSource | undefined | null, size: number, className?: string): ReactNode {
  if (!icon) return null
  if (isValidElement(icon)) return icon
  return createElement(icon, { size, strokeWidth: ICON_STROKE, className, 'aria-hidden': true })
}

export interface IconComponentProps {
  icon: IconSource
  /** Pixel size. Default 14 (the size used in 24px controls). */
  size?: number
  className?: string
}

/** Standalone icon with consistent stroke and size. */
export function Icon({ icon, size = 14, className }: IconComponentProps) {
  return <>{renderIcon(icon, size, className)}</>
}

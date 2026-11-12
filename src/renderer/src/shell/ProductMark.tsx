/**
 * Product mark: an isometric block whose top face carries the accent. The
 * three faces are separated by hairline gaps (stroked in the surface color)
 * so it stays crisp at 16px.
 */
export interface ProductMarkProps {
  size?: number
  className?: string
  /** Color used for the face gaps; should match the surface behind the mark. */
  surface?: string
}

export function ProductMark({ size = 18, className, surface = 'var(--color-panel)' }: ProductMarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={className} aria-hidden focusable="false">
      <g stroke={surface} strokeWidth={1.1} strokeLinejoin="round">
        <path d="M10 1.6 17.6 5.9 10 10.2 2.4 5.9Z" fill="var(--color-accent)" />
        <path d="M2.4 5.9 10 10.2V18.6L2.4 14.3Z" fill="var(--color-fg)" fillOpacity={0.88} />
        <path d="M17.6 5.9 10 10.2V18.6L17.6 14.3Z" fill="var(--color-fg)" fillOpacity={0.5} />
      </g>
    </svg>
  )
}

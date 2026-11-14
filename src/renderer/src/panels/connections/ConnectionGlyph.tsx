/** Neutral marks for connections (the app's own, not the services' logos). */
import type { ConnectionId, ProgramId } from '@shared/connections'

/** A few pixels: "pixel art service". */
function PixelMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill="currentColor">
      <rect x="2" y="2" width="4" height="4" rx="0.5" />
      <rect x="6" y="6" width="4" height="4" rx="0.5" opacity="0.55" />
      <rect x="10" y="2" width="4" height="4" rx="0.5" opacity="0.8" />
      <rect x="2" y="10" width="4" height="4" rx="0.5" opacity="0.8" />
      <rect x="10" y="10" width="4" height="4" rx="0.5" />
    </svg>
  )
}

/** An open cube: "3D models made on this computer". */
function CubeMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <path d="M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9Z" />
      <path d="M2.5 4.9 8 8.05l5.5-3.15M8 8.05v6.2" opacity="0.7" />
    </svg>
  )
}

export function ConnectionGlyph({ id, size = 16 }: { id: ConnectionId | ProgramId; size?: number }) {
  switch (id) {
    case 'blender':
      return <CubeMark size={size} />
    case 'pixellab':
    default:
      return <PixelMark size={size} />
  }
}

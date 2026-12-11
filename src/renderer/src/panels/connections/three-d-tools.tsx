/**
 * Small pieces shared by everything that shows Foliage's 3D tools (Blender):
 * Settings → 3D tools, the ask card and the download row in the conversation,
 * and the Assets bar of an FBX / OBJ file waiting for them.
 */
import { aboutBytes, formatBytes, type BuiltInStatus } from '@shared/blender'
import type { ProgramStatus } from '@shared/connections'
import { cn } from '@/lib/cn'

/** Foliage's own copy can be downloaded here and isn't yet (also while downloading or after a failed try). */
export function canGetBuiltIn(status: ProgramStatus | undefined): boolean {
  const state = status?.builtIn?.state
  return !!state && state !== 'unavailable' && state !== 'ready'
}

export function isGettingBuiltIn(builtIn: BuiltInStatus | undefined): boolean {
  return builtIn?.state === 'downloading' || builtIn?.state === 'installing'
}

export function downloadFraction(b: BuiltInStatus): number {
  return b.downloadBytes > 0 ? Math.min(1, b.receivedBytes / b.downloadBytes) : 0
}

/** "120 MB of 387 MB · 31%", or what happens after the download. */
export function progressText(b: BuiltInStatus): string {
  if (b.state === 'installing') return 'Unpacking and checking…'
  return `${formatBytes(b.receivedBytes)} of ${formatBytes(b.downloadBytes)} · ${Math.floor(downloadFraction(b) * 100)}%`
}

/** "One download of about 390 MB, once for all your projects." (and where a stopped one stands) */
export function downloadSentence(b: BuiltInStatus): string {
  const resume = b.receivedBytes > 0 && b.receivedBytes < b.downloadBytes ? ` ${formatBytes(b.receivedBytes)} of it is here already.` : ''
  return `One download of ${aboutBytes(b.downloadBytes)}, once for all your projects. After that it works offline.${resume}`
}

/** A thin bar; while unpacking it pulses (no percent to show). */
export function ProgressBar({ builtIn, className }: { builtIn: BuiltInStatus; className?: string }) {
  const installing = builtIn.state === 'installing'
  const pct = Math.round(downloadFraction(builtIn) * 100)
  return (
    <div
      className={cn('h-1 w-full overflow-hidden rounded-full bg-app', className)}
      role="progressbar"
      aria-label="Download of Foliage’s 3D tools"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={installing ? undefined : pct}
      aria-valuetext={progressText(builtIn)}
    >
      <div
        className={cn('h-full rounded-full bg-accent transition-[width] duration-300 ease-out', installing && 'animate-pulse')}
        style={{ width: installing ? '100%' : `${Math.max(2, pct)}%` }}
      />
    </div>
  )
}

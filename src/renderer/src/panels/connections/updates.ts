/**
 * Foliage's own updates in the renderer: what the main process reports
 * (main/updates), the one check after opening and its toast. The rest is in
 * Settings › Updates (UpdatesSection.tsx).
 */
import { create } from 'zustand'
import type { UpdateState } from '@shared/updates'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { openSettings, useConnectionsStore } from './store'

/** Null until the main process answered. Follows `updates:changed`, so no call needs its result. */
export const useUpdates = create<{ state: UpdateState | null }>(() => ({ state: null }))

export const UPDATE_TOAST = 'app-update'
const CHECK_AFTER_MS = 1000

/** Opens Settings › Updates and looks for a new version. */
export function checkForUpdates(): void {
  openSettings('updates')
  void bridge.invoke('updates:check').catch(() => undefined)
}

async function checkAfterOpening(): Promise<void> {
  const before = await bridge.invoke('updates:getState')
  // `none`: a development copy or an experiment's hidden editor. Checked before: the page was loaded again, or the user was quicker.
  if (before.how === 'none' || before.checkedAt !== null) return
  const { phase, latest } = await bridge.invoke('updates:check', true)
  const settings = useConnectionsStore.getState()
  if (phase !== 'available' || !latest || (settings.open && settings.section === 'updates')) return
  toast(`Foliage ${latest.version} is available`, {
    id: UPDATE_TOAST,
    duration: 20_000,
    action: { label: 'See update', onClick: () => openSettings('updates') },
  })
}

let started = false

/** Called when the shell mounts; only the first call counts. */
export function startUpdates(): void {
  if (started) return
  started = true
  bridge.on('updates:changed', (state) => useUpdates.setState({ state }))
  void bridge.invoke('updates:getState').then((state) => useUpdates.setState({ state })).catch(() => undefined)
  setTimeout(() => void checkAfterOpening().catch(() => undefined), CHECK_AFTER_MS)
}

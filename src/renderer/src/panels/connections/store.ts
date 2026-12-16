/**
 * Connections in the renderer: what the main process reports (connected or
 * not, a masked hint, the last check) and the Settings dialog's open state.
 * A pasted token passes through `setToken` once and is never stored here.
 */
import { create } from 'zustand'
import type { ConnectionId, ConnectionOptions, ConnectionsState, ConnectionStatus, ProgramId, ProgramOptions, ProgramStatus } from '@shared/connections'
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export type SettingsSection = '3d-tools' | 'connections' | 'ai-accounts' | 'updates'

interface ConnectionsStore {
  state: ConnectionsState | null
  /** Settings dialog. */
  open: boolean
  section: SettingsSection
  /** What each connection is busy with right now. */
  busy: Partial<Record<ConnectionId, 'saving' | 'removing' | null>>
  /** Last problem saving a token, per connection (plain words). */
  errors: Partial<Record<ConnectionId, string | null>>
  load(): Promise<void>
  setOpen(open: boolean, section?: SettingsSection): void
  /** Sends the pasted token to the main process once; resolves whether it was saved. */
  setToken(id: ConnectionId, token: string): Promise<boolean>
  check(id: ConnectionId): Promise<void>
  remove(id: ConnectionId): Promise<void>
  setOptions(id: ConnectionId, options: ConnectionOptions): Promise<void>
  clearError(id: ConnectionId): void
  /** Programs on this computer: what each is busy with, and the last problem choosing an installation. */
  programBusy: Partial<Record<ProgramId, 'checking' | 'choosing' | 'removing' | null>>
  programErrors: Partial<Record<ProgramId, string | null>>
  checkProgram(id: ProgramId): Promise<void>
  chooseProgram(id: ProgramId, how: 'pick' | 'automatic' | 'built-in' | { path: string }): Promise<void>
  setProgramOptions(id: ProgramId, options: ProgramOptions): Promise<void>
  /** Foliage's own copy (the 3D tools): download (or join the download), cancel, remove. */
  programBuiltIn(id: ProgramId, action: 'download' | 'cancel' | 'remove'): Promise<void>
}

let subscribed = false

export const useConnectionsStore = create<ConnectionsStore>((set, get) => ({
  state: null,
  open: false,
  section: '3d-tools',
  busy: {},
  errors: {},
  programBusy: {},
  programErrors: {},
  async load() {
    if (!subscribed) {
      subscribed = true
      bridge.on('connections:changed', (state) => set({ state }))
    }
    try {
      set({ state: await bridge.invoke('connections:getState') })
    } catch {
      /* the main process is restarting; the next change event fills it in */
    }
  },
  setOpen(open, section) {
    set({ open, ...(section ? { section } : {}) })
    if (open) {
      void get().load().then(() => {
        // A saved token that was never checked in this session gets a free check on open.
        for (const c of get().state?.connections ?? []) if (c.connected && c.check.state === 'unchecked' && !c.unreadable) void get().check(c.id)
      })
    }
  },
  async setToken(id, token) {
    set((s) => ({ busy: { ...s.busy, [id]: 'saving' }, errors: { ...s.errors, [id]: null } }))
    try {
      const result = await bridge.invoke('connections:setToken', id, token)
      if (!result.ok) {
        set((s) => ({ errors: { ...s.errors, [id]: result.error } }))
        return false
      }
      set({ state: result.value })
      return true
    } catch {
      set((s) => ({ errors: { ...s.errors, [id]: 'The token couldn’t be saved. Try again.' } }))
      return false
    } finally {
      set((s) => ({ busy: { ...s.busy, [id]: null } }))
    }
  },
  async check(id) {
    try { set({ state: await bridge.invoke('connections:check', id) }) } catch { /* shown by the next state */ }
  },
  async remove(id) {
    set((s) => ({ busy: { ...s.busy, [id]: 'removing' } }))
    try { set({ state: await bridge.invoke('connections:remove', id) }) } finally {
      set((s) => ({ busy: { ...s.busy, [id]: null } }))
    }
  },
  async setOptions(id, options) {
    // Optimistic: the switch moves at once; the main process confirms.
    set((s) => s.state ? { state: { ...s.state, connections: s.state.connections.map((c) => (c.id === id ? { ...c, ...options } : c)) } } : {})
    try { set({ state: await bridge.invoke('connections:setOptions', id, options) }) } catch { void get().load() }
  },
  clearError(id) {
    set((s) => ({ errors: { ...s.errors, [id]: null } }))
  },
  async checkProgram(id) {
    set((s) => ({ programBusy: { ...s.programBusy, [id]: 'checking' }, programErrors: { ...s.programErrors, [id]: null } }))
    try { set({ state: await bridge.invoke('connections:checkProgram', id) }) } catch { /* shown by the next state */ } finally {
      set((s) => ({ programBusy: { ...s.programBusy, [id]: null } }))
    }
  },
  async chooseProgram(id, how) {
    set((s) => ({ programBusy: { ...s.programBusy, [id]: 'choosing' }, programErrors: { ...s.programErrors, [id]: null } }))
    try {
      const result = await bridge.invoke('connections:chooseProgram', id, how)
      if (result.ok) set({ state: result.value })
      else set((s) => ({ programErrors: { ...s.programErrors, [id]: result.error } }))
    } catch {
      set((s) => ({ programErrors: { ...s.programErrors, [id]: 'That installation couldn’t be used. Try again.' } }))
    } finally {
      set((s) => ({ programBusy: { ...s.programBusy, [id]: null } }))
    }
  },
  async programBuiltIn(id, action) {
    if (action === 'remove') set((s) => ({ programBusy: { ...s.programBusy, [id]: 'removing' } }))
    try { set({ state: await bridge.invoke('connections:programBuiltIn', id, action) }) } catch { void get().load() } finally {
      if (action === 'remove') set((s) => ({ programBusy: { ...s.programBusy, [id]: null } }))
    }
  },
  async setProgramOptions(id, options) {
    set((s) => s.state ? { state: { ...s.state, programs: s.state.programs.map((p) => (p.id === id ? { ...p, ...options } : p)) } } : {})
    try { set({ state: await bridge.invoke('connections:setProgramOptions', id, options) }) } catch { void get().load() }
  },
}))

export const connectionsStore = useConnectionsStore

/** Opens Settings at `section` (or where it was last). */
export function openSettings(section?: SettingsSection): void {
  connectionsStore.getState().setOpen(true, section)
}

/** Found and enabled: the agent gets the program. */
export function isProgramReady(status: ProgramStatus | undefined): boolean {
  return !!status && status.enabled && status.state === 'found'
}

/** Connected, enabled and not known to be broken: the agent gets this connection. */
export function isActive(status: ConnectionStatus | undefined): boolean {
  return !!status && status.connected && status.enabled && !status.unreadable
}

if (DEV_HOOKS) (window as unknown as { __foliageConnections?: typeof connectionsStore }).__foliageConnections = connectionsStore

/** Blender's status (Foliage's 3D tools), from the last state the main process sent. */
export function useBlenderStatus(): ProgramStatus | undefined {
  return useConnectionsStore((s) => s.state?.programs?.find((p) => p.id === 'blender'))
}

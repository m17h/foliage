/**
 * The only mention of connections outside Settings: a quiet chip in the agent
 * composer while one is connected and enabled. Nothing renders otherwise.
 */
import { useEffect } from 'react'
import { CONNECTIONS, PROGRAMS } from '@shared/connections'
import { Tooltip } from '@/components/ui'
import { ConnectionGlyph } from './ConnectionGlyph'
import { isActive, isProgramReady, openSettings, useConnectionsStore } from './store'

export function ConnectionsChip() {
  const state = useConnectionsStore((s) => s.state)
  const load = useConnectionsStore((s) => s.load)
  useEffect(() => {
    if (!useConnectionsStore.getState().state) void load()
  }, [load])
  const programs = PROGRAMS.filter((info) => isProgramReady(state?.programs?.find((p) => p.id === info.id)))
  const active = CONNECTIONS.filter((info) => isActive(state?.connections.find((c) => c.id === info.id)))
  if (!active.length && !programs.length) return null
  const names = [...programs, ...active].map((c) => c.name).join(', ')
  const spending = state?.connections.some((c) => active.some((a) => a.id === c.id) && !c.askBeforeSpending)
  const parts = [
    ...programs.map((p) => {
      const status = state?.programs.find((s) => s.id === p.id)
      return `${p.name} ${status?.install?.version.split(' ')[0] ?? ''} is ready: the agent can make 3D models with it${status?.allowWithoutAsking ? '' : ' (it asks first)'}`
    }),
    ...(active.length ? [`${active.map((c) => c.name).join(', ')} connected: the agent can use it for art${spending ? '. Asking before spending is off' : ' and asks before using your credits'}`] : []),
  ]
  const first = programs[0]?.id ?? active[0]!.id
  return (
    <Tooltip content={`${parts.join('. ')}. Change it in Settings.`}>
      <button
        type="button"
        onClick={() => openSettings('connections')}
        aria-label={`${names} available to the agent. Open connection settings`}
        className="inline-flex h-6 max-w-32 min-w-0 items-center gap-1 rounded-md px-1.5 text-2xs text-fg-subtle transition-colors duration-100 ease-out hover:bg-hover hover:text-fg-muted"
      >
        <ConnectionGlyph id={first} size={11} />
        <span className="min-w-0 truncate">{names}</span>
      </button>
    </Tooltip>
  )
}

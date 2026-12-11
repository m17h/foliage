/**
 * The only mention of connections outside Settings: a quiet chip in the agent
 * composer naming the programs and services Claude can use right now (Blender
 * when it is installed: Foliage finds it by itself). Clicking it says plainly
 * what each one is for and switches it on or off for Claude, right there.
 * Nothing renders when there is nothing to use.
 */
import { useEffect } from 'react'
import { Settings } from 'lucide-react'
import { CONNECTIONS, PROGRAMS, type ConnectionInfo, type ProgramInfo } from '@shared/connections'
import { Button, Checkbox, Popover, PopoverContent, PopoverTrigger, Switch, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { ConnectionGlyph } from './ConnectionGlyph'
import { openSettings, useConnectionsStore } from './store'

interface Row {
  info: ProgramInfo | ConnectionInfo
  on: boolean
  /** "Blender 4.5": what was found. */
  label: string
  what: string
  ask: { label: string; checked: boolean; set(on: boolean): void } | null
  set(on: boolean): void
}

export function ConnectionsChip() {
  const state = useConnectionsStore((s) => s.state)
  const load = useConnectionsStore((s) => s.load)
  useEffect(() => {
    if (!useConnectionsStore.getState().state) void load()
  }, [load])
  const store = useConnectionsStore.getState()

  const rows: Row[] = [
    ...PROGRAMS.flatMap((info): Row[] => {
      const status = state?.programs?.find((p) => p.id === info.id)
      // Only what is installed: there is nothing to switch on otherwise (Settings says how to get it).
      if (!status || status.state !== 'found') return []
      return [{
        info,
        on: status.enabled,
        label: `${info.name} ${status.install?.version.split(' ')[0] ?? ''}`.trim(),
        what: info.aiUse ?? 'Claude can make 3D models with it (characters, props, buildings), in the background on this computer.',
        ask: info.askable === false ? null : { label: 'Ask me before it runs', checked: status.askBeforeRunning, set: (on) => void store.setProgramOptions(info.id, { askBeforeRunning: on }) },
        set: (on) => void store.setProgramOptions(info.id, { enabled: on }),
      }]
    }),
    ...CONNECTIONS.flatMap((info): Row[] => {
      const status = state?.connections.find((c) => c.id === info.id)
      if (!status?.connected || status.unreadable) return []
      return [{
        info,
        on: status.enabled,
        label: info.name,
        what: 'Claude can use it to make art, with your account there.',
        ask: { label: 'Ask me before using credits', checked: status.askBeforeSpending, set: (on) => void store.setOptions(info.id, { askBeforeSpending: on }) },
        set: (on) => void store.setOptions(info.id, { enabled: on }),
      }]
    }),
  ]
  if (!rows.length) return null
  const on = rows.filter((r) => r.on)
  const names = (on.length ? on : rows).map((r) => r.info.name).join(', ')

  return (
    <Popover>
      <Tooltip content={on.length ? `Claude can use ${names}. Click to see what for, or to switch it off.` : `${names}: off for Claude. Click to switch on.`}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={on.length ? `Claude can use ${names}` : `${names} off for Claude`}
            data-testid="connections-chip"
            className={cn(
              'inline-flex h-6 max-w-36 min-w-0 items-center gap-1 rounded-md px-1.5 text-2xs transition-colors duration-100 ease-out hover:bg-hover data-[state=open]:bg-active',
              on.length ? 'text-fg-subtle hover:text-fg-muted' : 'text-fg-faint',
            )}
          >
            <ConnectionGlyph id={(on[0] ?? rows[0]!).info.id} size={11} />
            <span className={cn('min-w-0 truncate', !on.length && 'line-through decoration-fg-faint/70')}>{names}</span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent side="top" padded={false} className="w-76 max-w-[calc(100vw-16px)]">
        <div className="flex flex-col">
          <p className="px-3 pt-2.5 pb-1 text-2xs font-medium text-fg-subtle select-none">What Claude can use besides Foliage</p>
          {rows.map((row) => (
            <div key={row.info.id} className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5 last:border-b-0">
              <div className="flex items-center gap-2">
                <ConnectionGlyph id={row.info.id} size={14} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{row.label}</span>
                <Switch checked={row.on} onCheckedChange={row.set} aria-label={`Claude may use ${row.info.name}`} />
              </div>
              <p className={cn('text-xs', row.on ? 'text-fg-muted' : 'text-fg-subtle')}>
                {row.on ? row.what : `Off: Claude won't use ${row.info.name}.`}
              </p>
              {row.on && row.ask ? <Checkbox checked={row.ask.checked} onCheckedChange={(v) => row.ask!.set(v === true)} label={row.ask.label} /> : null}
            </div>
          ))}
          <div className="border-t border-line p-1">
            <Button size="sm" variant="ghost" icon={Settings} fullWidth className="justify-start" onClick={() => openSettings('connections')}>
              All connections…
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

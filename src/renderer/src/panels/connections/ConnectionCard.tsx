/**
 * One connection in Settings: what it is, its state, the token field (masked,
 * paste-friendly), check / replace / remove, and the spending setting.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { CircleAlert, ExternalLink, Eye, EyeOff, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react'
import type { ConnectionInfo, ConnectionStatus } from '@shared/connections'
import { Badge, Button, ConfirmDialog, Icon, IconButton, Input, Spinner, Switch, Collapse } from '@/components/ui'
import type { BadgeVariant } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { ConnectionGlyph } from './ConnectionGlyph'
import { useConnectionsStore } from './store'

function statusBadge(status: ConnectionStatus): { label: string; variant: BadgeVariant } {
  if (!status.connected) return { label: 'Not connected', variant: 'neutral' }
  if (status.unreadable) return { label: 'Needs your token again', variant: 'warning' }
  switch (status.check.state) {
    case 'ok': return status.enabled ? { label: 'Connected', variant: 'success' } : { label: 'Paused', variant: 'neutral' }
    case 'checking': return { label: 'Checking…', variant: 'neutral' }
    case 'rejected': return { label: 'Token not accepted', variant: 'danger' }
    case 'offline': return { label: 'Can’t reach it', variant: 'warning' }
    case 'error': return { label: 'Problem', variant: 'warning' }
    default: return { label: status.enabled ? 'Connected' : 'Paused', variant: status.enabled ? 'success' : 'neutral' }
  }
}

export function ago(at: number | null): string {
  if (!at) return ''
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  return m < 60 ? `${m} min ago` : `at ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}

export function Note({ tone, children }: { tone: 'danger' | 'warning'; children: ReactNode }) {
  return (
    <div role="alert" className="flex gap-2 rounded-md border border-line bg-panel px-2.5 py-2 text-xs text-fg-muted">
      <Icon icon={CircleAlert} size={13} className={cn('mt-px shrink-0', tone === 'danger' ? 'text-danger' : 'text-warning')} />
      <span className="selectable min-w-0">{children}</span>
    </div>
  )
}

function TokenForm({ info, status, secure, onDone }: { info: ConnectionInfo; status: ConnectionStatus; secure: boolean; onDone?: () => void }) {
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  const busy = useConnectionsStore((s) => s.busy[info.id] === 'saving')
  const error = useConnectionsStore((s) => s.errors[info.id] ?? null)
  const setToken = useConnectionsStore((s) => s.setToken)
  const clearError = useConnectionsStore((s) => s.clearError)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => () => clearError(info.id), [clearError, info.id])
  // Ready to paste, without scrolling Settings away from what is above (programs on this computer).
  useEffect(() => { input.current?.focus({ preventScroll: true }) }, [])

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault()
    if (!value.trim() || busy) return
    const token = value
    // The field forgets the token as soon as it is handed over.
    setValue('')
    setShown(false)
    if (await setToken(info.id, token)) onDone?.()
    else input.current?.focus()
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2" aria-label={`${info.name} ${info.tokenLabel}`}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={`token-${info.id}`} className="text-xs font-medium text-fg-muted">
          {status.connected ? `New ${info.tokenLabel}` : `Your ${info.name} ${info.tokenLabel}`}
        </label>
        <button
          type="button"
          onClick={() => void bridge.invoke('connections:openPage', info.id, 'token')}
          className="inline-flex items-center gap-1 rounded-sm text-xs text-accent-hover transition-colors duration-100 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          Where do I find this?
          <Icon icon={ExternalLink} size={11} />
        </button>
      </div>
      <div className="flex gap-2">
        <Input
          ref={input}
          id={`token-${info.id}`}
          size="md"
          type={shown ? 'text' : 'password'}
          mono={value.length > 0}
          icon={KeyRound}
          value={value}
          disabled={!secure || busy}
          invalid={!!error}
          placeholder={`Paste your ${info.tokenLabel}`}
          onChange={(e) => { setValue(e.target.value); if (error) clearError(info.id) }}
          wrapperClassName="flex-1"
          trailing={value ? (
            <IconButton label={shown ? 'Hide token' : 'Show token'} icon={shown ? EyeOff : Eye} size="sm" variant="ghost" tooltip={false} onClick={() => setShown(!shown)} />
          ) : undefined}
        />
        <Button type="submit" variant="primary" size="md" loading={busy} disabled={!secure || !value.trim()}>
          {status.connected ? 'Replace' : 'Connect'}
        </Button>
        {onDone ? <Button size="md" variant="ghost" onClick={onDone}>Cancel</Button> : null}
      </div>
      {error ? <Note tone="danger">{error}</Note> : null}
    </form>
  )
}

export function ConnectionCard({ info, status, secure, secureProblem }: { info: ConnectionInfo; status: ConnectionStatus; secure: boolean; secureProblem: string | null }) {
  const [replacing, setReplacing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const check = useConnectionsStore((s) => s.check)
  const remove = useConnectionsStore((s) => s.remove)
  const setOptions = useConnectionsStore((s) => s.setOptions)
  const removing = useConnectionsStore((s) => s.busy[info.id] === 'removing')
  const badge = statusBadge(status)
  const checking = status.check.state === 'checking'

  return (
    <section aria-labelledby={`connection-${info.id}`} className="rounded-lg border border-line bg-raised" data-connection={info.id}>
      <header className="flex items-start gap-3 px-4 pt-4">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-fg-muted">
          <ConnectionGlyph id={info.id} size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 id={`connection-${info.id}`} className="truncate text-sm font-semibold text-fg">{info.name}</h3>
            <span className="text-2xs text-fg-faint select-none">Optional</span>
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">{info.purpose}</p>
        </div>
        <Badge variant={badge.variant} size="md" dot={badge.variant === 'success'} className="mt-0.5">
          {checking ? <Spinner size={10} label="Checking" /> : null}
          {badge.label}
        </Badge>
      </header>

      <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
        {!status.connected ? (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-fg-subtle">You need</dt>
              <dd className="text-fg-muted">{info.needs}</dd>
              <dt className="text-fg-subtle">Cost</dt>
              <dd className="text-fg-muted">{info.cost}</dd>
            </dl>
            {secure ? <TokenForm info={info} status={status} secure={secure} /> : (
              <div className="flex gap-2 rounded-md border border-line bg-panel px-2.5 py-2 text-xs text-fg-muted" role="alert">
                <Icon icon={ShieldAlert} size={13} className="mt-px shrink-0 text-warning" />
                <span className="min-w-0"><span className="font-medium text-fg">Tokens can’t be saved safely on this computer.</span> {secureProblem}</span>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex min-w-0 flex-col gap-1 rounded-md border border-line bg-panel py-2 pr-1.5 pl-3">
              <p className="selectable pr-1.5 text-sm text-fg">
                {status.check.state === 'ok'
                  ? status.check.balance ? <><span className="text-fg-subtle">Balance</span> {status.check.balance}</> : 'Your token works'
                  : status.check.state === 'checking' ? 'Checking your token…'
                    : status.unreadable ? 'The saved token can’t be read'
                      : status.check.state === 'unchecked' ? 'Token saved'
                        : status.check.state === 'rejected' ? 'This token doesn’t work'
                          : status.check.state === 'offline' ? `Can’t reach ${info.name} right now` : `${info.name} had a problem`}
              </p>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 flex-1 truncate text-2xs text-fg-subtle">
                  <span className="font-mono tabular">{status.hint}</span>
                  {status.check.at && status.check.state !== 'checking' ? <span> · checked {ago(status.check.at)}</span> : null}
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button size="sm" variant="ghost" icon={RefreshCw} disabled={checking || status.unreadable} onClick={() => void check(info.id)}>
                    Check
                  </Button>
                  {!replacing ? <Button size="sm" variant="ghost" onClick={() => setReplacing(true)}>Replace…</Button> : null}
                  <Button size="sm" variant="ghost" loading={removing} onClick={() => setConfirmRemove(true)}>Remove</Button>
                </div>
              </div>
            </div>
            {status.check.message && !checking ? <Note tone={status.check.state === 'rejected' ? 'danger' : 'warning'}>{status.check.message}</Note> : null}
            {status.unreadable && !replacing ? <Note tone="warning">The saved token can’t be read on this computer anymore. Replace it with your token to keep using {info.name}.</Note> : null}
            <Collapse open={replacing || status.unreadable} gap={12}>
              <TokenForm info={info} status={status} secure={secure} onDone={() => setReplacing(false)} />
            </Collapse>

            <div className="flex flex-col gap-2 border-t border-line pt-3">
              <SettingRow
                label={`Let the AI use ${info.name}`}
                hint={status.enabled ? 'The AI can offer it when you ask for art its own tools can’t easily make.' : `Paused: the AI doesn’t see ${info.name} at all.`}
                checked={status.enabled}
                onChange={(enabled) => void setOptions(info.id, { enabled })}
              />
              <SettingRow
                label="Ask before using credits"
                hint={status.askBeforeSpending
                  ? 'Every request that spends credits waits for your OK, whatever the AI’s mode.'
                  : '“Edit automatically” and “Full auto” can spend without asking. “Ask first” still asks.'}
                checked={status.askBeforeSpending}
                disabled={!status.enabled}
                onChange={(askBeforeSpending) => void setOptions(info.id, { askBeforeSpending })}
              />
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${info.name}?`}
        description={`The token is deleted from this computer and the AI stops using ${info.name}. Art already in your projects stays. Your ${info.name} account isn’t changed.`}
        confirmLabel="Remove"
        danger
        onConfirm={() => remove(info.id)}
      />
    </section>
  )
}

export function SettingRow({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className={cn('flex items-start justify-between gap-4', disabled && 'opacity-50')}>
      <div className="min-w-0">
        <p className="text-sm text-fg">{label}</p>
        <p className="mt-0.5 text-xs text-fg-subtle">{hint}</p>
      </div>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} className="mt-1" />
    </div>
  )
}

import { CircleAlert, CircleCheck, CircleDashed, ExternalLink, RefreshCw } from 'lucide-react'
import { Button, Icon, toast } from '@/components/ui'
import { selectProvider, useAgentStore } from '@/store/agent'
import type { AgentProviderStatus } from '@shared/agent'
import { CopyButton } from '@/panels/agent/CopyButton'

function Account({ id, guide, status }: { id: AgentProviderStatus['id']; guide: string; status: AgentProviderStatus | null }) {
  const codex = id === 'codex'
  const label = codex ? 'Codex' : 'Claude Code'
  const checked = !!status && (status.installed || !!status.problem)
  const signedIn = status?.authenticated === true
  const title = !checked ? 'Not checked' : signedIn ? (codex ? 'Signed in with ChatGPT' : 'Signed in')
    : !status.installed ? 'Check installation'
    : status.authenticated === false ? 'Sign-in needed' : 'Sign-in unconfirmed'
  const command = checked && status.installed && status.authenticated === false ? (codex ? 'codex login' : 'claude') : null
  return (
    <section aria-label={label} className="flex flex-col gap-2 rounded-lg border border-line bg-raised p-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-fg">{label}</h3>
        {status?.version && <span className="text-xs text-fg-subtle tabular">{status.version.replace(/ \(Claude Code\)$/, '')}</span>}
        <Button variant="ghost" size="sm" className="ml-auto" trailingIcon={ExternalLink} asChild>
          <a href={guide} target="_blank" rel="noreferrer noopener">Setup guide</a>
        </Button>
      </div>
      <p role="status" className="flex items-center gap-2 text-sm text-fg">
        <Icon icon={!checked ? CircleDashed : signedIn ? CircleCheck : CircleAlert} size={15}
          className={signedIn ? 'text-success' : 'text-fg-muted'} />
        {title}
      </p>
      {status?.problem && <p className="text-sm text-fg-muted">{status.problem}</p>}
      {command && (
        <div className="flex items-center gap-2 self-start rounded-md border border-line bg-panel pl-2">
          <code className="selectable text-xs text-fg">{command}</code>
          <CopyButton text={command} label="Copy sign-in command" />
        </div>
      )}
      {codex && <p className="text-xs text-fg-subtle">You can check your Codex sign-in here. Chat still uses Claude Code.</p>}
    </section>
  )
}

export function AiAccountsSection() {
  const claude = useAgentStore(s => selectProvider(s, 'claude'))
  const codex = useAgentStore(s => selectProvider(s, 'codex'))
  const loading = useAgentStore(s => s.statusLoading)
  const refresh = useAgentStore(s => s.refreshStatus)
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold text-fg">AI accounts</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Check the coding assistants installed on this computer. Sign-in stays with each app.
          Checking sends no prompts or game files.
        </p>
      </div>
      <Account id="claude" status={claude} guide="https://code.claude.com/docs/en/setup" />
      <Account id="codex" status={codex} guide="https://developers.openai.com/codex/cli/" />
      <Button variant="primary" icon={RefreshCw} loading={loading} className="self-start"
        onClick={() => void refresh(true, true).catch(() => toast.error('Could not check accounts. Try again.'))}>
        {codex?.installed || codex?.problem ? 'Check again' : 'Check accounts'}
      </Button>
    </div>
  )
}

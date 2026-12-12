import { useState } from 'react'
import { bridge } from '@/lib/bridge'
import type { Result } from '@shared/project'
import { CircleAlert, CircleCheck, CircleDashed, ExternalLink, RefreshCw } from 'lucide-react'
import { Button, Icon, toast } from '@/components/ui'
import { selectProvider, useAgentStore } from '@/store/agent'
import type { AgentProviderStatus, CodexCompatibility } from '@shared/agent'
import { CopyButton } from '@/panels/agent/CopyButton'

function CodexToolsCheck() {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<Result<CodexCompatibility> | null>(null)
  async function check() {
    setChecking(true)
    setResult(null)
    try {
      setResult(await bridge.invoke('agent:checkCodexTools'))
    } catch {
      setResult({ ok: false, error: 'Could not check editor tools. Try again.' })
    } finally {
      setChecking(false)
    }
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2">
      <div className="flex items-center gap-3">
        <Button size="sm" loading={checking} className="shrink-0" onClick={() => void check()}>
          Check editor tools
        </Button>
        <p className="text-xs text-fg-muted" role="status">
          {checking ? 'Checking in a temporary folder…'
            : result?.ok ? `Codex accepted ${result.value.tools} editor tools. No prompt was sent.`
            : result?.error ?? 'Test compatibility in a temporary folder without starting a chat.'}
        </p>
      </div>
      {result?.ok && result.value.inheritedInstructions && (
        <p className="flex items-start gap-2 text-xs text-fg-muted" role="status">
          <Icon icon={CircleAlert} size={14} className="shrink-0" />
          Codex loaded extra instructions. Foliage blocks chat with this profile to keep those instructions out of your game.
        </p>
      )}
    </div>
  )
}

function Account({ id, guide, status }: { id: AgentProviderStatus['id']; guide: string; status: AgentProviderStatus | null }) {
  const codex = id === 'codex'
  const label = codex ? 'Codex' : 'Claude Code'
  const checked = !!status && (status.installed || !!status.problem)
  const loading = useAgentStore(s => s.statusLoading)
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
      {codex && <p className="text-xs text-fg-subtle">Chat still uses Claude Code.</p>}
      {codex && signedIn && !loading && <CodexToolsCheck />}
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

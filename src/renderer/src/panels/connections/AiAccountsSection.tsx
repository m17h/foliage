import { useEffect, useRef, useState } from 'react'
import { bridge } from '@/lib/bridge'
import type { Result } from '@shared/project'
import { CircleAlert, CircleCheck, CircleDashed, ExternalLink, RefreshCw } from 'lucide-react'
import { Button, Icon, Spinner, Switch, toast } from '@/components/ui'
import { selectProvider, useAgentStore } from '@/store/agent'
import type { AgentProviderStatus, CodexCompatibility } from '@shared/agent'
import { ClaudeSignIn } from '@/panels/agent/ClaudeSignIn'

/** Codex's own ChatGPT sign-in in the browser; Foliage keeps it apart from the terminal's. */
export function CodexSignIn({ primary = false, size = 'sm' }: { primary?: boolean; size?: 'sm' | 'md' }) {
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const refresh = useAgentStore(s => s.refreshStatus)
  const loading = useAgentStore(s => s.statusLoading)
  function cancel() {
    if (!pending.current) return
    pending.current = false
    void bridge.invoke('agent:cancelCodexLogin').catch(() => undefined)
  }
  useEffect(() => cancel, [])
  async function signIn() {
    pending.current = true
    setWaiting(true)
    setError('')
    try {
      const result = await bridge.invoke('agent:loginCodex')
      if (!pending.current) return
      if (!result.ok) setError(result.error)
      else await refresh(true, true)
    } catch {
      setError('Could not sign in. Check accounts and try again.')
    } finally {
      pending.current = false
      setWaiting(false)
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {waiting ? (
          <>
            <span className="flex items-center gap-2 text-xs text-fg-muted" role="status"><Spinner size={12} label={null} />Continue in your browser.</span>
            <Button size="sm" onClick={cancel}>Cancel</Button>
          </>
        ) : (
          <Button size={size} variant={primary ? 'primary' : 'secondary'} disabled={loading} trailingIcon={ExternalLink} onClick={() => void signIn()}>
            Sign in with ChatGPT
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-fg-muted">{error}</p>}
    </>
  )
}

function CodexToolsCheck() {
  const [checking, setChecking] = useState(false)
  const refresh = useAgentStore(s => s.refreshStatus)
  async function signOut() {
    setChecking(true)
    try {
      const result = await bridge.invoke('agent:logoutCodex')
      if (!result.ok) toast.error(result.error)
      else await refresh(true, true)
    } catch {
      toast.error('Could not sign out. Check accounts and try again.')
    } finally { setChecking(false) }
  }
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
          {checking ? 'Checking editor tools…'
            : result?.ok ? `Codex accepted ${result.value.tools} editor tools. No prompt was sent.`
            : result?.error ?? 'Check compatibility without opening a game or sending a prompt.'}
        </p>
      </div>
      <Button size="sm" variant="ghost" className="self-start" disabled={checking} onClick={() => void signOut()}>
        Sign out of Codex in Foliage
      </Button>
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
      {status?.problem && !(!codex && status.authenticated === false) && <p className="text-sm text-fg-muted">{status.problem}</p>}
      {!codex && <p className="text-xs text-fg-muted">
        {signedIn ? 'Claude Code replies in chat by default.'
          : 'Use your Claude subscription. Your sign-in stays with Claude Code; Foliage never sees it.'}
      </p>}
      {!codex && status?.installed && !signedIn && <ClaudeSignIn size="sm" primary={false} />}
      {codex && <p className="text-xs text-fg-muted">
        {signedIn ? 'Choose Codex beside the model in chat. Codex can use editor tools only.'
          : 'Use your ChatGPT subscription. Foliage keeps its Codex sign-in separate from your terminal.'}
      </p>}
      {codex && status?.installed && !signedIn && <CodexSignIn />}
      {codex && signedIn && !loading && <CodexToolsCheck />}
    </section>
  )
}

function ChatPreferences() {
  const confirmStop = useAgentStore(s => s.confirmStop)
  return (
    <section aria-label="Chat" className="mt-2 flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="text-sm font-semibold text-fg">Chat</h3>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-fg">Ask before stopping a reply</p>
          <p className="text-xs text-fg-muted">Stop asks first, so a stray click doesn’t end the AI’s work and its sub-agents’.</p>
        </div>
        <Switch aria-label="Ask before stopping a reply" checked={confirmStop}
          onCheckedChange={(on) => useAgentStore.getState().setConfirmStop(on)} />
      </div>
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
          Sign in to the coding assistants installed on this computer. Sign-in stays with each app.
          Checking sends no prompts or game files.
        </p>
      </div>
      <Account id="claude" status={claude} guide="https://code.claude.com/docs/en/setup" />
      <Account id="codex" status={codex} guide="https://developers.openai.com/codex/cli/" />
      <Button variant="primary" icon={RefreshCw} loading={loading} className="self-start"
        onClick={() => void refresh(true, true).catch(() => toast.error('Could not check accounts. Try again.'))}>
        {codex?.installed || codex?.problem ? 'Check again' : 'Check accounts'}
      </Button>
      <ChatPreferences />
    </div>
  )
}

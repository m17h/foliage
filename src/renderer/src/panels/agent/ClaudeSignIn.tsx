/** Signs in to Claude Code from Foliage: Claude Code's own browser sign-in, started and watched by the editor. */
import { useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { bridge } from '@/lib/bridge'
import { Button, Input, Spinner, toast } from '@/components/ui'
import { selectProvider, agentStore, useAgentStore } from '@/store/agent'

export function ClaudeSignIn({ size = 'md', primary = true }: { size?: 'sm' | 'md'; primary?: boolean }) {
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const [askCode, setAskCode] = useState(false)
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const pending = useRef(false)
  const refresh = useAgentStore((s) => s.refreshStatus)
  const loading = useAgentStore((s) => s.statusLoading)

  function cancel() {
    if (!pending.current) return
    pending.current = false
    void bridge.invoke('agent:cancelClaudeLogin').catch(() => undefined)
  }
  // Leaving the screen ends a sign-in nobody is waiting for.
  useEffect(() => cancel, [])

  async function signIn() {
    pending.current = true
    setWaiting(true)
    setError('')
    setAskCode(false)
    setCode('')
    try {
      const result = await bridge.invoke('agent:loginClaude')
      if (!pending.current) return
      if (!result.ok) setError(result.error)
      else {
        // The editor checked the sign-in already; this picks up its answer.
        await refresh(false)
        if (selectProvider(agentStore.getState(), 'claude')?.authenticated !== true) await refresh(false)
        toast.success('Signed in to Claude Code')
      }
    } catch {
      setError('Could not sign in. Check accounts and try again.')
    } finally {
      pending.current = false
      setWaiting(false)
    }
  }

  async function sendCode() {
    setSending(true)
    try {
      const result = await bridge.invoke('agent:claudeLoginCode', code)
      if (!result.ok) setError(result.error)
      else setError('')
    } catch {
      setError('Could not send the code. Try again.')
    } finally { setSending(false) }
  }

  if (!waiting) {
    return (
      <div className="flex flex-col items-start gap-2">
        <Button variant={primary ? 'primary' : 'secondary'} size={size} disabled={loading} trailingIcon={ExternalLink}
          onClick={() => void signIn()}>
          Sign in with Claude
        </Button>
        {error && <p role="alert" className="selectable text-xs text-fg-muted">{error}</p>}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line bg-raised p-3">
      <p className="flex items-center gap-2 text-sm font-medium text-fg" role="status">
        <Spinner size={14} label={null} />
        Continue in your browser
      </p>
      <p className="text-xs text-fg-muted">Approve the sign-in on claude.ai. Foliage carries on by itself.</p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="sm" trailingIcon={ExternalLink} onClick={() => void bridge.invoke('agent:openClaudeLogin').catch(() => undefined)}>
          Open again
        </Button>
        <Button size="sm" onClick={cancel}>Cancel</Button>
      </div>
      {askCode ? (
        <form className="flex items-center gap-2 pt-1" onSubmit={(event) => { event.preventDefault(); if (code.trim()) void sendCode() }}>
          <Input aria-label="Code from the sign-in page" placeholder="Paste the code" value={code} autoFocus
            spellCheck={false} autoComplete="off" className="min-w-0 flex-1" onChange={(event) => setCode(event.target.value)} />
          <Button size="sm" type="submit" loading={sending} disabled={!code.trim()}>Continue</Button>
        </form>
      ) : (
        <Button size="sm" variant="ghost" className="-ml-2 self-start text-fg-muted" onClick={() => setAskCode(true)}>
          The page shows a code?
        </Button>
      )}
      {error && <p role="alert" className="selectable text-xs text-fg-muted">{error}</p>}
    </div>
  )
}

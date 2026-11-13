/** Setup and onboarding states: checking, not installed, not signed in, and an empty conversation. */
import type { ReactNode } from 'react'
import { ArrowUpRight, CircleAlert, ExternalLink, RefreshCw } from 'lucide-react'
import type { AgentProviderStatus } from '@shared/agent'
import type { SceneMode } from '@shared/scene'
import { isEmptyWorld } from '@shared/scene-ops'
import { Button, Icon, Spinner, isMac } from '@/components/ui'
import { useAgentStore } from '@/store/agent'
import { useSceneStore } from '@/store/scene'
import { CopyButton } from './CopyButton'
import { ProviderGlyph } from './ProviderGlyph'
import { focusComposer, useAgentUi } from './lib/ui-store'

const SETUP_GUIDE_URL = 'https://code.claude.com/docs/en/setup'

const INSTALL_COMMAND = isMac
  ? 'curl -fsSL https://claude.ai/install.sh | bash'
  : 'irm https://claude.ai/install.ps1 | iex'

function GlyphTile() {
  return (
    <div className="flex size-10 items-center justify-center rounded-lg border border-line bg-raised text-fg-muted">
      <ProviderGlyph size={20} />
    </div>
  )
}

function Command({ command, caption }: { command: string; caption?: string }) {
  return (
    <div className="flex flex-col gap-1">
      {caption ? <span className="text-2xs text-fg-subtle select-none">{caption}</span> : null}
      <div className="flex min-h-8 min-w-0 items-start gap-1 rounded-md border border-line bg-raised py-0.5 pr-0.5 pl-2.5">
        <code className="selectable min-w-0 flex-1 py-1.5 font-mono text-xs break-all text-fg">{command}</code>
        <CopyButton text={command} label="Copy command" />
      </div>
    </div>
  )
}

function Step({ index, title, children }: { index: number; title: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-line-strong text-2xs font-medium text-fg-muted tabular select-none">
        {index}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
        <p className="text-sm text-fg">{title}</p>
        {children}
      </div>
    </li>
  )
}

function SetupFrame({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-90 flex-col gap-4 px-5 pt-10 pb-6">
        <GlyphTile />
        <h2 className="text-md font-semibold text-fg">{title}</h2>
        {children}
        <div className="flex flex-wrap items-center gap-2 pt-1">{footer}</div>
      </div>
    </div>
  )
}

function CheckAgain() {
  const refreshStatus = useAgentStore((s) => s.refreshStatus)
  const loading = useAgentStore((s) => s.statusLoading)
  return (
    <Button variant="primary" icon={RefreshCw} loading={loading} onClick={() => void refreshStatus()}>
      Check again
    </Button>
  )
}

function Problem({ text }: { text: string }) {
  return (
    <div className="flex gap-2 rounded-md border border-line bg-raised px-2.5 py-2 text-xs text-fg-muted">
      <Icon icon={CircleAlert} size={13} className="mt-px shrink-0 text-warning" />
      <p className="selectable min-w-0 break-words">{text}</p>
    </div>
  )
}

export function CheckingState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-fg-subtle" role="status">
      <Spinner size={16} label={null} />
      <span>Looking for Claude Code…</span>
    </div>
  )
}

export function NotInstalledState({ provider }: { provider: AgentProviderStatus | null }) {
  return (
    <SetupFrame
      title="Connect Claude Code"
      footer={
        <>
          <CheckAgain />
          <Button variant="ghost" trailingIcon={ExternalLink} asChild>
            <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer noopener">
              Setup guide
            </a>
          </Button>
        </>
      }
    >
      <p className="text-base text-fg-muted">
        The engine works through your own Claude Code installation and subscription. It never handles your
        credentials; your sign-in stays with Claude Code.
      </p>
      {provider?.problem ? <Problem text={provider.problem} /> : null}
      <ol className="flex flex-col gap-4">
        <Step index={1} title="Install Claude Code">
          <Command command={INSTALL_COMMAND} caption={isMac ? 'In Terminal' : 'In PowerShell'} />
          <Command command="npm install -g @anthropic-ai/claude-code" caption="Or with npm" />
        </Step>
        <Step index={2} title="Run it once and sign in">
          <Command command="claude" />
        </Step>
      </ol>
    </SetupFrame>
  )
}

export function SignInState({ provider }: { provider: AgentProviderStatus }) {
  return (
    <SetupFrame title="Sign in to Claude Code" footer={<CheckAgain />}>
      <p className="text-base text-fg-muted">
        Claude Code{provider.version ? ` ${provider.version}` : ''} is installed but not signed in. Open a terminal, run{' '}
        <code className="rounded-sm bg-active px-1 font-mono text-sm text-fg">claude</code>, and sign in with your
        Claude account. The engine uses that sign-in and never sees your credentials.
      </p>
      {provider.problem ? <Problem text={provider.problem} /> : null}
      <Command command="claude" caption={isMac ? 'In Terminal' : 'In PowerShell or Windows Terminal'} />
    </SetupFrame>
  )
}

const EXAMPLES = [
  'Build a small forest clearing with a campfire in the middle',
  'Give the scene a warm sunset sky and softer shadows',
  'Scatter a dozen rocks of different sizes around the selection',
  'Walk me through how this scene is organized',
]

/** First steps for a world with nothing in it yet (a new project). */
const FIRST_STEPS: Record<SceneMode, string[]> = {
  '3d': [
    'Make a player I can run around and jump with',
    'Build a small forest clearing with a campfire in the middle',
    'Add coins to collect and a counter that shows how many I have',
    'Suggest a few small 3D games I could make here',
  ],
  '2d': [
    'Make a platformer character that runs and jumps',
    'Build a first level with ground and a few platforms',
    'Add gems to collect and a counter that shows how many I have',
    'Suggest a few small 2D games I could make here',
  ],
}

export function EmptyConversation({ threadId }: { threadId: string }) {
  const setDraft = useAgentUi((s) => s.setDraft)
  const firstSteps = useSceneStore((s) => (isEmptyWorld(s.doc) ? FIRST_STEPS[s.doc!.mode] : null))
  const examples = firstSteps ?? EXAMPLES
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex min-h-full flex-col justify-end gap-5 px-4 pt-8 pb-4">
        <div className="flex flex-col gap-3">
          <GlyphTile />
          <div className="flex flex-col gap-1">
            <h2 className="text-md font-semibold text-fg">What should we build?</h2>
            <p className="text-sm text-fg-muted">
              Describe a change and Claude Code makes it in this project. Watch the scene update in the viewport as it
              works.
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-2xs font-medium text-fg-subtle select-none">Try</span>
          {examples.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setDraft(threadId, example)
                focusComposer()
              }}
              className="group/ex flex min-h-8 items-center gap-2 rounded-md border border-line bg-raised px-2.5 py-1.5 text-left text-sm text-fg-muted transition-colors duration-100 ease-out hover:border-line-strong hover:bg-hover hover:text-fg"
            >
              <span className="min-w-0 flex-1">{example}</span>
              <Icon
                icon={ArrowUpRight}
                size={13}
                className="shrink-0 text-fg-faint opacity-0 transition-opacity duration-100 group-hover/ex:opacity-100"
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

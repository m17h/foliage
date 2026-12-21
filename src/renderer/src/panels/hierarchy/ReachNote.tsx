/**
 * The quiet line under the Objects panel: what can't be changed by hand yet
 * (play/reach.ts). It shows only when something was found, opens a short
 * list on a click, and each entry has its one next step: split a model right
 * here, or a request to the AI, written and ready to send.
 */
import { useState } from 'react'
import { ChevronRight, Hand, Sparkles, SquareSplitHorizontal } from 'lucide-react'
import { Button, PanelFooter, Popover, PopoverContent, PopoverTrigger } from '@/components/ui'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { sayFine, useReach } from '@/play/reach'
import { usePlayStore } from '@/store/play'
import { splitModelByHand } from '@/world/split-model'
import type { ReachFinding } from '@shared/reach'

export function ReachNote() {
  const findings = useReach((s) => s.findings)
  const [open, setOpen] = useState(false)
  if (!findings.length) return null
  return (
    <PanelFooter>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="reach-note"
            className="flex h-8 w-full items-center gap-2 px-3 text-left text-xs text-fg-subtle hover:bg-hover hover:text-fg-muted data-[state=open]:bg-hover data-[state=open]:text-fg-muted"
          >
            <Hand size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">Not changeable by hand yet</span>
            <span className="tabular">{findings.length}</span>
            <ChevronRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
          </button>
        </PopoverTrigger>
        <PopoverContent padded={false} side="right" align="end" className="w-[min(360px,calc(100vw-32px))]">
          <div className="border-b border-line px-3 py-2.5">
            <div className="text-sm font-medium text-fg">Not changeable by hand yet</div>
            <div className="mt-0.5 text-xs text-fg-subtle">Your game works fine. These parts live in its code or in one big model, so you can’t click them.</div>
          </div>
          <ul className="max-h-[min(420px,60vh)] overflow-y-auto">
            {findings.map((f) => (
              <Entry key={f.key} finding={f} onDone={() => setOpen(false)} />
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </PanelFooter>
  )
}

function Entry({ finding, onDone }: { finding: ReachFinding; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const stopped = usePlayStore((s) => s.status === 'stopped')
  const split = finding.kind === 'level' && stopped && finding.entityId
  return (
    <li className="border-b border-line px-3 py-2.5 last:border-b-0">
      <div className="text-sm text-fg">{finding.title}</div>
      <div className="mt-0.5 text-xs text-fg-subtle">{finding.why}</div>
      <div className="mt-2 flex items-center gap-1.5">
        {split ? (
          <Button
            size="sm"
            icon={SquareSplitHorizontal}
            loading={busy}
            onClick={() => {
              setBusy(true)
              void splitModelByHand(split).then((done) => {
                setBusy(false)
                if (done) onDone()
              })
            }}
          >
            Split into pieces
          </Button>
        ) : (
          <Button
            size="sm"
            variant="accent"
            icon={Sparkles}
            onClick={() => {
              onDone()
              draftAgentRequest(finding.where ? `${finding.ask} (It is in ${finding.where}.)` : finding.ask)
            }}
          >
            Ask AI to fix this
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => sayFine(finding.key)}>
          Fine as it is
        </Button>
      </div>
    </li>
  )
}

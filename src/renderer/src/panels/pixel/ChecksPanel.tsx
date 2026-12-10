/**
 * The document's quality checks as a calm, short list: what the library's
 * checks found, in plain words ("3 stray pixels on the cape"), why it
 * matters in one line, and the fix. Picking a finding rings its pixels on
 * the canvas; safe fixes are one click (the same operation the AI uses);
 * the rest go to the AI. Findings can be dismissed. This list is what
 * teaches a beginner the craft, so it stays kind and brief.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleCheck, Eye, ListChecks, Sparkles, WandSparkles, X } from 'lucide-react'
import { craftReport, deflickerCels } from '@shared/pixel/craft'
import { setCels } from '@shared/pixel/ops'
import type { OpTarget, PixelOp } from '@shared/pixel/ops'
import { Button, IconButton, Section, Spinner, Switch, Tooltip, Collapse } from '@/components/ui'
import { cn } from '@/lib/cn'
import { handOff as draftAgentRequest } from './handoff'
import { file as pixelFile, onPixelChange, usePixelStore } from '@/store/pixel'
import { activeFrame, activeLayerId, setFrame, userApply, userReplace } from './actions'
import { currentTarget, useDocUi } from './hooks'
import { craftIssue, sortCraft, type CraftIssue } from './craft-issues'
import { openPolish } from './PolishDialog'
import { quickRequestText, requestScope } from './requests'
import { useStudioContext } from './studio-context'
import { useStudio } from './studio-store'

/** Above this many pixels the animation checks only run when asked ("All frames"). */
const LARGE = 128 * 128

const DOT: Record<CraftIssue['severity'], string> = { error: 'bg-danger', warn: 'bg-warning', info: 'bg-fg-faint' }

export function ChecksPanel({ path }: { path: string }) {
  const { setFindings } = useStudioContext()
  const frame = usePixelStore((s) => s.views[path]?.frame ?? 0)
  const ui = useDocUi(path)
  const patchDoc = useStudio((s) => s.patchDoc)
  const [allFrames, setAllFrames] = useState(false)
  const [issues, setIssues] = useState<CraftIssue[] | null>(null)
  const [score, setScore] = useState<number | null>(null)
  const tiled = useStudio((s) => s.view.tiled)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const version = useRef(0)

  // Re-check shortly after changes stop (never while a stroke is still going).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const run = () => {
      const doc = pixelFile(path)?.doc
      if (!doc) return
      const mine = ++version.current
      setBusy(true)
      timer = setTimeout(() => {
        const f = activeFrame(path, doc)
        const frames = allFrames ? doc.frames.map((_, i) => i) : [f]
        const report = craftReport(allFrames || doc.width * doc.height <= LARGE ? doc : { ...doc, animations: [] }, { frames, tile: tiled })
        if (mine !== version.current) return
        setIssues(sortCraft(report.findings.map((i) => craftIssue(i, doc, f))))
        setScore(report.score)
        setBusy(false)
      }, 30)
    }
    run()
    let idle: ReturnType<typeof setTimeout> | null = null
    const off = onPixelChange(path, () => {
      if (idle) clearTimeout(idle)
      idle = setTimeout(run, 450)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
      if (idle) clearTimeout(idle)
    }
  }, [path, frame, allFrames, tiled])

  const shown = useMemo(() => (issues ?? []).filter((i) => !ui.dismissed.includes(i.key)), [issues, ui.dismissed])
  // What the header counts and "fix all" sends: the problems, not the tips (one number for both).
  const problems = useMemo(() => shown.filter((i) => i.severity !== 'info'), [shown])

  useEffect(() => {
    if (picked && !shown.some((i) => i.key === picked)) {
      setPicked(null)
      setFindings([])
    }
  }, [shown, picked, setFindings])
  useEffect(() => () => setFindings([]), [setFindings])

  const pick = (issue: CraftIssue) => {
    const next = picked === issue.key ? null : issue.key
    setPicked(next)
    setFindings(next ? issue.at : [])
  }

  const fix = (issue: CraftIssue) => {
    const doc = pixelFile(path)?.doc
    const f = issue.fix
    if (!doc || !f) return
    if (f.kind === 'polish') return openPolish(path)
    const frame = activeFrame(path, doc)
    const frames = allFrames ? ('all' as const) : frame
    const layers = (f.allLayers ? doc.layers.filter((l) => l.visible && !l.locked && !l.tags.some((t) => ['reference', 'guide'].includes(t))) : doc.layers.filter((l) => l.id === activeLayerId(path, doc))).map((l) => l.id)
    if (f.kind === 'deflicker') {
      // Pixels that differ for one frame only, per animation clip, on every unlocked layer: one step.
      let next = doc
      const clips = doc.animations.length ? doc.animations : [{ from: 0, to: doc.frames.length - 1, loop: true }]
      for (const a of clips) {
        const ids = Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i)
        for (const layer of doc.layers.filter((l) => !l.locked)) {
          const ups = deflickerCels(next, layer.id, ids, a.loop)
          if (ups.length) next = setCels(next, ups.map((u) => ({ layer: layer.id, frame: u.frame, data: u.data }))).doc
        }
      }
      if (next !== doc) userReplace(path, next, 'Remove flicker')
      return
    }
    const base = f.kind === 'cleanup' ? [{ op: 'cleanup' as const }] : (f.ops ?? [])
    const draws = base.filter((op) => ['cleanup', 'fixJaggies', 'removeAntiAliasing', 'outline', 'shade', 'removeStrays'].includes(op.op))
    const ops: (PixelOp & OpTarget)[] = draws.length ? layers.flatMap((layer) => draws.map((op) => ({ ...op, layer, frames }))) : base
    userApply(path, ops, f.label)
  }

  const askAll = () => {
    const target = currentTarget(path)
    if (target) draftAgentRequest(quickRequestText('fix-checks', target, { issues: problems.map((i) => i.line) }), requestScope(target))
  }

  return (
    <Section
      title={
        <span className="flex items-center gap-1.5">
          Checks
          {problems.length ? <span data-testid="checks-count" className="rounded-full bg-warning-soft px-1.5 text-2xs leading-4 text-warning tabular">{problems.length}</span> : null}
        </span>
      }
      icon={ListChecks}
      storageKey="pixel.checks"
      actions={busy ? <Spinner size={12} label="Checking" /> : null}
      contentClassName="flex flex-col gap-1.5 px-3 pb-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-2xs text-fg-subtle">{score !== null ? <>Craft score <b className="font-medium text-fg-muted tabular">{score}</b> of 100. </> : null}What makes pixel art look unfinished.</span>
        <span className="shrink-0 whitespace-nowrap"><Switch checked={allFrames} onCheckedChange={setAllFrames} label="All frames" /></span>
      </div>
      {issues === null ? null : shown.length === 0 ? (
        <p className="flex items-center gap-1.5 py-1 text-xs text-fg-muted">
          <CircleCheck size={14} strokeWidth={1.75} aria-hidden className="text-success" />
          {issues.length ? 'Nothing else to look at.' : allFrames ? 'No problems found in any frame.' : 'No problems found in this frame.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-1" aria-label="Findings">
          {shown.slice(0, 8).map((issue) => (
            <li key={issue.key}>
              <div
                role="button"
                tabIndex={0}
                aria-pressed={picked === issue.key}
                onClick={() => pick(issue)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    pick(issue)
                  }
                }}
                className={cn('group flex flex-col gap-1 rounded-md border px-2 py-1.5 outline-none focus-visible:ring-1 focus-visible:ring-accent', picked === issue.key ? 'border-warning/50 bg-warning-soft' : 'border-line bg-raised hover:border-line-strong')}
              >
                <div className="flex items-start gap-1.5">
                  <span aria-label={issue.severity === 'error' ? 'Problem' : issue.severity === 'warn' ? 'Worth fixing' : 'Tip'} role="img" className={cn('mt-1 size-1.5 shrink-0 rounded-full', DOT[issue.severity])} />
                  <span className="min-w-0 flex-1 text-xs font-medium text-fg">{issue.title}</span>
                  <IconButton
                    label="Dismiss (it’s on purpose)"
                    icon={X}
                    className="-my-0.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation()
                      patchDoc(path, (u) => ({ dismissed: [...u.dismissed, issue.key] }))
                    }}
                  />
                </div>
                <p className="pl-3 text-2xs leading-4 text-fg-muted">{issue.detail}</p>
                <Collapse open={picked === issue.key} gap={4}>
                  <div className="flex flex-wrap gap-1 pl-3" onClick={(e) => e.stopPropagation()}>
                    {issue.frame !== undefined && issue.frame !== frame ? (
                      <Tooltip content={`Go to frame ${issue.frame}`}>
                        <Button size="sm" variant="secondary" icon={Eye} onClick={() => {
                          setFrame(path, issue.frame!)
                          setFindings(issue.at)
                        }}>
                          Show me
                        </Button>
                      </Tooltip>
                    ) : null}
                    {issue.fix ? (
                      <Button size="sm" variant="secondary" icon={Sparkles} onClick={() => fix(issue)}>
                        {issue.fix.label}
                      </Button>
                    ) : null}
                    <Tooltip content="Fills the chat with this finding; you send it">
                      <Button
                        size="sm"
                        variant="accent"
                        icon={WandSparkles}
                        onClick={() => {
                          const target = currentTarget(path)
                          if (target) draftAgentRequest(quickRequestText('fix-checks', target, { issues: [issue.line] }), requestScope(target))
                        }}
                      >
                        Ask AI
                      </Button>
                    </Tooltip>
                  </div>
                </Collapse>
              </div>
            </li>
          ))}
        </ul>
      )}
      {shown.length > 8 ? <p className="pl-1 text-2xs text-fg-subtle">{shown.length - 8} more not shown; fix or dismiss some to see them.</p> : null}
      {problems.length > 1 ? (
        <Button size="sm" variant="accent" icon={WandSparkles} onClick={askAll} data-testid="checks-fix-all">
          Ask AI to fix all {problems.length}
        </Button>
      ) : null}
      {ui.dismissed.length ? (
        <button type="button" className="self-start text-2xs text-fg-subtle hover:text-fg" onClick={() => patchDoc(path, { dismissed: [] })}>
          Show {ui.dismissed.length} dismissed
        </button>
      ) : null}
    </Section>
  )
}

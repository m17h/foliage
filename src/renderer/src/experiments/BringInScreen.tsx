/**
 * "Bring into my game": what an experiment changed, in plain words and grouped (objects, art, code
 * and settings), every part checked; unchecking leaves it out. A part the user changed in their
 * game too is marked and they choose. One undo puts all of it back. docs/design/2026-12-10-experiments.md.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Box, ChevronRight, Code2, FlaskConical, GitMerge, Image as ImageIcon, TriangleAlert, Undo2 } from 'lucide-react'
import type { MergePart, PartChoice, PartGroup } from '@shared/experiments/merge'
import { GROUPS, isImage, relatedChoices } from '@shared/experiments/merge'
import type { ExperimentInfo } from '@shared/experiments/types'
import { Badge, Button, Checkbox, Collapse, EmptyState, ICON_STROKE, Icon, SegmentedControl, Spinner, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { diffLines, withContext } from '@/panels/agent/lib/diff'
import { shellStore } from '@/shell/shell-store'
import { flushEditorSaves, describeUnsaved } from '@/store/flush-editor'
import { useAgentStore } from '@/store/agent'
import { useExperiments } from '@/store/experiments'
import { finishBringIn, needsFinishing } from './actions'

type Choice = PartChoice | 'out'
const GROUP_ICONS: Record<PartGroup, typeof Box> = { objects: Box, art: ImageIcon, code: Code2 }

function close(): void {
  useExperiments.setState({ bringing: null })
  shellStore.getState().setScreen('world')
}

/** The screen (registered in shell/screens.tsx); the experiment is the store's `bringing`. */
export function BringInScreen() {
  const experiment = useExperiments((s) => s.list.find((e) => e.id === s.bringing) ?? null)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => rootRef.current?.focus(), [])
  return (
    <div ref={rootRef} tabIndex={-1} role="region" aria-label="Bring into my game" data-testid="bring-in" className="flex h-full min-h-0 flex-col border-r border-line bg-panel outline-none">
      {experiment ? <Chooser key={experiment.id} experiment={experiment} /> : <EmptyState icon={FlaskConical} title="No experiment chosen" description="Choose one at the top of the window." />}
    </div>
  )
}

type Phase = { step: 'loading' } | { step: 'error'; error: string } | { step: 'choose' } | { step: 'bringing' } | { step: 'done'; count: number; written: number }

function Chooser({ experiment }: { experiment: ExperimentInfo }) {
  const [parts, setParts] = useState<MergePart[]>([])
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [phase, setPhase] = useState<Phase>({ step: 'loading' })
  const [finish, setFinish] = useState<boolean | null>(experiment.fromHistory || experiment.reversedReply ? false : null)
  const [skipped, setSkipped] = useState<string[]>([])
  const [revision, setRevision] = useState('')
  const provider = useAgentStore(s => s.defaultProvider === 'codex' ? 'Codex' : 'Claude')

  useEffect(() => {
    let live = true
    void (async () => {
      // The game as the user sees it is what the parts go into.
      const saved = await flushEditorSaves()
      if (!live) return
      if (!saved.ok) return setPhase({ step: 'error', error: describeUnsaved(saved) })
      const result = await bridge.invoke('experiments:changes', experiment.id).catch((err: unknown) => ({ ok: false as const, error: String(err) }))
      if (!live) return
      if (!result.ok) return setPhase({ step: 'error', error: result.error })
      setParts(result.value.parts)
      setRevision(result.value.revision)
      setSkipped(result.value.skipped)
      // Undoing individual parts of a reply is opt-in. Keep concurrent edits by default.
      setChoices(Object.fromEntries(result.value.parts.map((p) => [p.id, p.both ? 'mine' : experiment.reversedReply ? 'out' : 'experiment'])))
      setPhase({ step: 'choose' })
    })()
    return () => { live = false }
  }, [experiment.id, experiment.reversedReply])

  const brought = parts.filter((p) => choices[p.id] === 'experiment').length
  const used = parts.filter(p => choices[p.id] === 'experiment' && p.loadedInPlay)
  const unchecked = [...new Set(parts.filter(p => choices[p.id] === 'experiment' && p.checkReferences).map(p => p.file))]
  const both = parts.filter((p) => p.both).length
  const finishing = finish ?? needsFinishing(parts, choices)
  const { include, conflicts } = useMemo(() => relatedChoices(parts, choices), [parts, choices])
  const set = (ids: string[], choice: Choice) => setChoices((c) => ({ ...c, ...Object.fromEntries(ids.map((id) => [id, choice])) }))

  const bring = async () => {
    const saves = await flushEditorSaves()
    if (!saves.ok) {
      toast.error('Your game could not be saved', { description: describeUnsaved(saves) })
      return
    }
    setPhase({ step: 'bringing' })
    const picked = Object.fromEntries(Object.entries(choices).filter(([, c]) => c !== 'out')) as Record<string, PartChoice>
    const result = await bridge.invoke('experiments:bringIn', experiment.id, picked, revision).catch((err: unknown) => ({ ok: false as const, error: String(err) }))
    if (!result.ok) {
      setPhase({ step: 'choose' })
      toast.error('Could not finish bringing in changes', { description: result.error })
      return
    }
    setPhase({ step: 'done', count: brought, written: result.value.written.length })
    if (finishing && brought) void finishBringIn(experiment, parts, choices)
  }

  if (phase.step === 'loading') return <><Header experiment={experiment} /><div className="flex flex-1 items-center justify-center"><Spinner label="Comparing the experiment with your game" /></div></>
  if (phase.step === 'error') return <><Header experiment={experiment} /><EmptyState icon={TriangleAlert} title="Could not compare" description={phase.error} action={<Button onClick={close}>Back</Button>} /></>
  if (phase.step === 'done') return <><Header experiment={experiment} /><Done experiment={experiment} provider={provider} count={phase.count} finishing={finishing && phase.count > 0} /></>
  if (!parts.length && !skipped.length) return <><Header experiment={experiment} /><EmptyState icon={FlaskConical} title="Nothing to bring in" description={`“${experiment.name}” is the same as your game was when it started.`} action={<Button onClick={close}>Back</Button>} /></>

  return (
    <>
      <Header experiment={experiment} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-220 flex-col gap-5 px-6 py-5">
          {skipped.length > 0 && (
            <details className="rounded-md bg-warning/10 p-2 text-sm text-warning">
              <summary>{skipped.length} {skipped.length === 1 ? 'file was' : 'files were'} too large or unreadable. These will stay as they are.</summary>
              {skipped.map(path => <div key={path} className="break-all">{path}</div>)}
            </details>
          )}
          {experiment.fromHistory && <p className="text-sm text-fg-muted">You’re restoring a saved version. Review removals and include any assets and scripts the restored objects need.</p>}
          <p className="text-sm text-fg-muted">
            {experiment.reversedReply
              ? 'Select changes to bring back from the copy made without this reply. A removal deletes the item from your game. Check its uses in code and other objects before continuing.'
              : <>Everything “{experiment.name}” changed is checked. Uncheck what you don’t want.</>}
            {both ? <> <span className="font-medium text-warning">{both} thing{both === 1 ? '' : 's'} you also changed in your game</span> {both === 1 ? 'is' : 'are'} marked: choose which to keep.</> : null}
          </p>
          {used.length > 0 && (
            <section data-testid="play-removals" className="rounded-md bg-warning/10 p-2 text-sm text-warning">
              <h3 className="font-medium">The last Play session loaded {used.length === 1 ? 'this path' : 'these paths'} marked for removal.</h3>
              <p>Check the code that chooses these files. Play through the same moment again after removal.</p>
              <ul className="max-h-28 overflow-y-auto">{used.map(p => <li key={p.id} className="break-all">{p.file}</li>)}</ul>
              <Button size="sm" onClick={() => set(used.map(p => p.id), 'out')}>Keep {used.length === 1 ? 'this file' : 'these files'}</Button>
            </section>
          )}
          {unchecked.length > 0 && (
            <details className="rounded-md bg-warning/10 p-2 text-sm text-warning">
              <summary>Some links could not be checked. Try these changes in Play, especially files chosen while the game runs.</summary>
              {unchecked.map(file => <div key={file} className="break-all">{file}</div>)}
            </details>
          )}
          {include.length + conflicts.length > 0 && (
            <section className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
              <h3 className="font-medium">Related changes left out</h3>
              <p className="text-fg-muted">Your selection refers to these items. Check that your game has the versions it needs.</p>
              <ul className="max-h-28 overflow-y-auto">
                {[...include, ...conflicts].map(p => <li key={p.id} className="break-all">
                  {p.kind === 'object' ? p.title + ' in ' : ''}{p.file}{p.both && <span className="text-warning"> · Choose a version below</span>}
                </li>)}
              </ul>
              {include.length > 0 && <div><Button size="sm" data-testid="include-related" onClick={() => set(include.map(p => p.id), 'experiment')}>
                Include {include.length} related {include.length === 1 ? 'change' : 'changes'}
              </Button></div>}
            </section>
          )}
          {GROUPS.map((group) => {
            const shown = parts.filter((p) => p.group === group.id)
            return shown.length ? <Group key={group.id} id={group.id} title={group.title} parts={shown} choices={choices} set={set} experiment={experiment} /> : null
          })}
        </div>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t border-line px-6 py-3">
        <Checkbox checked={finishing} onCheckedChange={(on) => setFinish(on === true)} label={`Then ask ${provider} to check the changes`} />
        <span className="ml-auto flex items-center gap-2">
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" icon={GitMerge} disabled={!brought} loading={phase.step === 'bringing'} onClick={() => void bring()}>
            {brought ? `Bring in ${brought} change${brought === 1 ? '' : 's'}` : 'Nothing chosen'}
          </Button>
        </span>
      </footer>
    </>
  )
}

function Header({ experiment }: { experiment: ExperimentInfo }) {
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
      <GitMerge size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
      <h2 className="min-w-0 truncate text-md font-semibold text-fg">Bring “{experiment.name}” into my game</h2>
    </header>
  )
}

function Group({ id, title, parts, choices, set, experiment }: { id: PartGroup; title: string; parts: MergePart[]; choices: Record<string, Choice>; set: (ids: string[], c: Choice) => void; experiment: ExperimentInfo }) {
  const plain = parts.filter((p) => !p.both)
  const all = plain.every((p) => choices[p.id] === 'experiment')
  const none = plain.every((p) => choices[p.id] !== 'experiment')
  // Parts of one place (a scene, a file) together, under its name.
  const places = useMemo(() => {
    const out = new Map<string, MergePart[]>()
    for (const p of parts) out.set(p.where, [...(out.get(p.where) ?? []), p])
    return [...out]
  }, [parts])
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 border-b border-line pb-1.5">
        <Checkbox checked={all ? true : none ? false : 'indeterminate'} disabled={!plain.length} aria-label={`All of ${title}`} onCheckedChange={(on) => set(plain.map((p) => p.id), on === true ? 'experiment' : 'out')} />
        <Icon icon={GROUP_ICONS[id]} size={14} className="text-fg-subtle" />
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        <Badge size="sm">{parts.length}</Badge>
      </div>
      {places.map(([where, list]) => (
        <div key={where} className="flex flex-col">
          {(id !== 'art' && places.length > 1) || id === 'objects' ? <div className="px-1 pt-1.5 pb-0.5 text-2xs font-medium text-fg-subtle">{id === 'objects' && list[0]!.file.endsWith('.scene.json') ? `In the scene “${where}”` : `In ${where}`}</div> : null}
          {list.map((part) => <PartRow key={part.id} part={part} choice={choices[part.id] ?? 'out'} onChoice={(c) => set([part.id], c)} experiment={experiment} />)}
        </div>
      ))}
    </section>
  )
}

const CHANGE_WORDS: Record<MergePart['change'], string> = { added: 'new', removed: 'removed', changed: 'changed' }

function PartRow({ part, choice, onChoice, experiment }: { part: MergePart; choice: Choice; onChoice: (c: Choice) => void; experiment: ExperimentInfo }) {
  const [open, setOpen] = useState(false)
  const showable = part.kind === 'file' && part.change !== 'removed' && (isImage(part.file) || part.group === 'code')
  const words = part.change === 'changed' ? part.words : CHANGE_WORDS[part.change]
  return (
    <div data-part={part.id} className={cn('rounded-md px-1 py-1', part.both && 'bg-warning/8')}>
      <div className="flex min-h-7 items-center gap-2">
        {part.both ? <span className="flex size-4 items-center justify-center"><Icon icon={TriangleAlert} size={13} className="text-warning" /></span>
          : <Checkbox checked={choice === 'experiment'} aria-label={`Bring in ${part.title}`} onCheckedChange={(on) => onChoice(on === true ? 'experiment' : 'out')} />}
        <span className={cn('min-w-0 truncate text-sm', choice === 'out' ? 'text-fg-subtle line-through decoration-fg-faint' : 'text-fg')}>{part.title}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{words}</span>
        {showable && !(isImage(part.file)) ? (
          <Button size="sm" variant="ghost" trailingIcon={ChevronRight} onClick={() => setOpen(!open)} className={open ? '[&_svg]:rotate-90' : undefined}>{open ? 'Hide changes' : 'Show changes'}</Button>
        ) : null}
        {part.both ? (
          <SegmentedControl size="sm" value={choice === 'experiment' ? 'experiment' : 'mine'} onValueChange={(v) => onChoice(v as Choice)}
            options={[{ value: 'mine', label: 'Keep mine', tooltip: 'You changed this in your game too: keep your version' }, { value: 'experiment', label: 'Use the experiment’s', tooltip: 'Replace yours with the experiment’s version' }]} />
        ) : null}
      </div>
      {part.both ? <div className="pl-6 text-2xs text-warning">You changed this in your game too since the experiment began.</div> : null}
      {isImage(part.file) && part.change !== 'removed' ? <Pictures experiment={experiment} part={part} /> : null}
      {showable && !isImage(part.file) ? <Collapse open={open}>{open ? <CodeChanges experiment={experiment} part={part} /> : null}</Collapse> : null}
    </div>
  )
}

function useSide(experiment: ExperimentInfo, side: 'base' | 'experiment', path: string): string | null | undefined {
  const [value, setValue] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void bridge.invoke('experiments:file', experiment.id, side, path).then((v) => { if (live) setValue(v) }, () => { if (live) setValue(null) })
    return () => { live = false }
  }, [experiment.id, side, path])
  return value
}

/** Before and after, side by side, pixel art kept sharp. */
function Pictures({ experiment, part }: { experiment: ExperimentInfo; part: MergePart }) {
  const before = useSide(experiment, 'base', part.file)
  const after = useSide(experiment, 'experiment', part.file)
  const frame = (src: string | null | undefined, label: string) => (
    <figure className="flex flex-col items-center gap-1">
      <div className="flex size-24 items-center justify-center overflow-hidden rounded-md border border-line bg-[repeating-conic-gradient(var(--color-raised)_0_25%,var(--color-panel)_0_50%)] bg-[length:12px_12px]">
        {src === undefined ? <Spinner size={12} /> : src ? <img src={src} alt={`${part.title} ${label}`} className="max-h-full max-w-full object-contain [image-rendering:pixelated]" /> : <span className="text-2xs text-fg-faint">none</span>}
      </div>
      <figcaption className="text-2xs text-fg-subtle">{label}</figcaption>
    </figure>
  )
  return (
    <div className="flex items-center gap-3 py-1.5 pl-6">
      {frame(part.change === 'added' ? null : before, 'Before')}
      <ArrowRight size={14} className="text-fg-faint" aria-hidden />
      {frame(after, 'In the experiment')}
    </div>
  )
}

function CodeChanges({ experiment, part }: { experiment: ExperimentInfo; part: MergePart }) {
  const before = useSide(experiment, 'base', part.file)
  const after = useSide(experiment, 'experiment', part.file)
  if (before === undefined || after === undefined) return <div className="py-2 pl-6"><Spinner size={12} /></div>
  const diff = diffLines(before ?? '', after ?? '')
  const rows = withContext(diff.lines, 2).slice(0, 400)
  return (
    <div className="my-1 ml-6 max-h-72 overflow-auto rounded-md border border-line bg-app font-mono text-2xs leading-4">
      {rows.map((row, i) => row.type === 'gap'
        ? <div key={i} className="px-2 text-fg-faint">⋯ {row.count} unchanged line{row.count === 1 ? '' : 's'}</div>
        : <div key={i} className={cn('px-2 whitespace-pre', row.type === 'add' && 'bg-success/12 text-fg', row.type === 'del' && 'bg-danger/12 text-fg-muted', row.type === 'same' && 'text-fg-subtle')}>{row.type === 'add' ? '+ ' : row.type === 'del' ? '- ' : '  '}{row.text}</div>)}
    </div>
  )
}

function Done({ experiment, count, finishing, provider }: { experiment: ExperimentInfo; count: number; finishing: boolean; provider: string }) {
  const [undoing, setUndoing] = useState(false)
  const undo = async () => {
    setUndoing(true)
    const saves = await flushEditorSaves()
    if (!saves.ok) {
      setUndoing(false)
      toast.error('Your game could not be saved', { description: describeUnsaved(saves) })
      return
    }
    const result = await bridge.invoke('experiments:undoBringIn', experiment.id).catch((err: unknown) => ({ ok: false as const, error: String(err) }))
    setUndoing(false)
    if (!result.ok) return toast.error('Could not undo it', { description: result.error })
    toast.success('Your game is as it was before', { description: `Nothing from “${experiment.name}” is in it now.` })
    close()
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-success/15 text-success"><GitMerge size={20} strokeWidth={ICON_STROKE} aria-hidden /></span>
      <div className="flex flex-col gap-1">
        <h3 className="text-md font-semibold text-fg">{count === 1 ? '1 change' : `${count} changes`} from “{experiment.name}” {count === 1 ? 'is' : 'are'} in your game</h3>
        <p className="max-w-110 text-sm text-fg-muted">{finishing ? `Check the AI panel for ${provider}’s review.` : 'Play your game to try them.'} One undo puts everything back as it was.</p>
      </div>
      <div className="flex items-center gap-2">
        <Button icon={Undo2} loading={undoing} onClick={() => void undo()}>Undo</Button>
        <Button variant="ghost" onClick={() => { close(); useExperiments.setState({ discarding: experiment.id }) }}>Throw the experiment away…</Button>
        <Button variant="primary" onClick={close}>Keep it for later</Button>
      </div>
    </div>
  )
}

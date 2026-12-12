/** Review changes and selectively revert independent properties of the open scene. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Code2, FileDiff, Image as ImageIcon, LocateFixed, RefreshCw, TriangleAlert } from 'lucide-react'
import type { ReplyField, ReplyFile, ReplyPart, ReplyReview } from '@shared/reply-review'
import { Badge, Button, Checkbox, Dialog, DialogContent, EmptyState, Icon, SearchInput, Section, Spinner } from '@/components/ui'
import { cn } from '@/lib/cn'
import { replyRestoreRequest, useAgentStore } from '@/store/agent'
import { experimentOfThread, makeExperiment, threadInView, useExperiments } from '@/store/experiments'
import { openBringIn } from '@/experiments/actions'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { previewChoices } from '@shared/reply-choices'
import { applyReplyChoices } from './lib/apply-reply-choices'
import { locateReplyObject } from './lib/locate-reply-object'

const fileIcons = { objects: Box, art: ImageIcon, code: Code2 }
const changeNames = { added: 'Added', removed: 'Removed', changed: 'Changed' }
const changeColors = { added: 'success', removed: 'danger', changed: 'accent' } as const
const conflicts = {
  both: 'You also edited this file during the reply. The comparison includes both sets of edits.',
  conversation: 'Another conversation also edited this file during the reply.',
  unknown: 'This file changed during the reply. The source of the change is unknown.',
  unsure: 'The editor saved this file during the reply. It may include your own edits.',
}

function omitted(n: number, what: string) {
  return n > 0 ? <p className="text-xs text-fg-muted">{n} more {what}{n === 1 ? '' : 's'} outside the preview limit.</p> : null
}

interface Picks {
  fields: ReadonlySet<ReplyField>
  toggle: (field: ReplyField) => void
}

function FieldTable({ part, picks }: { part: ReplyPart; picks?: Picks | undefined }) {
  const selectable = picks && part.fields.some(f => f.choice)
  const current = part.fields.some((field) => field.current !== undefined)
  return (
    <table className="selectable w-full table-fixed text-left text-xs">
      <thead className="bg-panel text-fg-muted">
        <tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:font-medium">
          {selectable && <th className="w-16">Reject</th>}
          <th>Property</th>
          <th>Before</th>
          <th>After</th>
          {current && <th className="text-warning">Current</th>}
        </tr>
      </thead>
      <tbody>
        {part.fields.map((field, index) => (
          <tr key={index} data-review-field={field.label}
            className="border-t border-line align-top whitespace-pre-wrap [overflow-wrap:anywhere] [&>td]:px-3 [&>td]:py-2 [&>td]:font-mono">
            {selectable && <td className="text-center">
              {field.choice && <Checkbox aria-label={'Reject ' + part.title + ' · ' + field.label} data-review-reject={field.label}
                checked={picks.fields.has(field)} onCheckedChange={() => picks.toggle(field)} />}
            </td>}
            <th scope="row" className="px-3 py-2 font-normal text-fg-muted">{field.label}</th>
            <td data-review-before="" className="text-fg-muted">{field.before}</td>
            <td data-review-after="">{field.after}</td>
            {current && <td data-review-current="" className={field.current === undefined ? 'text-fg-muted' : 'text-warning'}>{field.current ?? field.after}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Artwork({ file }: { file: ReplyFile }) {
  const images = file.images
  if (!images) return null
  const versions = [['Before', images.before], ['After', images.after], ['Current', images.current]] as const
  return (
    <div className="flex gap-3">
      {versions.map(([label, url]) => url && (
        <figure key={label} className="min-w-0 flex-1">
          <figcaption className="mb-1.5 text-xs font-medium text-fg-muted">{label}</figcaption>
          <div className="sprite-checker flex h-44 items-center justify-center rounded-md border border-line p-2">
            <img src={url} alt={`${label} · ${file.path}`} className="h-full w-full object-contain [image-rendering:pixelated]" />
          </div>
        </figure>
      ))}
    </div>
  )
}

interface ReviewProps {
  review: ReplyReview
  picks?: Picks | undefined
  scene: string | null
  objects: ReadonlySet<string>
  locate: (path: string, id: string, former?: ReplyPart['former']) => void
}

export function ReviewFiles({ review, scene, objects, locate, picks }: ReviewProps) {
  const [selected, setSelected] = useState(scene)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const files = needle ? review.files.filter((file) => file.path.toLowerCase().includes(needle)) : review.files
  const file = files.find((entry) => entry.path === selected) ?? files[0]
  if (!review.files.length) return <EmptyState icon={FileDiff} title="No changes to review" description="No differences were found between the saved versions." />
  return (
    <div className="grid h-[min(58vh,34rem)] grid-cols-[minmax(10rem,26%)_minmax(0,1fr)] overflow-hidden rounded-lg border border-line-strong bg-panel">
      <nav aria-label="Files in this reply" className="flex min-h-0 flex-col border-r border-line">
        <div className="flex items-center justify-between px-3 py-2.5 text-xs font-medium text-fg-muted">
          Files <Badge>{review.files.length + review.omitted}</Badge>
        </div>
        {review.files.length > 6 && <div className="px-2 pb-2">
          <SearchInput value={query} onValueChange={setQuery} aria-label="Filter files" placeholder="Filter files" />
        </div>}
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 pb-2">
          {files.map((entry) => {
            const name = entry.path.slice(entry.path.lastIndexOf('/') + 1)
            const folder = entry.path.slice(0, -name.length)
            const selectedFile = entry.path === file?.path
            return (
              <button key={entry.path} type="button" data-review-file={entry.path} aria-current={selectedFile ? 'true' : undefined}
                title={entry.path} onClick={() => setSelected(entry.path)}
                className={cn('flex items-start gap-2 rounded-md px-2 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2',
                  selectedFile ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover')}>
                <Icon icon={fileIcons[entry.group]} className={cn('mt-0.5 shrink-0', selectedFile && 'text-accent-hover')} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">{name}</span>
                  <span className="flex items-baseline gap-1.5 text-2xs">
                    <span className={cn('shrink-0', entry.change === 'added' && 'text-success', entry.change === 'removed' && 'text-danger')}>{changeNames[entry.change]}</span>
                    <span className="truncate text-fg-subtle">{folder}</span>
                  </span>
                </span>
                {(entry.later !== false || entry.conflict) && <Icon icon={TriangleAlert} size={13} className="mt-0.5 shrink-0 text-warning" />}
              </button>
            )
          })}
          {!!review.omitted && <div className="px-2 pt-1">{omitted(review.omitted, 'file')}</div>}
        </div>
      </nav>
      {file ? (
        <section key={file.path} aria-label={file.path} className="ui-swap min-h-0 overflow-y-auto bg-app">
          <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-panel px-4 py-2.5">
            <h3 className="selectable min-w-0 flex-1 truncate font-mono text-xs" title={file.path}>{file.path}</h3>
            <Badge variant={changeColors[file.change]}>{changeNames[file.change]}</Badge>
          </div>
          <div className="flex flex-col gap-3 p-4">
            {picks && file.path === scene && file.parts.some(p => p.fields.some(f => f.choice)) && (
              <p className="text-xs text-fg-muted">Check the changes you want to reject. You can keep everything else.
                Only independent properties that haven’t changed again can be selected.</p>
            )}
            {(file.conflict || file.later !== false) && (
              <div role="note" className="flex items-start gap-2 rounded-md bg-warning-soft px-3 py-2 text-xs">
                <Icon icon={TriangleAlert} className="mt-px shrink-0 text-warning" />
                <div className="flex flex-col gap-1">
                  {file.conflict && <p data-review-conflict={file.conflict}>{conflicts[file.conflict]}</p>}
                  {file.later === true && <p data-review-later="">This file changed again after the reply. Undoing the whole file can replace later edits.</p>}
                  {file.later === null && <p>Could not check the current file for later edits.</p>}
                </div>
              </div>
            )}
            {file.loadedInPlay && (
              <p data-review-play="" className="text-xs text-fg-muted">The last Play session loaded this path. Code can choose files while the game runs. Test the same moment again after changing it.</p>
            )}
            {!!file.links?.length && (
              <div className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto text-xs text-fg-muted">
                <span className="mr-1">Related changes</span>
                {file.links.map(({ path, incoming, when }) => (
                  <Button key={path + incoming} data-review-link={path} size="sm" className="min-w-0 max-w-full" title={path}
                    onClick={() => { setQuery(''); setSelected(path) }}>
                    <span className="truncate">{incoming ? 'Used by' : 'Uses'} {path}</span>
                    {when !== 'both' && <span className="text-fg-muted">· {when} only</span>}
                  </Button>
                ))}
              </div>
            )}
            {file.views && <Section title="World views" defaultOpen={false} className="rounded-md border border-line">
              <div className="flex gap-3">{(['before', 'after'] as const).map(when => <figure key={when} className="min-w-0 flex-1">
                <figcaption className="mb-1.5 text-xs font-medium text-fg-muted">{when === 'before' ? 'Before' : 'After'}</figcaption>
                <img src={file.views![when]} alt={when + ' the reply'} className="h-44 w-full rounded-md bg-panel object-contain" />
              </figure>)}</div>
            </Section>}
            <Artwork file={file} />
            {file.note && <p className="text-sm text-fg-muted">{file.note}</p>}
            {file.parts.toSorted((a, b) => Number(b.later) - Number(a.later)).map((part, i) => {
              const id = part.kind === 'object' && file.path === scene ? part.key : null
              const exists = !!id && objects.has(id)
              const former = !exists && part.change === 'removed' ? part.former : undefined
              return (
                <article key={part.kind + ':' + (part.key ?? i)} data-review-part={part.key ?? ''} className="overflow-hidden rounded-md border border-line bg-raised">
                  <header className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <Badge variant={changeColors[part.change]}>{changeNames[part.change]}</Badge>
                    <div className="min-w-24 flex-1">
                      <h4 className="selectable font-medium [overflow-wrap:anywhere]">{part.title}</h4>
                      {part.words && part.words !== part.change && <p className="text-xs text-fg-muted [overflow-wrap:anywhere]">{part.words}</p>}
                    </div>
                    {part.later && <Badge data-review-later="" variant="warning">Changed again</Badge>}
                    {id && (exists || former) && (
                      <Button size="sm" variant="ghost" icon={LocateFixed} onClick={() => locate(file.path, id, former)}>
                        {exists ? 'Show in World' : 'Show former location'}
                      </Button>
                    )}
                  </header>
                  {part.kind === 'object' && part.change !== 'changed' && !part.later && part.fields.length > 2 ? (
                    <Section defaultOpen={false} title={`${part.fields.length} properties`} className="border-t" contentClassName="px-0">
                      <FieldTable part={part} />
                    </Section>
                  ) : !!part.fields.length && <FieldTable part={part} picks={file.path === scene ? picks : undefined} />}
                  {!!part.omitted && <div className="px-3 py-2">{omitted(part.omitted, 'field')}</div>}
                </article>
              )
            })}
            {omitted(file.omitted, 'change')}
          </div>
        </section>
      ) : <EmptyState title="No matching files" action={<Button onClick={() => setQuery('')}>Clear filter</Button>} />}
    </div>
  )
}

export default function ReplyReviewDialog({ threadId, itemId, author, busy, close }: {
  threadId: string; itemId: string; author: string; busy: boolean; close: () => void
}) {
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const [chosen, setChosen] = useState<ReadonlySet<ReplyField>>(new Set())
  const [confirm, setConfirm] = useState(false)
  const [working, setWorking] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [review, setReview] = useState<ReplyReview | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const scene = useSceneStore((s) => s.path)
  const doc = useSceneStore((s) => s.doc)
  const stopped = usePlayStore((s) => s.status === 'stopped')
  const objects = useMemo(() => new Set(doc?.entities.map((e) => e.id)), [doc])
  const canLocate = useExperiments((s) => !s.switching && !s.viewing && !experimentOfThread(threadId, s)) && stopped && threadInView(threadId)

  useEffect(() => {
    let live = true
    void useAgentStore.getState().reviewReply(threadId, itemId).then((result) => {
      if (!live) return
      if (result.ok) setReview(result.value)
      else setError(result.error)
      setLoading(false)
    })
    return () => { live = false }
  }, [threadId, itemId, refresh])

  const openFile = review?.files.find(f => f.path === scene)
  const enabled = !!openFile && canLocate && !loading && !busy && !working
  const picks: Picks = { fields: chosen, toggle: (field) => setChosen(prev => {
    const next = new Set(prev)
    if (next.has(field)) next.delete(field)
    else next.add(field)
    return next
  }) }
  const fail = (message: string) => {
    setError(message)
    setChosen(new Set())
    setConfirm(false)
  }
  const preview = () => {
    if (!enabled || !doc || !previewChoices(doc, openFile, chosen)) return fail('The scene changed. Refresh the review and choose again.')
    setConfirm(true)
  }
  const apply = async () => {
    if (!enabled) return
    setWorking(true)
    try {
      const problem = await applyReplyChoices(threadId, itemId, openFile, chosen, () => live.current)
      if (problem) fail(problem)
      else close()
    } catch (err) { fail(err instanceof Error ? err.message : String(err)) }
    finally { setWorking(false) }
  }
  const canCompare = canLocate && review && !review.omitted && !error && !chosen.size &&
    review.files.length > 0 && review.files.every(f => !f.conflict && f.later === false)
  const compareObjects = async () => {
    const item = useAgentStore.getState().threads.find(t => t.id === threadId)?.items.find(i => i.id === itemId)
    if (!canCompare || item?.kind !== 'reply-end' || item.redo || !item.after) return
    setWorking(true)
    try {
      const copy = await makeExperiment('Before ' + author + ' reply', [], replyRestoreRequest(item))
      if (!copy || !live.current) return
      close()
      await openBringIn(copy.id)
    } catch (err) { fail(err instanceof Error ? err.message : String(err)) }
    finally { setWorking(false) }
  }
  const locate: ReviewProps['locate'] = (path, id, former) => {
    close()
    requestAnimationFrame(() => {
      if (!experimentOfThread(threadId) && threadInView(threadId)) locateReplyObject(path, id, former)
    })
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !working) close() }}>
      <DialogContent data-testid="reply-review" size="xl" title={confirm ? 'Reject selected changes?' : 'Review changes'}
        description={confirm ? 'Only these properties will change. You can undo them together in the editor.'
          : `Compare the files before and after ${author}’s reply. Later edits are marked separately.`}
        footer={confirm ? <>
          <Button disabled={working} onClick={() => setConfirm(false)}>Back</Button>
          <Button variant="primary" data-testid="review-apply" disabled={!enabled} loading={working} onClick={() => void apply()}>Reject selected changes</Button>
        </> : <>
          <span className="mr-auto text-xs text-fg-muted">{busy ? 'Wait for active replies to finish before refreshing.'
            : chosen.size ? chosen.size + ' selected · Refresh clears your choices.' : 'Refresh to check for newer edits.'}</span>
          {canCompare && <Button data-testid="review-in-copy" disabled={busy || loading || working} loading={working}
            onClick={() => void compareObjects()}>Choose objects and files in a copy</Button>}
          <Button icon={RefreshCw} data-testid="reply-review-refresh" disabled={busy || loading || working} loading={loading}
            onClick={() => { setChosen(new Set()); setError(''); setLoading(true); setRefresh((n) => n + 1) }}>Refresh</Button>
          {chosen.size > 0 ? <Button variant="primary" data-testid="review-preview" disabled={!enabled} onClick={preview}>Preview changes</Button>
            : <Button variant="primary" disabled={working} onClick={close}>Done</Button>}
        </>}>
        {error ? <EmptyState icon={TriangleAlert} title="Could not compare this reply" description={error} />
          : confirm ? <div className="max-h-80 overflow-y-auto">
            {openFile?.parts.map(part => {
              const fields = part.fields.filter(f => chosen.has(f))
              return fields.length ? <div key={part.key} className="mb-3">
                <h4 className="mb-1 font-medium">{doc?.entities.find(e => e.id === part.key)?.name ?? part.title}</h4>
                {fields.map((field, i) => <div key={i} className="grid grid-cols-[1fr_1fr_auto_1fr] items-start gap-3 border-t border-line p-2 text-sm [overflow-wrap:anywhere]">
                  <span>{field.label}</span><span className="font-mono text-fg-muted">{field.after}</span>
                  <span>→</span><span className="font-mono text-fg">{field.before}</span>
                </div>)}
              </div> : null
            })}
            {!enabled && <p className="text-sm text-warning">Return to the stopped scene and refresh the review.</p>}
          </div>
          : review ? <ReviewFiles review={review} scene={canLocate && !loading && !busy ? scene : null} objects={objects} locate={locate} picks={enabled ? picks : undefined} />
            : <div className="flex h-48 items-center justify-center" role="status"><Spinner label="Comparing saved versions" /></div>}
      </DialogContent>
    </Dialog>
  )
}

import { useEffect, useState } from 'react'
import { Camera, FlaskConical, History, Save } from 'lucide-react'
import type { CheckpointReason, ProjectHistory } from '@shared/project-history'
import { Button, Dialog, DialogContent, EmptyState, Icon, Spinner } from '@/components/ui'
import { cn } from '@/lib/cn'
import { bridge } from '@/lib/bridge'
import { shellStore } from '@/shell/shell-store'
import { useAgentStore } from '@/store/agent'
import { usePlayStore } from '@/store/play'
import { makeExperiment, useExperiments, viewExperiment } from '@/store/experiments'
import { flushEditorSaves, describeUnsaved } from '@/store/flush-editor'
import { saveHistoryPicture } from './picture'

const labels: Record<CheckpointReason, string> = {
  'before-reply': 'Before reply', 'after-reply': 'After reply', 'before-undo': 'Before undo',
  experiment: 'Experiment started', manual: 'Saved by you',
}
const stamp = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
const storage = (bytes: number) => bytes >= 1_073_741_824 ? (bytes / 1_073_741_824).toFixed(1) + ' GB' : bytes < 1_048_576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1_048_576).toFixed(1) + ' MB'
const close = () => shellStore.setState({ historyOpen: false })

export default function HistoryDialog({ home }: { home: string }) {
  const [history, setHistory] = useState<ProjectHistory>()
  const [selected, setSelected] = useState('')
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const busy = useAgentStore(s => s.threads.some(t => t.running || t.finishing))
  const stopped = usePlayStore(s => s.status === 'stopped')
  const away = useExperiments(s => !!(s.viewing || s.switching || s.making))
  const disabled = busy || !stopped || away || working
  const point = history?.points.find(p => p.id === selected) ?? history?.points[0]

  useEffect(() => {
    let live = true
    void bridge.invoke('agent:history', home, false).then(result => {
      if (!live) return
      if (result.ok) setHistory(result.value)
      else setError(result.error)
    }).catch(err => { if (live) setError(String(err)) })
    return () => { live = false }
  }, [home])

  const save = async () => {
    setWorking(true)
    setError('')
    setMessage('')
    try {
      const saves = await flushEditorSaves()
      if (!saves.ok) return setError(describeUnsaved(saves))
      let result = await bridge.invoke('agent:history', home, true)
      if (!result.ok) return setError(result.error)
      const newest = result.value.points[0]
      if (newest && !newest.picture && await saveHistoryPicture(newest.id)) result = await bridge.invoke('agent:history', home, false)
      if (!result.ok) return setError(result.error)
      setHistory(result.value)
      setSelected(newest?.id ?? '')
      setMessage(newest?.id === history?.points[0]?.id ? 'Already saved. The files haven’t changed.' : 'Version saved on this computer.')
    } catch (err) { setError(String(err)) }
    finally { setWorking(false) }
  }

  const open = async () => {
    if (!point || disabled || point.unavailable) return
    setWorking(true)
    setError('')
    setMessage('')
    try {
      const copy = await makeExperiment('From ' + stamp(point.createdAt), [], point.id)
      if (copy) {
        close()
        await viewExperiment(copy.id)
      }
    } catch (err) { setError(String(err)) }
    finally { setWorking(false) }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !working) close() }}>
      <DialogContent size="xl" title="Project history" data-testid="project-history"
        description="Open a saved version in a separate experiment. Your game stays as it is."
        footer={<>
          <Button className="mr-auto" icon={Save} data-testid="save-version" disabled={disabled || !history} onClick={() => void save()}>Save version</Button>
          <Button disabled={working} onClick={close}>Done</Button>
          <Button variant="primary" icon={FlaskConical} loading={working} data-testid="branch-version"
            disabled={disabled || !point || !!point.unavailable} onClick={() => void open()}>Open as experiment</Button>
        </>}>
        {history && point ? (
          <div className="grid h-[min(54vh,28rem)] grid-cols-[minmax(14rem,32%)_1fr] overflow-hidden rounded-lg border border-line bg-panel">
            <nav aria-label="Saved versions" className="min-h-0 overflow-y-auto border-r border-line p-1.5">
              {history.points.map(p => (
                <button key={p.id} type="button" aria-current={point.id === p.id} data-version={p.id}
                  className={cn('mb-1 flex w-full items-center gap-2 rounded-md p-2 text-left', p.id === point.id ? 'bg-accent-soft' : 'hover:bg-hover')}
                  onClick={() => { setSelected(p.id); setMessage(''); setError('') }}>
                  <span className="flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded bg-app text-fg-muted">
                    {p.picture ? <img alt="" src={p.picture.image} className="size-full object-cover" /> : <Icon icon={History} />}
                  </span>
                  <span className="min-w-0"><span className="block text-sm font-medium">{labels[p.reason]}</span>
                    <span className="block text-xs text-fg-muted">{stamp(p.createdAt)}</span></span>
                </button>
              ))}
            </nav>
            <div className="min-h-0 overflow-y-auto bg-app p-4">
              {point.picture ? <figure>
                <img src={point.picture.image} alt="Saved World view" className="h-44 w-full rounded-md bg-panel object-contain" />
                <figcaption className="mt-1 truncate text-xs text-fg-muted">{point.picture.scene}</figcaption>
              </figure> : <div className="flex items-center gap-2 text-xs text-fg-muted"><Icon icon={Camera} />No World view saved</div>}
              <h3 className="mt-4 text-sm font-medium">{point.count} files in this version</h3>
              {point.changed !== null && <p className="mt-1 text-xs text-fg-muted">{point.changed} changed since the previous saved version</p>}
              <ul className="my-2 font-mono text-xs">{point.sample.map(file => <li key={file} className="truncate" title={file}>{file}</li>)}</ul>
              {point.changed !== null && point.changed > point.sample.length && <p className="text-xs text-fg-muted">And {point.changed - point.sample.length} more</p>}
              <p className="mt-3 text-sm text-fg-muted">{point.unavailable ? 'This version has missing or oversized files. A complete copy is unavailable.'
                : 'Open the Experiments menu beside the copy’s name, then choose Bring into my game to review what to recover.'}</p>
            </div>
          </div>
        ) : history ? <EmptyState icon={History} title="No saved versions yet" description="Save your first version here. Foliage also saves versions around AI replies." />
          : !error && <Spinner label="Opening history" />}
        {history && <p className="mt-3 text-xs text-fg-muted">{storage(history.bytes)} stored · Up to {history.maxPoints} recent versions or {storage(history.maxBytes)}. Experiments can keep older versions.</p>}
        {(error || message || busy || !stopped || away) && <p role="status" className="mt-2 text-sm text-fg-muted">{error || (away ? 'Return to your game first.' : busy ? 'Wait for replies to finish.' : !stopped ? 'Stop Play first.' : message)}</p>}
      </DialogContent>
    </Dialog>
  )
}

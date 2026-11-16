/**
 * Making splats by hand, three small dialogs:
 * - "Turn into a splat": objects or the whole scene become one splat (with
 *   collision), placed where they stood, originals turned off.
 * - "Splat from photos": a folder of photos or a video, trained on this
 *   computer by Brush (COLMAP first when the photos have no camera data).
 *   Foliage gets both itself the first time (COLMAP after one OK).
 * - "World from a prompt": World Labs with the user's own key, one confirmed
 *   world at a time; without a key, one quiet "Connect World Labs".
 * Long work keeps going when the dialog closes; a toast says when it is done.
 */
import { useEffect, useMemo, useState } from 'react'
import { Camera, Check, Film, FolderOpen, ImagePlus, Play, Sparkles, Square, X } from 'lucide-react'
import { Badge, Button, Checkbox, Dialog, DialogContent, Field, Input, More, SegmentedControl, Select, Textarea, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { sceneStore, useSceneStore } from '@/store/scene'
import { useConnectionsStore, openSettings } from '@/panels/connections/store'
import { SPLAT_QUALITY, type SplatQuality } from '@shared/splat/from-mesh'
import { TRAIN_QUALITY, minutesText, type SplatJobStatus, type SplatSourceInfo } from '@shared/splat/jobs'
import { makeSplatFromScene } from './from-scene'
import { followSplatJobs, getTool, openSplatDialog, useSplatMake } from './store'
import { registerOpener } from '@/learn/run'
import { openSplatPicker } from '@/splats/SplatPicker'
import { makeSplatLevelByHand } from '@/splats/world/level'
import { getViewportHandle } from '@/viewport/handle'
import { photoViewsOf } from './rpc-handlers'
import { runCommand } from '@/shell/commands'
import './previews'

registerOpener('splat-walk', () => openSplatDialog('walk'))

const QUALITY_OPTIONS = [
  { value: 'quick', label: 'Quick' },
  { value: 'good', label: 'Good' },
  { value: 'best', label: 'Best' },
] as const

const mb = (bytes: number | null | undefined) => (bytes ? `${Math.round(bytes / 1048576)} MB` : '')

function Progress({ step, fraction, preview, onStop, left }: { step: string; fraction: number | null; preview?: string | null; onStop?: () => void; left?: number | null }) {
  return (
    <div className="flex flex-col gap-2" data-testid="splat-progress">
      {preview ? <img src={preview} alt="" className="mx-auto size-40 rounded-md border border-line object-cover" /> : null}
      <div className="h-1.5 overflow-hidden rounded-full bg-panel">
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.round((fraction ?? 0.02) * 100)}%` }} />
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-fg-muted">
        <span className="truncate">{step}{left ? ` · about ${Math.max(1, Math.round(left / 60))} min left` : ''}</span>
        {onStop ? <Button size="sm" variant="ghost" icon={Square} onClick={onStop}>Stop</Button> : null}
      </div>
    </div>
  )
}

function showObject(id: string | null): void {
  if (!id) return
  sceneStore.getState().select(id, 'replace')
}

// ------------------------------------------------------------------ turn into a splat

function TurnDialog() {
  const { open, ids, quality, setQuality, turning, tools, getting, hide } = useSplatMake()
  const doc = useSceneStore((s) => s.doc)
  const [keep, setKeep] = useState(false)
  const [collider, setCollider] = useState(true)
  const what = ids.length === 0 ? 'The whole scene' : ids.length === 1 ? doc?.entities.find((e) => e.id === ids[0])?.name ?? 'This object' : `${ids.length} objects`
  const brush = tools.find((t) => t.id === 'brush')
  const q = SPLAT_QUALITY[quality]
  const trains = quality !== 'quick'
  const hint = quality === 'quick'
    ? `About ${(q.budget / 1000).toFixed(0)},000 splats, made in seconds.`
    : `About ${q.budget >= 1e6 ? '1 million' : `${(q.budget / 1000).toFixed(0)},000`} splats; Brush then trains it further and the result is kept only if it looks closer to your scene (${quality === 'best' ? 'several' : 'a few'} minutes).`
  const start = async () => {
    const abort = new AbortController()
    useSplatMake.setState({ turning: { step: 'Starting', fraction: 0, abort } })
    try {
      if (trains && !brush?.ready && !getting.brush) {
        useSplatMake.setState({ turning: { step: `Getting Brush (${mb(brush?.downloadBytes)}, once)`, fraction: 0.01, abort } })
        await getTool('brush').catch((e) => toast.warning('Brush could not be fetched: making it without training.', { description: e instanceof Error ? e.message : String(e) }))
      }
      const r = await makeSplatFromScene({
        ids, quality, replace: !keep, collider, signal: abort.signal,
        onProgress: (step, fraction) => useSplatMake.setState({ turning: { step, fraction, abort } }),
      })
      hide()
      toast.success(`Made ${r.file.split('/').pop()}`, {
        description: `${r.count.toLocaleString()} splats${r.trained ? `, trained in ${Math.round(r.trainSeconds ?? 0)} s` : ''}${r.turnedOff.length ? `; the originals are turned off` : ''}.`,
        action: r.entity ? { label: 'Select', onClick: () => showObject(r.entity) } : undefined,
      })
    } catch (error) {
      if (!abort.signal.aborted) toast.error('The splat could not be made', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      useSplatMake.setState({ turning: null })
    }
  }
  return (
    <Dialog open={open === 'turn'} onOpenChange={(o) => { if (!o && !turning) hide() }}>
      <DialogContent
        size="sm"
        title="Turn into a splat"
        description={`${what} becomes one splat: the look and light kept, far lighter to draw. The originals are turned off, not deleted.`}
        footer={turning ? null : (
          <>
            <Button variant="ghost" onClick={hide}>Cancel</Button>
            <Button variant="primary" icon={Sparkles} onClick={() => void start()} data-testid="splat-turn-start">Make splat</Button>
          </>
        )}
      >
        {turning ? (
          <Progress step={turning.step} fraction={turning.fraction} onStop={() => turning.abort.abort()} />
        ) : (
          <div className="flex flex-col gap-3">
            <Field label="Quality">
              <SegmentedControl value={quality} onValueChange={(v) => setQuality(v as SplatQuality)} options={QUALITY_OPTIONS} fullWidth aria-label="Quality" />
            </Field>
            <p className="text-xs text-fg-muted">{hint}{trains && !brush?.ready ? ` Foliage gets Brush the first time (free, ${mb(brush?.downloadBytes)}).` : ''}</p>
            <More id="splat.turn">
              <Checkbox checked={keep} onCheckedChange={(v) => setKeep(v === true)} label="Keep the originals on" />
              <Checkbox checked={collider} onCheckedChange={(v) => setCollider(v === true)} label="Make collision from the solid parts" />
            </More>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------ jobs (photos, prompt)

function useJob(kind: 'photos' | 'prompt'): SplatJobStatus | null {
  const jobs = useSplatMake((s) => s.jobs)
  return useMemo(() => Object.values(jobs).filter((j) => j.kind === kind).sort((a, b) => b.startedAt - a.startedAt)[0] ?? null, [jobs, kind])
}

const running = (j: SplatJobStatus | null) => !!j && !['done', 'failed', 'cancelled'].includes(j.state)

/** Toasts when a job finishes (once per job). */
function useDoneToast(job: SplatJobStatus | null): void {
  const [told, setTold] = useState<string | null>(null)
  useEffect(() => {
    if (!job || told === job.id) return
    if (job.state === 'done' && job.result) {
      setTold(job.id)
      if (job.result.entity) {
        const id = job.result.entity
        showObject(id)
        // First seen from where a photo was taken: a captured place is meant to be seen from inside.
        void photoViewsOf(id, 1).then((views) => {
          const v = views?.[0]
          if (v) getViewportHandle()?.viewFrom?.(v.at, v.from)
          else getViewportHandle()?.focusSelection()
        }).catch(() => getViewportHandle()?.focusSelection())
      }
      const poor = job.result.quality?.poor
      ;(poor ? toast.warning : toast.success)(`Made ${job.result.file.split('/').pop()}${poor ? ': the capture came out poor' : ''}`, { description: poor ? 'Many streaks and parts seen by too few photos. More sharp photos with more overlap help.' : job.result.count ? `${job.result.count.toLocaleString()} splats` : undefined, action: job.result.entity ? { label: 'Select', onClick: () => showObject(job.result!.entity) } : undefined })
    } else if (job.state === 'failed') {
      setTold(job.id)
      toast.error(`“${job.name}” could not be made`, { description: job.error ?? undefined })
    }
  }, [job, told])
}

function JobView({ job }: { job: SplatJobStatus }) {
  return running(job)
    ? <Progress step={job.step} fraction={job.progress} preview={job.preview} left={job.secondsLeft} onStop={() => void bridge.invoke('splat:cancelJob', job.id)} />
    : job.state === 'failed' ? <p className="text-xs text-danger">{job.error}</p>
    : job.state === 'done' && job.result ? (
      <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-panel px-3 py-2 text-xs" data-testid="splat-job-done">
        <span className="min-w-0 truncate text-fg">Made {job.result.file.split('/').pop()}{job.result.count ? ` · ${job.result.count.toLocaleString()} splats` : ''}{job.result.quality?.poor ? <span className="block whitespace-normal text-warning">The capture came out poor: many streaks and parts seen by too few photos. More sharp photos with more overlap help.</span> : null}</span>
        {job.result.entity ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => showObject(job.result!.entity)}>Select</Button>
            <Button size="sm" variant="primary" onClick={() => void makeSplatLevelByHand(job.result!.entity!)}>Make it a level</Button>
          </div>
        ) : null}
      </div>
    ) : null
}

function PhotosDialog() {
  const { open, hide, tools, getting, quality, setQuality } = useSplatMake()
  const job = useJob('photos')
  useDoneToast(job)
  const [source, setSource] = useState<SplatSourceInfo | null>(null)
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [askColmap, setAskColmap] = useState(false)
  const brush = tools.find((t) => t.id === 'brush')
  const colmap = tools.find((t) => t.id === 'colmap')
  const needsPoses = !!source && source.kind !== 'camera-data'
  const pick = async (what: 'folder' | 'video') => {
    setProblem(null)
    const picked = await bridge.invoke('splat:pickSource', what)
    if (!picked?.[0]) return
    let path = picked[0]
    if (what === 'video') {
      // Frames are taken by the editor from a video in the project: copy it in first.
      const imported = await bridge.invoke('project:importFiles', [path], 'assets/splats/sources')
      const file = imported.ok ? imported.value.files[0] : null
      if (!file?.ok) { setProblem(imported.ok ? (file && !file.ok ? file.error : 'The video could not be copied into the project.') : imported.error); return }
      path = file.path
    }
    const info = await bridge.invoke('splat:inspectSource', what === 'video' ? path : path)
    if (!info.ok) { setProblem(info.error); return }
    setSource({ ...info.value, path })
    if (!name) setName(path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''))
  }
  const start = async () => {
    setProblem(null)
    try {
      if (!brush?.ready) await getTool('brush')
      if (needsPoses && !colmap?.ready) { setAskColmap(true); return }
      const r = await bridge.invoke('splat:startJob', { kind: 'photos', source: source!.path, quality, name: name || undefined })
      if (!r.ok) setProblem(r.error)
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)) }
  }
  const getColmap = async () => {
    setAskColmap(false)
    try { await getTool('colmap'); await start() } catch (error) { setProblem(error instanceof Error ? error.message : String(error)) }
  }
  const busyGetting = getting.brush ?? getting.colmap
  return (
    <Dialog open={open === 'photos'} onOpenChange={(o) => { if (!o) hide() }}>
      <DialogContent
        size="sm"
        title="Splat from photos (experimental)"
        description="It looks right from where the photos were taken, but smears and shows thin dark streaks from elsewhere; for a good-looking place, import a splat made by a capture app (PLY, SPZ, SOG)."
        footer={running(job) || busyGetting ? <Button variant="ghost" onClick={hide}>Close (it keeps going)</Button> : (
          <>
            <Button variant="ghost" onClick={hide}>Cancel</Button>
            <Button variant="primary" icon={Sparkles} disabled={!source} onClick={() => void start()} data-testid="splat-photos-start">Make splat</Button>
          </>
        )}
      >
        {job && running(job) ? <JobView job={job} /> : busyGetting ? (
          <Progress step={busyGetting.step} fraction={busyGetting.fraction} />
        ) : askColmap ? (
          <div className="flex flex-col gap-3" data-testid="splat-colmap-ask">
            <p className="text-sm text-fg">Foliage needs COLMAP to work out where each photo was taken. It is free and open source; Foliage will download it ({mb(colmap?.downloadBytes) || '128 MB'}) from its official page.</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAskColmap(false)}>Not now</Button>
              <Button variant="primary" onClick={() => void getColmap()}>Download</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <Button icon={FolderOpen} onClick={() => void pick('folder')}>Folder of photos…</Button>
              <Button icon={Film} onClick={() => void pick('video')}>Video…</Button>
            </div>
            {source ? (
              <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs text-fg-muted">
                <p className="truncate font-mono text-2xs" title={source.path}>{source.path}</p>
                <p className="mt-1 text-fg">
                  {source.kind === 'video' ? 'A video: evenly spaced sharp frames are taken from it.' : `${source.photos} photos`}
                  {source.cameraData ? ` with camera data (${source.cameraData === 'colmap' ? 'COLMAP' : 'Nerfstudio'}).` : source.kind === 'photos' ? '; where each was taken is worked out first.' : ''}
                </p>
                {source.advice.map((a) => <p key={a} className="mt-1">{a}</p>)}
              </div>
            ) : <p className="text-xs text-fg-muted">Take 40 to 200 sharp photos going all around, each part seen from several sides, or a slow 30 to 90 second video.</p>}
            <Field label="Quality">
              <SegmentedControl value={quality} onValueChange={(v) => setQuality(v as SplatQuality)} options={QUALITY_OPTIONS} fullWidth aria-label="Quality" />
            </Field>
            <p className="text-xs text-fg-muted">Takes {minutesText(TRAIN_QUALITY[quality].minutes)} on a recent graphics card.{!brush?.ready ? ` Foliage gets Brush the first time (free, ${mb(brush?.downloadBytes)}).` : ''}</p>
            <More id="splat.photos">
              <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="From the folder or video" /></Field>
            </More>
            {problem ? <p className="text-xs text-danger">{problem}</p> : null}
            {job && (job.state === 'failed' || (job.state === 'done' && Date.now() - job.startedAt < 6 * 3600_000)) ? <JobView job={job} /> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

const DIRECTIONS = [
  { value: '0', label: 'Front' },
  { value: '90', label: 'Right' },
  { value: '180', label: 'Back' },
  { value: '270', label: 'Left' },
]

function PromptDialog() {
  const { open, hide } = useSplatMake()
  const connections = useConnectionsStore((s) => s.state)
  const connected = !!connections?.connections.find((c) => c.id === 'worldlabs' && c.connected && c.enabled)
  const job = useJob('prompt')
  useDoneToast(job)
  const [prompt, setPrompt] = useState('')
  const [images, setImages] = useState<{ path: string; azimuth: number }[]>([])
  const [plus, setPlus] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { if (open === 'prompt' && !connections) void useConnectionsStore.getState().load() }, [open, connections])
  const addImages = async () => {
    const picked = await bridge.invoke('splat:pickSource', 'images')
    if (picked) setImages((list) => [...list, ...picked.map((path, i) => ({ path, azimuth: ((list.length + i) * 90) % 360 }))].slice(0, 8))
  }
  const start = async () => {
    setConfirming(false)
    setProblem(null)
    const r = await bridge.invoke('splat:startJob', { kind: 'prompt', prompt: prompt.trim() || undefined, images: images.length ? images : undefined, quality: plus ? 'best' : 'good', confirmed: true })
    if (!r.ok) setProblem(r.error)
  }
  return (
    <Dialog open={open === 'prompt'} onOpenChange={(o) => { if (!o) hide() }}>
      <DialogContent
        size="sm"
        title="World from a prompt"
        description="World Labs makes a whole place from a sentence or pictures; it comes in as a splat you can walk around in, with its collision."
        footer={!connected ? (
          <>
            <Button variant="ghost" onClick={hide}>Cancel</Button>
            <Button variant="primary" onClick={() => { hide(); openSettings('connections') }}>Connect World Labs</Button>
          </>
        ) : running(job) ? <Button variant="ghost" onClick={hide}>Close (it keeps going)</Button> : confirming ? (
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>Back</Button>
            <Button variant="primary" onClick={() => void start()} data-testid="splat-prompt-confirm">Make it (uses credits)</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={hide}>Cancel</Button>
            <Button variant="primary" icon={Sparkles} disabled={!prompt.trim() && !images.length} onClick={() => setConfirming(true)} data-testid="splat-prompt-start">Make world…</Button>
          </>
        )}
      >
        {!connected ? (
          <p className="text-sm text-fg-muted">This uses World Labs with your own account and API key, and its credits. Connect it once in Settings › Connections.</p>
        ) : job && running(job) ? <JobView job={job} /> : confirming ? (
          <div className="flex flex-col gap-2" data-testid="splat-prompt-cost">
            <p className="text-sm text-fg">This makes one {plus ? 'Marble Plus' : 'Marble'} world with your World Labs credits{plus ? ' (Plus uses more)' : ''}. It takes about 5 minutes.</p>
            <p className="text-xs text-fg-muted">{prompt.trim() ? `“${prompt.trim().slice(0, 160)}”` : ''}{images.length ? ` ${images.length} picture${images.length === 1 ? '' : 's'}.` : ''}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} minRows={3} maxRows={6} placeholder="A mossy stone courtyard in a forest at dusk, with a well in the middle" aria-label="What the world shows" />
            {images.map((img, i) => (
              <div key={img.path} className="flex items-center gap-2">
                <Badge variant="neutral" size="sm"><Camera size={12} /></Badge>
                <span className="min-w-0 flex-1 truncate text-xs text-fg-muted" title={img.path}>{img.path.split(/[\\/]/).pop()}</span>
                {images.length > 1 ? <Select size="sm" value={String(img.azimuth)} onValueChange={(v) => setImages((l) => l.map((x, k) => (k === i ? { ...x, azimuth: Number(v) } : x)))} options={DIRECTIONS} /> : null}
                <Button size="sm" variant="ghost" icon={X} aria-label="Remove" onClick={() => setImages((l) => l.filter((_, k) => k !== i))} />
              </div>
            ))}
            <div><Button size="sm" variant="ghost" icon={ImagePlus} onClick={() => void addImages()}>Add pictures…</Button></div>
            <More id="splat.prompt">
              <Checkbox checked={plus} onCheckedChange={(v) => setPlus(v === true)} label="Bigger place (Marble Plus, uses more credits)" />
            </More>
            {problem ? <p className="text-xs text-danger">{problem}</p> : null}
            {job && (job.state === 'failed' || (job.state === 'done' && Date.now() - job.startedAt < 6 * 3600_000)) ? <JobView job={job} /> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------ guided: a place to walk around in

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-2xs font-semibold ${done ? 'bg-success text-white' : 'border border-line text-fg-muted'}`}>{done ? <Check size={12} /> : n}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm font-medium text-fg">{title}</p>
        {children}
      </div>
    </div>
  )
}

function WalkDialog() {
  const { open, hide } = useSplatMake()
  const doc = useSceneStore((s) => s.doc)
  const selection = useSceneStore((s) => s.selection)
  const splats = (doc?.entities ?? []).filter((e) => (e.components as Record<string, unknown>).splat)
  const target = splats.find((e) => selection.includes(e.id)) ?? splats[splats.length - 1] ?? null
  const hasPlayer = (doc?.entities ?? []).some((e) => { const b = (e.components as Record<string, unknown>).behaviors; return !!b && JSON.stringify(b).includes('ThirdPersonCharacter') })
  const [making, setMaking] = useState(false)
  // From photos is experimental: offered in Find and to the AI, not here.
  const go = (dialog: 'turn' | 'prompt') => openSplatDialog(dialog, [])
  return (
    <Dialog open={open === 'walk'} onOpenChange={(o) => { if (!o) hide() }}>
      <DialogContent size="sm" title="A place to walk around in" description="A splat becomes a level: solid where it looks solid, with your character in it." footer={<Button variant="ghost" onClick={hide}>Close</Button>}>
        <div className="flex flex-col gap-4" data-testid="splat-walk">
          <Step n={1} title={target ? `The splat: ${target.name}` : 'Get a splat'} done={!!target}>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => { hide(); openSplatPicker() }}>Add a splat file…</Button>
              <Button size="sm" variant="ghost" onClick={() => go('prompt')}>From a prompt…</Button>
            </div>
          </Step>
          <Step n={2} title="Make it a level" done={hasPlayer && !!target}>
            <p className="text-xs text-fg-muted">Cleans stray specks, stands it upright at real size, makes collision and puts the hero on the floor.</p>
            <div><Button size="sm" variant="primary" disabled={!target || making} loading={making} onClick={async () => { if (!target) return; setMaking(true); await makeSplatLevelByHand(target.id); setMaking(false) }}>Make it a level</Button></div>
          </Step>
          <Step n={3} title="Walk around" done={false}>
            <div><Button size="sm" icon={Play} disabled={!target} onClick={() => { hide(); runCommand('play.toggle') }}>Play</Button></div>
          </Step>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Mounted once in the shell. */
export function SplatDialogs() {
  useEffect(() => { followSplatJobs() }, [])
  return (
    <>
      <TurnDialog />
      <PhotosDialog />
      <PromptDialog />
      <WalkDialog />
    </>
  )
}

/** Saved, editable Play checks. Loaded only when the command opens. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Keyboard, Play, Plus, Save, Sparkles, Square } from 'lucide-react'
import { CHECK_LIMITS, type CheckResult, type PlayCheck } from '@shared/play-checks'
import { Button, Collapse, ConfirmDialog, Dialog, DialogContent, Input, Select, Spinner } from '@/components/ui'
import { cn } from '@/lib/cn'
import { getFileIndex } from '@/panels/assets/file-index'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { shellStore } from '@/shell/shell-store'
import { guardProjectLeave, projectStore, useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { runPlayCheck } from '../checks'
import { checkFile, loadCheck, saveCheck, type SavedCheck } from './files'
import { Recorder } from './Recorder'
import { recordKeys, type KeyRecorder } from './record-keys'
import { Steps } from './Steps'

const recent = new Map<string, string>()
const blank: PlayCheck = { name: '', steps: [{ kind: 'wait', ms: 500 }] }
const close = () => shellStore.getState().setPlayChecksOpen(false)
const describe = (e: unknown) => e instanceof Error ? e.message : 'Could not open or save this check.'

export default function PlayChecksDialog({ projectPath }: { projectPath: string }) {
  const paths = useProjectStore((s) => s.files)
  const saved = useMemo(() => getFileIndex(paths).all.filter((file) => file.kind === 'file' && checkFile(file.path)).map((file) => file.path), [paths])
  const scene = useSceneStore((s) => s.path)
  const [original, setOriginal] = useState<SavedCheck | null>(null)
  const [check, setCheck] = useState(blank)
  const [busy, setBusy] = useState<'loading' | 'saving' | 'running' | 'recording' | null>('loading')
  const [recorder, setRecorder] = useState<KeyRecorder | null>(null)
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState(false)
  const [step, setStep] = useState(-1)
  const [result, setResult] = useState<CheckResult | null>(null)
  const [discard, setDiscard] = useState<{ answer: (ok: boolean) => void } | null>(null)
  const controller = useRef<AbortController | null>(null)
  const dirty = JSON.stringify(check) !== JSON.stringify(original?.check ?? blank)

  const edit = (next: PlayCheck) => {
    setCheck(next)
    setProblem('')
    setResult(null)
  }

  const open = async (path: string | null, signal?: AbortSignal) => {
    setBusy('loading')
    setConflict(false)
    setProblem('')
    try {
      const loaded = path ? await loadCheck(path) : null
      if (signal?.aborted) return
      if (loaded) recent.set(projectPath, loaded.path)
      setOriginal(loaded)
      edit(loaded?.check ?? blank)
    } catch (error) {
      if (!signal?.aborted) setProblem(describe(error))
    } finally {
      if (!signal?.aborted) setBusy(null)
    }
  }

  useEffect(() => {
    const mount = new AbortController()
    const last = recent.get(projectPath)
    void open(last && saved.includes(last) ? last : saved[0] ?? null, mount.signal)
    return () => {
      mount.abort()
      controller.current?.abort()
    }
    // Load only at mount. A project-file refresh must never replace in-progress edits.
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => guardProjectLeave({
    pending: () => !!busy || dirty,
    confirm: () => busy ? Promise.resolve(false) : new Promise((resolve) => setDiscard({ answer: (ok) => {
      if (ok) close()
      resolve(ok)
    } })),
  }), [dirty, busy])

  const leave = (next: () => void) => {
    if (busy) return
    if (dirty) setDiscard({ answer: (ok) => { if (ok) next() } })
    else next()
  }

  const record = async () => {
    if (busy) return
    const operation = new AbortController()
    controller.current = operation
    setReady(false)
    setProblem('')
    setResult(null)
    setBusy('recording')
    try {
      // Only the untouched placeholder in a new check can be replaced.
      const before = check.steps === blank.steps ? [] : check.steps
      const capture = recordKeys(before, () => setReady(true))
      operation.signal.addEventListener('abort', capture.cancel, { once: true })
      setRecorder(capture)
      const { steps, note } = await capture.outcome
      if (operation.signal.aborted) return
      if (steps.length) edit({ ...check, steps: [...before, ...steps] })
      if (note) setProblem(note)
    } catch (error) {
      setProblem(describe(error))
    } finally {
      controller.current = null
      setRecorder(null)
      setBusy(null)
    }
  }

  const submit = async (run: boolean, copy = false) => {
    if (busy) return
    setBusy('saving')
    setProblem('')
    setResult(null)
    const operation = new AbortController()
    controller.current = operation
    try {
      const taken = copy && original ? [...saved, original.path] : saved
      const file = await saveCheck(projectPath, check, taken, copy ? null : original)
      if (operation.signal.aborted) return
      if (file === 'conflict') {
        setConflict(true)
        return
      }
      recent.set(projectPath, file.path)
      setOriginal(file)
      setCheck(file.check)
      setConflict(false)
      if (!saved.includes(file.path)) void projectStore.getState().refreshFiles()
      if (run) {
        setBusy('running')
        const report = await runPlayCheck(file.check, { signal: operation.signal, onStep: setStep })
        if (operation.signal.aborted) setProblem('Check cancelled.')
        else setResult(report)
      }
    } catch (error) {
      setProblem(describe(error))
    } finally {
      controller.current = null
      setStep(-1)
      setBusy(null)
    }
  }

  const fix = () => {
    if (!original || !result || result.ok) return
    close()
    const stepNote = result.step >= 0 ? `Step ${result.step + 1} failed. ` : ''
    const request = `Please fix the game so “${check.name}” passes in ${scene}. ${stepNote}${result.message} Preserve the check and my other edits. Verify with play_game({check: ${JSON.stringify(original.path)}}).`
    // Focus the draft after the dialog releases its focus trap.
    requestAnimationFrame(() => {
      if (projectStore.getState().project?.path === projectPath) draftAgentRequest(request)
    })
  }

  const options = [...new Set(original ? [original.path, ...saved] : saved)].map((path) => ({
    value: path, label: path.slice('tests/'.length, -'.playcheck.json'.length),
  }))
  const running = busy === 'running'
  const status = busy === 'loading' ? 'Opening…' : busy === 'saving' ? 'Saving…'
    : running ? step < 0 ? 'Starting…' : `Step ${step + 1} of ${check.steps.length}`
    : dirty ? 'Unsaved changes' : original ? 'Saved' : 'Run saves your check'

  if (recorder) return <Recorder recorder={recorder} ready={ready} />
  return (
    <Dialog open onOpenChange={(open) => { if (!open) leave(close) }}>
      <DialogContent id="play-checks" title="Play checks" size="lg" hideClose={!!busy}
        description="Repeat a set of steps in the open scene. Each run starts with its own empty save."
        footer={<>
          <span className="mr-auto flex min-w-0 items-center gap-2 truncate text-xs text-fg-muted" role="status" title={original?.path}>
            {busy && <Spinner />}{status}
          </span>
          {running
            ? <Button icon={Square} onClick={() => controller.current?.abort()}>Cancel run</Button>
            : <>
              <Button icon={Keyboard} disabled={!!busy || conflict}
                title="Start a fresh game and add the recorded steps to the end of this check."
                onClick={() => void record()}>Record keys</Button>
              <Button icon={Save} disabled={!!busy || conflict || (!dirty && !!original)} onClick={() => void submit(false)}>Save check</Button>
              <Button variant="primary" icon={Play} disabled={!!busy || conflict} onClick={() => void submit(true)}>Run check</Button>
            </>}
        </>}>
        <fieldset disabled={!!busy} className="flex min-w-0 flex-col gap-3">
          {!!options.length && (
            <div className="flex items-center gap-2">
              <Select size="md" className="flex-1" aria-label="Saved checks" placeholder="Saved checks" options={options}
                value={original?.path ?? ''} onValueChange={(path) => leave(() => void open(path))} />
              <Button variant="ghost" icon={Plus} onClick={() => leave(() => void open(null))}>New check</Button>
            </div>
          )}
          <div className="flex items-end gap-3 text-xs font-medium text-fg-muted">
            <label className="flex min-w-0 flex-1 flex-col gap-1.5">
              Check name
              <Input size="lg" aria-label="Check name" maxLength={CHECK_LIMITS.name} value={check.name}
                placeholder="For example, Pick up a coin" onChange={(e) => edit({ ...check, name: e.target.value })} />
            </label>
            <div className="flex w-28 flex-col gap-1.5">
              Playback speed
              <Select size="lg" aria-label="Playback speed" value={String(check.speed ?? 1)}
                options={['1', '1.5', '2'].map((value) => ({ value, label: value + '×' }))}
                onValueChange={(value) => edit({ ...check, speed: value === '2' ? 2 : value === '1.5' ? 1.5 : undefined })} />
            </div>
          </div>
          <Steps fixed={check.clock === 'fixed'} steps={check.steps} change={(steps) => edit({ ...check, steps })} active={step}
            failed={result && !result.ok ? result.step : -1} busy={!!busy} />
        </fieldset>
        <Collapse open={!!problem || conflict || !!result}>
          <div className="mt-3 flex flex-col gap-2">
            {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
            {conflict && <div role="alert" className="flex items-center gap-2 text-sm text-fg-muted">
              <span className="flex-1">The saved file changed or moved. Keep your changes in a separate copy or reopen the file.</span>
              <Button onClick={() => leave(() => void open(original!.path))} disabled={!!busy}>Reload</Button>
              <Button onClick={() => void submit(false, true)} disabled={!!busy}>Save as copy</Button>
            </div>}
            {result && <div role="status" data-testid="check-result" data-outcome={result.ok ? 'passed' : 'failed'}
              className={cn('flex items-start gap-2 rounded-md border px-3 py-2.5', result.ok ? 'border-success/30 bg-success-soft' : 'border-danger/30 bg-danger-soft')}>
              {result.ok
                ? <CircleCheck size={16} className="mt-0.5 shrink-0 text-success" aria-hidden />
                : <CircleAlert size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden />}
              <div className="min-w-0 flex-1 text-sm break-words selectable">
                {!result.ok && <p className="font-medium">{result.step < 0 ? 'Check failed' : `Step ${result.step + 1} failed`}</p>}
                {result.message}
              </div>
              {!result.ok && <Button data-testid="check-fix" variant="accent" icon={Sparkles} onClick={fix}>Fix with AI</Button>}
            </div>}
          </div>
        </Collapse>
      </DialogContent>
      <ConfirmDialog open={!!discard} title="Discard unsaved changes?" description="Your changes to this check will be lost."
        confirmLabel="Discard" danger onConfirm={() => { discard?.answer(true); setDiscard(null) }}
        onOpenChange={(next) => { if (!next) { discard?.answer(false); setDiscard(null) } }} />
    </Dialog>
  )
}

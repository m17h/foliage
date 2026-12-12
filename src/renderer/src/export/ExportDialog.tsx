/**
 * Export game dialog: the game's name and where to save it, then progress,
 * then where the finished game is (with Show in folder), or what went wrong
 * in plain words. The work happens in the main process (src/main/export).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, FolderOpen, Package } from 'lucide-react'
import { Button, Dialog, DialogContent, Input, SegmentedControl } from '@/components/ui'
import { exportFolderName, gameNameProblem, type ExportDefaults, type ExportSummary } from '@shared/export'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { fileManagerName, useAppInfo } from '@/shell/platform'
import { backToForm, closeExportDialog, startExport, useExportStore } from './store'

function joinPath(parent: string, name: string, windows: boolean): string {
  const sep = windows ? '\\' : '/'
  return `${parent.replace(/[\\/]+$/, '')}${sep}${name}`
}

const mb = (bytes: number) => `${Math.max(0.1, bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`

function whatYouGet(defaults: ExportDefaults, name: string): string {
  const shown = name.trim() || 'your game'
  if (defaults.platform === 'darwin') return `A Mac app (“${shown}.app”) and a .zip of it to send. To make a Windows version, export from Foliage on a Windows PC.`
  if (defaults.platform === 'win32') return `A Windows program (a folder with “${shown}.exe”) and a .zip of it to send. To make a Mac version, export from Foliage on a Mac.`
  return `A Linux program (a folder with “${shown}”) and a .zip of it to send.`
}

function ExportForm({ defaults }: { defaults: ExportDefaults }) {
  const platform = useAppInfo((s) => s.platform)
  const windows = platform === 'win32'
  const [name, setName] = useState(defaults.name)
  const [target, setTarget] = useState<'desktop' | 'web' | 'both'>('desktop')
  const webOnly = target === 'web'
  const [folders, setFolders] = useState<Partial<Record<'desktop' | 'web', string>>>({})
  const key = webOnly ? 'web' : 'desktop'
  const folderName = exportFolderName(gameNameProblem(name) ? defaults.name : name.trim(), webOnly)
  const folder = folders[key] ?? joinPath(defaults.exportsRoot, folderName, windows)
  const setFolder = (path: string) => setFolders((current) => ({ ...current, [key]: path }))
  const [touched, setTouched] = useState(false)
  const nameId = useId()
  const folderId = useId()
  const nameRef = useRef<HTMLInputElement>(null)

  // The form appears once the suggested folder has arrived, after the dialog opened: take focus then.
  useEffect(() => {
    nameRef.current?.focus({ preventScroll: true })
    nameRef.current?.select()
  }, [])

  const nameError = gameNameProblem(name)
  const folderError = folder.trim() ? null : 'Choose where to save the game.'

  const browse = async () => {
    const dir = await bridge.invoke('project:pickDirectory', { title: 'Choose where to save the exported game' })
    if (dir) setFolder(joinPath(dir, folderName, windows))
  }

  return (
    <form
      id="export-game-form"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        setTouched(true)
        if (nameError || folderError) return
        void startExport({ name: name.trim(), folder: folder.trim(), web: target === 'both', webOnly })
      }}
    >
      <SegmentedControl
        aria-label="Export format"
        size="md"
        fullWidth
        value={target}
        onValueChange={setTarget}
        options={[
          { value: 'desktop', label: defaults.platformLabel },
          { value: 'web', label: 'Web only' },
          { value: 'both', label: 'Both' },
        ]}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-sm font-medium text-fg-muted">
          Game name
        </label>
        <Input
          id={nameId}
          ref={nameRef}
          size="lg"
          value={name}
          invalid={touched && Boolean(nameError)}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            const next = event.target.value
            setName(next)
            setTouched(true)
          }}
        />
        {touched && nameError ? <p className="text-xs text-danger">{nameError}</p> : <p className="text-xs text-fg-faint">{webOnly ? 'Shown in the browser tab.' : 'Shown as the window title and the program’s name.'}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={folderId} className="text-sm font-medium text-fg-muted">
          Save to
        </label>
        <div className="flex gap-2">
          <Input
            id={folderId}
            size="lg"
            mono
            value={folder}
            spellCheck={false}
            className="flex-1"
            invalid={touched && Boolean(folderError)}
            onChange={(event) => setFolder(event.target.value)}
          />
          <Button size="lg" icon={FolderOpen} onClick={() => void browse()}>
            Browse…
          </Button>
        </div>
        <p className="text-xs text-fg-faint">Exporting again to the same folder replaces the earlier export.</p>
      </div>

      <div className="rounded-md border border-line bg-panel px-3 py-2">
        {!webOnly && <p className="text-xs text-fg-muted">{whatYouGet(defaults, name)}</p>}
        {target !== 'desktop' && (
          <p className={cn('text-xs text-fg-muted', !webOnly && 'mt-2')}>
            Upload the web ZIP to itch.io as an HTML game, or put the contents of the web folder on your own site.
            Nothing is published automatically.
          </p>
        )}
      </div>
    </form>
  )
}

function Progress() {
  const progress = useExportStore((s) => s.progress)
  const fraction = progress?.fraction ?? 0
  return (
    <div className="flex flex-col gap-2 py-2" data-testid="export-progress">
      <p className="text-sm text-fg">{progress?.message ?? 'Starting…'}</p>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-app" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
        <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${Math.round(fraction * 100)}%` }} />
      </div>
      <p className="text-xs text-fg-faint">You can hide this window and keep working while the export finishes.</p>
    </div>
  )
}

function PathRow({ label, path }: { label: string; path: string }) {
  return (
    <div className="min-w-0">
      <p className="text-2xs font-medium tracking-wide text-fg-faint uppercase">{label}</p>
      <p className="mt-0.5 truncate font-mono text-xs text-fg-muted selectable" title={path}>
        {path}
      </p>
    </div>
  )
}

function Success({ summary }: { summary: ExportSummary }) {
  const [previewError, setPreviewError] = useState<string | null>(null)
  const preview = async () => {
    if (!summary.webFolder) return
    setPreviewError(await bridge.invoke('export:preview', summary.webFolder).catch(() => 'Could not open the preview.'))
  }
  const program = summary.program?.split(/[\\/]/).pop() ?? summary.program
  const webZip = summary.webZipPath?.split(/[\\/]/).pop()
  const zip = summary.zipPath?.split(/[\\/]/).pop() ?? null
  return (
    <div className="flex flex-col gap-3" data-testid="export-done">
      <div className="flex items-start gap-2">
        <CircleCheck size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-success" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-fg">“{summary.name}” is ready.</p>
          {program && (
            <p className="mt-0.5 text-xs text-fg-muted">
              {zip
                ? `Send “${zip}” (${mb(summary.zipBytes ?? 0)}). Your friend unzips it and double-clicks “${program}”.`
                : `To play, double-click “${program}”.`}
            </p>
          )}
          {webZip && (
            <p className="mt-0.5 text-xs text-fg-muted">
              Upload “{webZip}” ({mb(summary.webZipBytes ?? 0)}) as an HTML game on itch.io. Leave it zipped.
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2 rounded-md border border-line bg-panel px-3 py-2">
        {summary.program && <PathRow label="Program" path={summary.program} />}
        {summary.zipPath ? <PathRow label="To send" path={summary.zipPath} /> : null}
        {summary.webZipPath && <PathRow label="Web ZIP" path={summary.webZipPath} />}
        {summary.webFolder && <PathRow label={`Web folder (${mb(summary.webBytes ?? 0)} unpacked)`} path={summary.webFolder} />}
      </div>
      <p className="text-xs text-fg-faint">
        {summary.projectFiles} game file{summary.projectFiles === 1 ? '' : 's'} ({mb(summary.projectBytes)}). See the README for instructions.
      </p>
      {summary.webFolder && (
        <div className="flex items-center gap-2">
          <Button onClick={() => void preview()}>Preview web game</Button>
          <span className="text-xs text-fg-faint">Preview saves last until you close the preview.</span>
        </div>
      )}
      {previewError && <p role="alert" className="text-xs text-danger">{previewError}</p>}
      {summary.notes.map((note) => (
        <p key={note} className="text-xs text-fg-muted">
          {note}
        </p>
      ))}
    </div>
  )
}

function Failure({ error }: { error: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2" data-testid="export-error">
      <CircleAlert size={14} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-danger" />
      <p className="min-w-0 text-xs break-words text-fg selectable">{error}</p>
    </div>
  )
}

export function ExportDialog() {
  const open = useExportStore((s) => s.open)
  const phase = useExportStore((s) => s.phase)
  const defaults = useExportStore((s) => s.defaults)
  const result = useExportStore((s) => s.result)
  const platform = useAppInfo((s) => s.platform)

  const footer =
    phase === 'form' ? (
      <>
        <Button variant="ghost" onClick={closeExportDialog}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" form="export-game-form" icon={Package} disabled={!defaults}>
          Export
        </Button>
      </>
    ) : phase === 'running' ? (
      <Button variant="ghost" onClick={closeExportDialog}>
        Hide
      </Button>
    ) : phase === 'done' && result?.ok ? (
      <>
        <Button variant="ghost" onClick={() => void bridge.invoke('export:reveal', result.summary.zipPath ?? result.summary.webZipPath ?? result.summary.program ?? result.summary.folder)}>
          Show in {fileManagerName(platform)}
        </Button>
        <Button variant="primary" onClick={closeExportDialog}>
          Done
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" onClick={closeExportDialog}>
          Close
        </Button>
        <Button variant="primary" onClick={backToForm}>
          Back
        </Button>
      </>
    )

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : closeExportDialog())}>
      <DialogContent
        title="Export game"
        description="Make a copy of your game that runs on its own, to share with friends."
        size="lg"
        footer={footer}
      >
        <div className={cn(phase !== 'form' && 'min-h-24')}>
          {phase === 'form' ? (
            defaults ? <ExportForm key={defaults.folder} defaults={defaults} /> : <p className="text-sm text-fg-muted">Open a project to export its game.</p>
          ) : phase === 'running' ? (
            <Progress />
          ) : result?.ok ? (
            <Success summary={result.summary} />
          ) : result ? (
            <Failure error={result.error} />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

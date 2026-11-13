/**
 * New Project dialog: name, location (with Browse), template cards and a live
 * preview of the folder that will be created. Validation mirrors the main
 * process rules so most problems are caught before submitting; anything the
 * main process still rejects (e.g. a non-empty folder) is shown inline.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { CircleAlert, FolderOpen } from 'lucide-react'
import { Button, Dialog, DialogContent, Input } from '@/components/ui'
import type { ProjectTemplate } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { useAppInfo } from './platform'
import { useShellStore } from './shell-store'

const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/
const RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i

function validateName(raw: string): string | null {
  const name = raw.trim()
  if (!name) return 'Enter a project name.'
  if (INVALID_NAME_CHARS.test(name)) return 'Names cannot contain < > : " / \\ | ? *'
  if (/[.]$/.test(name)) return 'Names cannot end with a period.'
  if (name === '.' || name === '..' || RESERVED_NAMES.test(name)) return 'This name is reserved by the system.'
  if (name.length > 255) return 'This name is too long.'
  return null
}

function joinPath(parent: string, name: string, windows: boolean): string {
  const sep = windows ? '\\' : '/'
  const trimmed = parent.replace(/[\\/]+$/, '')
  return `${trimmed}${sep}${name}`
}

const TEMPLATES: { id: ProjectTemplate; title: string; description: string }[] = [
  {
    id: 'starter-3d',
    title: 'Starter 3D game',
    description: 'A small third-person game: run, jump and collect the glowing rings.',
  },
  {
    id: 'starter-2d',
    title: 'Starter 2D platformer',
    description: 'A lit pixel-art platformer: run, jump, collect gems and reach the portal.',
  },
  {
    id: 'empty',
    title: 'Empty',
    description: 'A blank scene and the project structure, nothing else.',
  },
]

function TemplatePreview({ template, selected }: { template: ProjectTemplate; selected: boolean }) {
  const line = selected ? 'var(--color-accent)' : 'var(--color-fg-faint)'
  if (template === 'empty') {
    return (
      <svg viewBox="0 0 120 64" className="h-full w-full" aria-hidden>
        <path d="M24 40 60 22 96 40 60 58Z" fill="none" stroke={line} strokeOpacity={0.6} strokeDasharray="3 3" />
      </svg>
    )
  }
  if (template === 'starter-2d') {
    return (
      <svg viewBox="0 0 120 64" className="h-full w-full" aria-hidden>
        {/* ground and platforms */}
        <path d="M8 50h62v10H8z M80 50h32v10H80z" fill="var(--color-fg)" fillOpacity={0.08} stroke={line} strokeOpacity={0.5} />
        <path d="M38 34h18v4H38z M78 26h22v4H78z" fill="var(--color-fg)" fillOpacity={0.08} stroke={line} strokeOpacity={0.5} />
        {/* hero */}
        <rect x="20" y="40" width="6" height="10" rx="1" fill={selected ? 'var(--color-accent)' : 'var(--color-fg-muted)'} />
        {/* gems */}
        <path d="M47 26l3 3-3 3-3-3z M89 18l3 3-3 3-3-3z" fill="none" stroke={line} strokeOpacity={0.9} />
        {/* jump arc */}
        <path d="M26 40q10-18 20-8" fill="none" stroke={line} strokeOpacity={0.6} strokeDasharray="2 2" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 120 64" className="h-full w-full" aria-hidden>
      {/* ground */}
      <path d="M14 42 60 19 106 42 60 64Z" fill="var(--color-fg)" fillOpacity={0.05} stroke={line} strokeOpacity={0.5} />
      {/* cube */}
      <g stroke="var(--color-panel)" strokeWidth={0.8} strokeLinejoin="round">
        <path d="M60 22 72 28 60 34 48 28Z" fill={selected ? 'var(--color-accent)' : 'var(--color-fg-muted)'} />
        <path d="M48 28 60 34V47L48 41Z" fill="var(--color-fg)" fillOpacity={0.7} />
        <path d="M72 28 60 34V47L72 41Z" fill="var(--color-fg)" fillOpacity={0.4} />
      </g>
      {/* sun */}
      <circle cx="94" cy="12" r="4" fill="none" stroke={line} strokeOpacity={0.9} />
      {/* camera frustum */}
      <path d="M22 18h8v6h-8z M30 21l6-3v6z" fill="none" stroke={line} strokeOpacity={0.8} strokeLinejoin="round" />
    </svg>
  )
}

function TemplateCards({ value, onChange }: { value: ProjectTemplate; onChange: (value: ProjectTemplate) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    event.preventDefault()
    const next = (index + delta + TEMPLATES.length) % TEMPLATES.length
    const template = TEMPLATES[next]
    if (!template) return
    onChange(template.id)
    refs.current[next]?.focus()
  }
  return (
    <div role="radiogroup" aria-label="Template" className="grid grid-cols-2 gap-2">
      {TEMPLATES.map((template, index) => {
        const selected = template.id === value
        return (
          <button
            key={template.id}
            ref={(el) => {
              refs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(template.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              'flex flex-col overflow-hidden rounded-lg border text-left transition-colors duration-100 ease-out',
              selected ? 'border-accent bg-accent-soft' : 'border-line bg-raised hover:border-line-strong',
            )}
          >
            <div className={cn('h-20 border-b px-4 py-2', selected ? 'border-accent-line' : 'border-line')}>
              <TemplatePreview template={template.id} selected={selected} />
            </div>
            <div className="px-3 py-2.5">
              <p className="text-sm font-medium text-fg">{template.title}</p>
              <p className="mt-0.5 text-xs text-fg-subtle">{template.description}</p>
            </div>
          </button>
        )
      })}
    </div>
  )
}

function NewProjectForm({ onDone }: { onDone: () => void }) {
  const create = useProjectStore((s) => s.create)
  const busy = useProjectStore((s) => s.busy)
  const serverError = useProjectStore((s) => s.error)
  const clearError = useProjectStore((s) => s.clearError)
  const platform = useAppInfo((s) => s.platform)

  const [name, setName] = useState('My Game')
  const [parentDir, setParentDir] = useState('')
  const [template, setTemplate] = useState<ProjectTemplate>('starter-3d')
  const [touched, setTouched] = useState(false)
  const nameId = useId()
  const locationId = useId()
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    bridge
      .invoke('project:getDefaultParentDir')
      .then((dir) => {
        if (!cancelled) setParentDir((current) => current || dir)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    nameRef.current?.select()
    // Errors from a previous attempt don't belong to this form.
    clearError()
  }, [clearError])

  const nameError = validateName(name)
  const locationError = parentDir.trim() ? null : 'Choose a location.'
  const showNameError = touched && nameError
  const canCreate = !nameError && !locationError && !busy
  const folder = parentDir && !nameError ? joinPath(parentDir.trim(), name.trim(), platform === 'win32') : null

  const browse = async () => {
    const dir = await bridge.invoke('project:pickDirectory', { title: 'Choose where to create the project' })
    if (dir) {
      setParentDir(dir)
      clearError()
    }
  }

  const submit = async () => {
    setTouched(true)
    if (!canCreate) return
    const ok = await create({ name: name.trim(), parentDir: parentDir.trim(), template })
    if (ok) onDone()
  }

  return (
    <form
      id="new-project-form"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-sm font-medium text-fg-muted">
          Name
        </label>
        <Input
          id={nameId}
          ref={nameRef}
          size="lg"
          value={name}
          invalid={Boolean(showNameError)}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value)
            setTouched(true)
            if (serverError) clearError()
          }}
        />
        {showNameError ? <p className="text-xs text-danger">{nameError}</p> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={locationId} className="text-sm font-medium text-fg-muted">
          Location
        </label>
        <div className="flex gap-2">
          <Input
            id={locationId}
            size="lg"
            mono
            value={parentDir}
            placeholder="Choose a folder"
            spellCheck={false}
            className="flex-1"
            onChange={(event) => {
              setParentDir(event.target.value)
              if (serverError) clearError()
            }}
          />
          <Button size="lg" icon={FolderOpen} onClick={() => void browse()}>
            Browse…
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg-muted">Template</span>
        <TemplateCards value={template} onChange={setTemplate} />
      </div>

      <div className="rounded-md border border-line bg-panel px-3 py-2">
        <p className="text-2xs font-medium tracking-wide text-fg-faint uppercase">Project folder</p>
        <p className={cn('mt-0.5 truncate font-mono text-xs selectable', folder ? 'text-fg-muted' : 'text-fg-faint')} title={folder ?? undefined}>
          {folder ?? '—'}
        </p>
      </div>

      {serverError ? (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2">
          <CircleAlert size={14} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-danger" />
          <p className="min-w-0 text-xs break-words text-fg selectable">{serverError}</p>
        </div>
      ) : null}
    </form>
  )
}

export function NewProjectDialog() {
  const open = useShellStore((s) => s.newProjectOpen)
  const setOpen = useShellStore((s) => s.setNewProjectOpen)
  const busy = useProjectStore((s) => s.busy)
  const clearError = useProjectStore((s) => s.clearError)

  const onOpenChange = (next: boolean) => {
    if (busy) return
    setOpen(next)
    if (!next) clearError()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="New project"
        description="Projects are plain folders that you and your agents work in."
        size="lg"
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="new-project-form" loading={busy}>
              Create project
            </Button>
          </>
        }
      >
        {open ? <NewProjectForm onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

/**
 * The animation picker at the left of the timeline: switch animations, make
 * new ones, duplicate, rename and delete, try a starter motion on this
 * character before applying it, and copy animations from another character.
 */
import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, Clapperboard, Copy, CopyPlus, Link2, Pencil, Plus, Repeat, Trash2, Users, Wand2 } from 'lucide-react'
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Field,
  ICON_STROKE,
  Input,
  NumberField,
  SegmentedControl,
  Select,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { readProjectText } from '@/lib/project-files'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import { parseRig, RIG_NAME_PATTERN, type RigAnimation, type RigDoc } from '@shared/rig/format'
import { bodyTemplate, motionsForRig, MOTION_INFO, TEMPLATE_MOTIONS, type StarterMotion } from '@shared/rig/motions'
import { retargetAnimation } from '@shared/rig/sets'
import { setAnimation } from '@shared/rig/ops'
import { characterStore } from '../character-store'
import { commit, createAnimationAction, deleteAnimation, duplicateAnimation, renameAnimationAction, selectAnimation } from '../actions'
import { relativeTo, characterStem } from '../model/paths'
import type { Session } from '../session'

const TEMPLATE_LABEL = { humanoid: 'a person seen from the side', topdown: 'a top-down character', quadruped: 'a four-legged animal', blob: 'a blob or slime' } as const

/** Shows a starter motion on this character without changing anything; the banner applies it. */
export function previewStarter(s: Session, name: string): void {
  const motions = motionsForRig(s.doc, s.lookup, [name])
  const anim = motions[name] ?? Object.values(motions)[0]
  if (!anim) {
    toast.info(`No starter “${name}” for this character`, { id: 'character-starter' })
    return
  }
  const exists = !!s.doc.animations[name]
  characterStore.getState().setMode('animate')
  characterStore.getState().patchUi(s.path, { frame: 0 })
  characterStore.getState().set({
    preview: {
      name,
      anim,
      label: exists ? `Replace “${name}”` : `Add “${name}”`,
      apply: () => {
        if (commit(s.path, `${exists ? 'Replace' : 'Add'} starter motion ${name}`, (doc) => Object.entries(motions).reduce((d, [k, a]) => setAnimation(d, k, a), doc))) selectAnimation(s.path, name)
      },
    },
    playing: true,
  })
}

export function AnimationMenu({ s }: { s: Session }) {
  const [dialog, setDialog] = useState<null | { kind: 'new' } | { kind: 'rename'; name: string } | { kind: 'delete'; name: string } | { kind: 'copy' }>(null)
  const template = bodyTemplate(s.doc)
  const starters = TEMPLATE_MOTIONS[template]
  const current = s.animation
  const shared = (n: string) => !s.doc.animations[n] && !Object.keys(s.doc.animations).some((k) => k.startsWith(`${n}@`))
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="animation-picker"
            className="flex h-7 min-w-24 max-w-48 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-fg transition-colors duration-100 hover:bg-hover data-[state=open]:bg-active"
            aria-label={`Animation: ${current ?? 'none'}. Switch, create, rename or delete animations.`}
          >
            <Clapperboard size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-accent-hover" />
            <span className="truncate">{current ?? 'No animations'}</span>
            <ChevronDown size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-[70vh] min-w-72 overflow-y-auto">
          {s.names.length ? <DropdownMenuLabel>Animations of this character</DropdownMenuLabel> : null}
          {s.names.map((n) => {
            const a = s.animations[n] ?? Object.entries(s.animations).find(([k]) => k.startsWith(`${n}@`))?.[1]
            return (
              <DropdownMenuItem key={n} onSelect={() => selectAnimation(s.path, n)}>
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="flex w-3.5 shrink-0 justify-center">{n === current ? <Check size={14} strokeWidth={2} aria-hidden /> : null}</span>
                  <span className="min-w-0 flex-1 truncate">{n}</span>
                  {shared(n) ? <Link2 size={12} strokeWidth={2} aria-label="From a shared set" className="text-fg-subtle" /> : null}
                  {a ? (
                    <span className="flex shrink-0 items-center gap-1 text-xs text-fg-subtle tabular">
                      {a.frames} fr · {a.fps} fps {a.loop ? <Repeat size={11} strokeWidth={2} aria-label="loops" /> : null}
                    </span>
                  ) : null}
                </span>
              </DropdownMenuItem>
            )
          })}
          {s.names.length ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem icon={Plus} onSelect={() => setDialog({ kind: 'new' })}>
            New animation…
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger icon={Wand2}>Starter motions</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-80">
              <DropdownMenuLabel>Made for {TEMPLATE_LABEL[template]}; you see it on this character before anything changes</DropdownMenuLabel>
              {starters.map((m) => (
                <DropdownMenuItem key={m} onSelect={() => previewStarter(s, m)}>
                  <span className="flex min-w-0 flex-col">
                    <span>
                      {m}
                      {s.doc.animations[m] ? <span className="text-fg-subtle"> (replaces yours)</span> : null}
                    </span>
                    {template === 'humanoid' ? <span className="truncate text-2xs text-fg-subtle">{MOTION_INFO[m as StarterMotion]}</span> : null}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem icon={Users} onSelect={() => setDialog({ kind: 'copy' })}>
            Copy animations from another character…
          </DropdownMenuItem>
          {current ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={CopyPlus} onSelect={() => duplicateAnimation(s, current)}>
                Duplicate “{current}”
              </DropdownMenuItem>
              <DropdownMenuItem icon={Pencil} disabled={shared(current)} onSelect={() => setDialog({ kind: 'rename', name: current })}>
                Rename “{current}”…
              </DropdownMenuItem>
              <DropdownMenuItem icon={Trash2} danger disabled={shared(current)} onSelect={() => setDialog({ kind: 'delete', name: current })}>
                Delete “{current}”…
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <NameDialog
        open={dialog?.kind === 'new' || dialog?.kind === 'rename'}
        title={dialog?.kind === 'rename' ? `Rename “${dialog.name}”` : 'New animation'}
        initial={dialog?.kind === 'rename' ? dialog.name : ''}
        placeholder="wave, attack, jump…"
        confirm={dialog?.kind === 'rename' ? 'Rename' : 'Create'}
        hint={dialog?.kind === 'rename' ? 'Game code that plays it by name needs the new name too.' : 'Game code plays animations by this name. It starts as 8 frames at 10 fps; pose the character and keys appear as you go.'}
        onClose={() => setDialog(null)}
        onSubmit={(name) => {
          if (dialog?.kind === 'rename') renameAnimationAction(s, dialog.name, name)
          else createAnimationAction(s, name)
          setDialog(null)
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.kind === 'delete' ? `Delete “${dialog.name}”?` : ''}
        description="Its keys and its versions for other directions go too. You can undo this."
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (dialog?.kind === 'delete') deleteAnimation(s, dialog.name)
          setDialog(null)
        }}
      />
      <CopyAnimationsDialog s={s} open={dialog?.kind === 'copy'} onClose={() => setDialog(null)} />
    </>
  )
}

export function NameDialog({ open, title, initial, placeholder, confirm, hint, onClose, onSubmit }: { open: boolean; title: string; initial: string; placeholder?: string; confirm: string; hint?: string; onClose(): void; onSubmit(name: string): void }) {
  const [name, setName] = useState(initial)
  useEffect(() => {
    if (open) setName(initial)
  }, [open, initial])
  const clean = name.trim()
  const valid = RIG_NAME_PATTERN.test(clean)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={title}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!valid} onClick={() => onSubmit(clean)}>
              {confirm}
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) onSubmit(clean)
          }}
        >
          <Input autoFocus size="lg" value={name} placeholder={placeholder} maxLength={48} onChange={(e) => setName(e.target.value.replace(/\s+/g, ''))} aria-label="Name" invalid={!!clean && !valid} />
          <p className={cn('mt-2 text-xs', clean && !valid ? 'text-danger' : 'text-fg-subtle')}>{clean && !valid ? 'Start with a letter; use letters, digits, - and _ only.' : hint}</p>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Copies (or links) animations from another character, scaled to this one's size. */
function CopyAnimationsDialog({ s, open, onClose }: { s: Session; open: boolean; onClose(): void }) {
  const files = useProjectStore((st) => st.files)
  const others = useMemo(() => getFileIndex(files).all.filter((n) => n.kind === 'file' && n.path.toLowerCase().endsWith('.rig.json') && n.path !== s.path).map((n) => n.path), [files, s.path])
  const [from, setFrom] = useState<string>('')
  const [source, setSource] = useState<RigDoc | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [mode, setMode] = useState<'copy' | 'link'>('copy')
  const [scale, setScale] = useState(1)
  useEffect(() => {
    if (open && !from && others[0]) setFrom(others[0])
  }, [open, from, others])
  useEffect(() => {
    if (!from) return
    let live = true
    void readProjectText(from).then((text) => {
      if (!live) return
      const parsed = text ? parseRig(text) : null
      const doc = parsed?.ok ? parsed.rig : null
      setSource(doc)
      setPicked(doc ? Object.keys(doc.animations).filter((n) => !n.startsWith('_')) : [])
      if (doc) setScale(Math.round((s.doc.size[1] / Math.max(1, doc.size[1])) * 100) / 100)
    })
    return () => {
      live = false
    }
  }, [from, s.doc.size])
  const names = source ? Object.keys(source.animations).filter((n) => !n.startsWith('_')) : []
  const missing = source ? [...new Set(Object.values(source.animations).flatMap((a) => [...a.poses.flatMap((p) => Object.keys(p.parts)), ...Object.keys(a.tracks)]))].filter((n) => !s.doc.parts.some((p) => p.name === n)) : []
  const apply = () => {
    if (!source || !picked.length) return
    const label = `${mode === 'link' ? 'Use' : 'Copy'} ${picked.length === 1 ? picked[0] : `${picked.length} animations`} from ${characterStem(from)}`
    const ok = commit(s.path, label, (doc) => {
      if (mode === 'link') {
        const rel = relativeTo(s.path, from)
        const use = doc.use.filter((u) => u.file !== rel)
        use.push({ file: rel, map: {}, offsetScale: scale, ...(picked.length < names.length ? { only: picked } : {}) })
        return { ...doc, use }
      }
      let next = doc
      for (const n of picked) next = setAnimation(next, n, retargetAnimation(source.animations[n] as RigAnimation, {}, scale))
      return next
    })
    if (ok) {
      selectAnimation(s.path, picked[0]!)
      onClose()
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Copy animations from another character"
        description="Animations move parts by name, so they fit any character whose parts have the same names."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" icon={mode === 'link' ? Link2 : Copy} disabled={!source || !picked.length} onClick={apply}>
              {mode === 'link' ? 'Use them' : picked.length === 1 ? 'Copy 1 animation' : `Copy ${picked.length} animations`}
            </Button>
          </>
        }
      >
        {!others.length ? (
          <p className="text-sm text-fg-muted">There is no other layered character in this project yet.</p>
        ) : (
          <div className="flex flex-col gap-3 [--field-label-width:110px]">
            <Field label="From">
              <Select value={from} onValueChange={setFrom} options={others.map((p) => ({ value: p, label: `${characterStem(p)}  ·  ${p}` }))} />
            </Field>
            <Field label="How" hint={mode === 'link' ? 'Stays in sync: changes to the other character’s animations show here too.' : 'Copies become this character’s own, to change freely.'}>
              <SegmentedControl<'copy' | 'link'> value={mode} onValueChange={setMode} options={[{ value: 'copy', label: 'Copy' }, { value: 'link', label: 'Stay in sync' }]} />
            </Field>
            <Field label="Size" hint="Scales moves and reaches for a character of another size; turns stay the same.">
              <NumberField value={scale} min={0.05} max={20} step={0.05} precision={2} unit="×" onChange={setScale} />
            </Field>
            <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-line bg-raised p-2">
              {names.map((n) => (
                <Checkbox key={n} checked={picked.includes(n)} onCheckedChange={(on) => setPicked((p) => (on ? [...p, n] : p.filter((x) => x !== n)))} label={`${n}${s.doc.animations[n] ? ' (replaces yours)' : ''}`} />
              ))}
              {source && !names.length ? <p className="text-xs text-fg-subtle">That character has no animations.</p> : null}
            </div>
            {missing.length ? <p className="text-xs text-warning">This character has no {missing.slice(0, 6).join(', ')}{missing.length > 6 ? '…' : ''}; keys for those parts are ignored.</p> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

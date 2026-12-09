/**
 * "New layered character…": name, body type, frame size, facings, and what
 * to start from (one sprite split into parts automatically, a folder of
 * part images, or nothing). Also opened by "Turn this sprite into a layered
 * character…" with the sprite filled in.
 */
import { useEffect, useMemo, useState } from 'react'
import { Dog, Droplet, FolderOpen, Image as ImageIcon, PersonStanding, Sparkles, SquareDashed, Footprints, Bug } from 'lucide-react'
import { Button, Checkbox, Dialog, DialogContent, Field, Input, Popover, PopoverContent, PopoverTrigger, Select, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { AssetThumb } from '@/panels/sprites/AssetThumb'
import { isRigPath, type Vec2 } from '@shared/rig/format'
import { characterStore, openCharacterEditor, useNewCharacterDialog } from './character-store'

export { openNewCharacterDialog, useNewCharacterDialog } from './character-store'
import { RIG_EXAMPLES, type RigExample } from '@shared/rig/examples'
import { createCharacter, emptyRig, exampleToDoc, fileSlug, freeCharacterPath, readSprite, rigFromImages, splitToDoc, type BodyType, type Facings } from './split-flow'
import { partNameFromFile } from './model/paths'

type Start = 'sprite' | 'parts' | 'empty' | 'example'


const BODIES: { value: BodyType; label: string; icon: typeof PersonStanding; hint: string }[] = [
  { value: 'humanoid', label: 'Person', icon: PersonStanding, hint: 'Seen from the side: head, body, arms, legs' },
  { value: 'topdown', label: 'Top-down', icon: Footprints, hint: 'An RPG character seen from above, facing several ways' },
  { value: 'quadruped', label: 'Animal', icon: Dog, hint: 'Four legs and a tail, from the side' },
  { value: 'blob', label: 'Blob', icon: Droplet, hint: 'A slime or a ghost: a body that squashes and hops' },
]

/** A character name from a sprite file ("hero-standing.png" -> "Hero Standing"). */
export function spriteName(path: string): string {
  const stem = path.slice(path.lastIndexOf('/') + 1).replace(/.[^.]+$/, '')
  return stem.replace(/[-_.]+/g, ' ').trim().replace(/w/g, (c) => c.toUpperCase()) || 'Character'
}

/** A row of choices as small cards (an icon over a word), in a grid that fits the dialog's width. */
function ChoiceCards<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; options: { value: T; label: string; icon: typeof PersonStanding; hint: string }[]; label: string }) {
  return (
    <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.hint}
          onClick={() => onChange(o.value)}
          className={cn('flex min-w-0 flex-col items-center gap-1 rounded-md border px-1 py-2 text-xs transition-colors duration-100', value === o.value ? 'border-accent-line bg-accent-soft text-fg' : 'border-line bg-raised text-fg-muted hover:border-line-strong hover:text-fg')}
        >
          <o.icon size={18} strokeWidth={1.75} aria-hidden />
          <span className="max-w-full truncate">{o.label}</span>
        </button>
      ))}
    </div>
  )
}

const STARTS: { value: Start; label: string; icon: typeof PersonStanding; hint: string }[] = [
  { value: 'sprite', label: 'One sprite', icon: ImageIcon, hint: 'Split a finished sprite into parts automatically' },
  { value: 'parts', label: 'Part images', icon: FolderOpen, hint: 'A folder with one image per part (head.png, arm-front.png…)' },
  { value: 'empty', label: 'Empty', icon: SquareDashed, hint: 'Add parts yourself, or let the AI draw them' },
  { value: 'example', label: 'Example', icon: Bug, hint: 'A ready-made creature that moves by itself, to learn from or change' },
]

export function NewCharacterDialog() {
  const { open, sprite: initialSprite, folder: initialFolder } = useNewCharacterDialog()
  const files = useProjectStore((s) => s.files)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [name, setName] = useState('Hero')
  const [body, setBody] = useState<BodyType>('humanoid')
  const [facings, setFacings] = useState<Facings>('side')
  const [size, setSize] = useState(32)
  const [start, setStart] = useState<Start>('sprite')
  const [sprite, setSprite] = useState<string | null>(null)
  const [partsFolder, setPartsFolder] = useState<string>('')
  const [starter, setStarter] = useState(true)
  const [example, setExample] = useState<RigExample>('spider')
  const [busy, setBusy] = useState(false)

  const index = useMemo(() => getFileIndex(files), [files])
  const imageFolders = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of index.all) if (n.kind === 'file' && /\.png$/i.test(n.path)) {
      const folder = n.path.slice(0, n.path.lastIndexOf('/'))
      counts.set(folder, (counts.get(folder) ?? 0) + 1)
    }
    return [...counts].filter(([, c]) => c >= 2 && c <= 64).map(([f, c]) => ({ value: f, label: `${f} (${c} images)` })).sort((a, b) => a.value.localeCompare(b.value))
  }, [index])

  useEffect(() => {
    if (!open) return
    setSprite(initialSprite)
    setStart(initialSprite ? 'sprite' : 'sprite')
    if (initialSprite) setName(spriteName(initialSprite))
    setBusy(false)
  }, [open, initialSprite])
  useEffect(() => setFacings(body === 'topdown' ? 'four' : 'side'), [body])

  const close = () => useNewCharacterDialog.getState().set({ open: false, sprite: null, onCreated: null })
  const saveFolder = initialFolder ?? (sprite ? sprite.slice(0, sprite.lastIndexOf('/')) : 'assets/characters')
  const splitTemplate = body === 'quadruped' ? 'quadruped' : body === 'blob' ? 'blob' : 'humanoid'
  // The file it will really be saved as (a free name: "snake-2" when "snake" is taken).
  const plainPath = `${saveFolder || 'assets/characters'}/${fileSlug(name)}.rig.json`
  const [savedAs, setSavedAs] = useState(plainPath)
  useEffect(() => {
    if (!open) return
    setSavedAs(plainPath)
    let live = true
    void freeCharacterPath(saveFolder || 'assets/characters', name.trim() || 'character').then(
      (path) => live && setSavedAs(path),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [open, plainPath, saveFolder, name, files])
  const canCreate = !!name.trim() && !busy && (start !== 'sprite' || !!sprite) && (start !== 'parts' || !!partsFolder)

  const createIt = async () => {
    if (!canCreate) return
    setBusy(true)
    try {
      const path = await freeCharacterPath(saveFolder || 'assets/characters', name)
      if (start === 'example') {
        const doc = await exampleToDoc(path, example, name.trim())
        if (await createCharacter(path, doc)) {
          useNewCharacterDialog.getState().onCreated?.(path)
          characterStore.getState().setMode('animate')
          openCharacterEditor(path)
          close()
        }
      } else if (start === 'empty') {
        if (await createCharacter(path, emptyRig(name.trim(), [size, size], facings))) {
          useNewCharacterDialog.getState().onCreated?.(path)
          characterStore.getState().setMode('rest')
          openCharacterEditor(path)
          close()
        }
      } else if (start === 'parts') {
        const images = index.all.filter((n) => n.kind === 'file' && /\.png$/i.test(n.path) && n.path.slice(0, n.path.lastIndexOf('/')) === partsFolder).map((n) => n.path)
        const sizes: Record<string, Vec2> = {}
        for (const image of images) {
          try {
            const px = await readSprite(image)
            sizes[partNameFromFile(image)] = [px.width, px.height]
          } catch {
            /* unreadable images get a default size */
          }
        }
        let doc = rigFromImages(path, name.trim(), [size, size], images, sizes)
        const views = emptyRig(name, [size, size], facings)
        doc = { ...doc, ...(views.views ? { views: views.views, defaultView: views.defaultView } : {}) }
        if (await createCharacter(path, doc)) {
          useNewCharacterDialog.getState().onCreated?.(path)
          characterStore.getState().setMode('rest')
          openCharacterEditor(path)
          toast.info('Drag the parts into place', { description: 'In the rest pose, drag each part where it belongs and its yellow joint dot to where it bends. Then animate.', duration: 9000 })
          close()
        }
      } else if (sprite) {
        const pixels = await readSprite(sprite)
        const { doc, split } = await splitToDoc(pixels, sprite, path, { template: splitTemplate, name: name.trim(), starter, facings: facings === 'side' ? undefined : facings })
        if (await createCharacter(path, doc)) {
          useNewCharacterDialog.getState().onCreated?.(path)
          openCharacterEditor(path, { review: { image: sprite } })
          const invented = split.parts.reduce((n, p) => n + p.filled, 0)
          toast.success(`Split into ${split.parts.length} parts`, { description: invented ? `${invented} hidden pixels were filled in; they are striped on the stage.` : 'Check the joints (yellow dots) in the rest pose.' })
          close()
        }
      }
    } catch (err) {
      toast.error('Could not make the character', { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent
        title="New layered character"
        description="Drawn once as parts, animated by posing them: new animations need no redrawing."
        size="md"
        footer={
          <>
            <Button
              variant="ghost"
              icon={Sparkles}
              className="mr-auto"
              onClick={() => {
                close()
                draftAgentRequest(`Create a layered character "${name.trim() || 'Hero'}" (${BODIES.find((b) => b.value === body)!.hint.toLowerCase()}), about ${size}×${size} pixels${facings !== 'side' ? `, facing ${facings === 'four' ? '4 directions' : facings === 'eight' ? '8 directions' : 'the 4 isometric diagonals'}` : ''}: draw its parts as PNGs in ${saveFolder || 'assets/characters'}, make it with create_character with starter motions, and check it with view_character.\nWhat it looks like: `)
              }}
            >
              Ask AI to draw it
            </Button>
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} disabled={!canCreate} onClick={() => void createIt()} data-testid="create-character">
              Create
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 [--field-label-width:96px]">
          <Field label="Name">
            <Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-label="Character name" />
          </Field>
          {start !== 'example' ? (
          <>
          <Field label="Body" alignTop>
            <ChoiceCards value={body} onChange={setBody} options={BODIES} label="Body type" />
          </Field>
          <Field label="Directions" hint={facings === 'side' ? 'Faces right; the game mirrors it to face left' : 'Some directions are drawn by mirroring others'}>
            <Select
              value={facings}
              onValueChange={(v) => setFacings(v as Facings)}
              options={[
                { value: 'side', label: 'Side view (one facing)' },
                { value: 'four', label: '4 directions' },
                { value: 'eight', label: '8 directions' },
                { value: 'iso', label: 'Isometric (4 diagonals)' },
              ]}
            />
          </Field>
          </>
          ) : null}
          <Field label="Start from" alignTop>
            <ChoiceCards value={start} onChange={setStart} options={STARTS} label="Start from" />
          </Field>
          {start === 'sprite' ? (
            <>
              <Field label="Sprite" hint="One frame of the character standing, with a clear outline works best">
                <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                  <PopoverTrigger asChild>
                    <button type="button" className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-raised px-2 text-left text-sm text-fg-muted hover:border-line-strong" data-testid="pick-sprite">
                      {sprite ? <AssetThumb path={sprite} box={22} /> : <ImageIcon size={14} aria-hidden />}
                      <span className="min-w-0 flex-1 truncate">{sprite ?? 'Pick an image…'}</span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-80 p-0">
                    <ImagePicker value={sprite} sheets={false} aria-label="Sprite to split" onPick={(p) => {
                        if (!p || isRigPath(p)) return
                        setSprite(p)
                        setPickerOpen(false)
                      }}
                    />
                  </PopoverContent>
                </Popover>
              </Field>
              <Field label="Animations">
                <Checkbox checked={starter} onCheckedChange={(v) => setStarter(v === true)} label="Add starter motions fitted to it (walk, run, attack…)" />
              </Field>
            </>
          ) : start === 'example' ? (
            <Field label="Example" hint={RIG_EXAMPLES[example].hint}>
              <Select
                value={example}
                onValueChange={(v) => {
                  if (name === RIG_EXAMPLES[example].label || name === 'Hero') setName(RIG_EXAMPLES[v as RigExample].label)
                  setExample(v as RigExample)
                }}
                options={(Object.keys(RIG_EXAMPLES) as RigExample[]).map((id) => ({ value: id, label: `${RIG_EXAMPLES[id].label}: ${RIG_EXAMPLES[id].hint.split(';')[1]?.trim() ?? RIG_EXAMPLES[id].hint}` }))}
              />
            </Field>
          ) : start === 'parts' ? (
            <Field label="Images in" hint="Each image becomes a part named after its file; you drag them into place">
              <Select value={partsFolder} onValueChange={setPartsFolder} placeholder={imageFolders.length ? 'Pick a folder' : 'No folder with part images yet'} options={imageFolders} />
            </Field>
          ) : (
            <Field label="Frame size" hint="Size of every frame of the character, in pixels">
              <Select value={String(size)} onValueChange={(v) => setSize(Number(v))} options={[16, 24, 32, 48, 64, 96, 128].map((n) => ({ value: String(n), label: `${n} × ${n}` }))} />
            </Field>
          )}
          <p className="truncate text-xs text-fg-subtle" title={savedAs}>Saved as {savedAs}</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

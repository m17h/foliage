/** Project-wide art direction. Preview and compare the draft without touching
 * the world, existing drawings, the saved guide or the next AI prompt. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Brush, FileDiff, ScanSearch } from 'lucide-react'
import {
  GUIDE_FIELDS, GUIDE_LIMIT, changedGuideFields, checkPixelStyle, mergeGuide, worldColors,
  type ArtGuide, type GuideKey,
} from '@shared/art-guide'
import { BUILTIN_STYLES, builtinStyle } from '@shared/pixel/styles'
import { builtinPalette } from '@shared/pixel/palettes'
import { flattenFrame } from '@shared/pixel/compose'
import type { PixelDoc } from '@shared/pixel/format'
import { openPixelDoc, usePixelStore } from '@/store/pixel'
import { Badge, Button, Dialog, DialogContent, Input, Select, Spinner, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@/components/ui'
import { loadDirection, saveDirection, useDirectionDialog, type SavedDirection } from './direction'
import { paletteStore } from './store'

const styles = [
  { value: 'unset', label: 'Choose for each picture' },
  ...BUILTIN_STYLES.map((s) => ({ value: s.name, label: s.description.split(':')[0]! })),
]

function fieldName(key: GuideKey) {
  return key === 'style' ? 'Pixel style' : GUIDE_FIELDS.find((f) => f.key === key)!.label
}

function display(key: GuideKey, value?: string) {
  if (!value) return 'No preference'
  return key === 'style' ? styles.find((s) => s.value === value)?.label : value
}

function Swatches({ colors }: { colors: Record<string, string> }) {
  return (
    <div className="mt-1 flex overflow-hidden rounded border border-line">
      {Object.entries(colors).map(([name, hex]) => (
        <span key={name} className="h-4 min-w-0 flex-1" style={{ backgroundColor: hex }} title={name + ' · ' + hex} />
      ))}
    </div>
  )
}

function PixelCheck({ guide }: { guide: ArtGuide }) {
  const paths = usePixelStore((s) => s.paths)
  const [choice, setChoice] = useState('')
  const path = paths.includes(choice) ? choice : paths[0]
  const doc = usePixelStore((s) => path && s.files[path]?.doc)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!path || doc) return
    let live = true
    setError('')
    void openPixelDoc(path).catch((err: unknown) => {
      if (live) setError(err instanceof Error ? err.message : String(err))
    })
    return () => { live = false }
  }, [path, doc])
  if (!path) return <p className="text-sm text-fg-muted">Create a picture in Pixel Studio, then come back to compare it with the guide.</p>
  return (
    <div className="flex flex-col gap-3">
      <Select aria-label="Picture to check" value={path} onValueChange={setChoice} options={paths.map((p) => ({ value: p, label: p }))} />
      {doc ? <Picture key={path} doc={doc} guide={guide} /> : error ? <p role="alert">{error}</p> : <Spinner label="Opening picture" />}
      <p className="text-xs text-fg-muted">Compare these notes by eye. Checking a picture keeps its original colors and settings.</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {GUIDE_FIELDS.map(({ key, label }) => guide[key] && (
          <div className="contents" key={key}><dt className="text-fg-muted">{label}</dt><dd className="break-words">{guide[key]}</dd></div>
        ))}
      </dl>
    </div>
  )
}

function Picture({ doc, guide }: { doc: PixelDoc; guide: ArtGuide }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const image = flattenFrame(doc, 0)
    canvas.current?.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
  }, [doc])
  return (
    <div className="ui-swap flex items-center gap-4" data-testid="direction-check">
      <div className="sprite-checker flex h-40 w-40 shrink-0 flex-col rounded-md border border-line p-3">
        <canvas ref={canvas} className="h-full w-full object-contain [image-rendering:pixelated]" aria-label="First frame" width={doc.width} height={doc.height} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-xs">
        <p className="font-medium">{doc.width} × {doc.height} px · First frame</p>
        {guide.style ? checkPixelStyle(doc, guide).map((check) => (
          <div key={check.label} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant={check.match ? 'success' : 'warning'}>{check.label} {check.match ? 'matches' : 'differs'}</Badge>
            <span className="text-fg-muted">{check.detail}</span>
          </div>
        )) : <p className="text-fg-muted">Choose a pixel style in the guide to check colors, light and scale.</p>}
      </div>
    </div>
  )
}

function GuideForm({ guide, update }: { guide: ArtGuide; update: (field: GuideKey, value: string | undefined) => void }) {
  const saved = paletteStore((s) => s.saved)
  const colors = useMemo(() => saved && worldColors(saved), [saved])
  const style = guide.style && builtinStyle(guide.style)
  const palette = style && typeof style.palette === 'string' && builtinPalette(style.palette)
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-line bg-app p-3">
        <div className="flex items-center gap-4">
          <span className="text-sm font-medium">New pixel art</span>
          <Select aria-label="Default pixel style" size="md" className="flex-1" value={guide.style ?? 'unset'} options={styles}
            onValueChange={(value) => update('style', value === 'unset' ? undefined : value)} />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-4 text-xs text-fg-muted">
          <div>
            <span>Picture colors{palette && ' · ' + palette.name}</span>
            {palette ? <Swatches colors={Object.fromEntries(palette.colors.map((p) => [p.name, p.color]))} /> : <p className="mt-1">Set when you create a picture</p>}
          </div>
          <div>
            <span>World colors · View → Game palette</span>
            {colors ? <Swatches colors={colors} /> : <p className="mt-1">Original kit colors</p>}
          </div>
        </div>
        {style && <div key={style.name} className="ui-swap mt-2 text-xs text-fg-muted">{style.sizes.character.join(' × ')} px characters · {style.pixelsPerUnit} px/unit · {style.rules[0]}</div>}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        {GUIDE_FIELDS.map(({ key, label, hint }) => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-sm">
            {label}
            <Input size="md" aria-label={label} data-testid={'direction-' + key} value={guide[key] ?? ''} maxLength={GUIDE_LIMIT}
              placeholder={hint} onChange={(e) => update(key, e.target.value || undefined)} />
          </label>
        ))}
      </div>
      <p className="text-xs text-fg-muted">Your AI gets these notes and world colors with each new request. Leave any field blank to let it choose. Existing pictures and scenes stay as they are.</p>
    </div>
  )
}

export default function ArtDirectionDialog() {
  const [saved, setSaved] = useState<SavedDirection>()
  const [draft, setDraft] = useState<ArtGuide>({})
  const [tab, setTab] = useState('guide')
  const [conflicts, setConflicts] = useState<GuideKey[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => useDirectionDialog.setState({ open: false })
  useEffect(() => {
    let live = true
    void loadDirection().then((initial) => {
      if (!live) return
      setSaved(initial)
      setDraft(initial.guide)
    }, (err) => { if (live) setError(err instanceof Error ? err.message : String(err)) })
    return () => { live = false }
  }, [])
  const clean = useMemo(() => Object.fromEntries(Object.entries(draft).flatMap(([key, value]) => value?.trim() ? [[key, value.trim()]] : [])) as ArtGuide, [draft])
  const changed = saved ? changedGuideFields(saved.guide, clean) : []
  const update = (key: GuideKey, value?: string) => setDraft((old) => ({ ...old, [key]: value }))
  const resolve = (key: GuideKey, mine: boolean) => {
    if (!mine) update(key, saved?.guide[key])
    setConflicts((all) => all.filter((k) => k !== key))
  }
  const save = async () => {
    if (!saved || busy || conflicts.length) return
    setBusy(true)
    setError('')
    try {
      const current = await loadDirection()
      if (saved.project !== current.project) throw new Error('The project changed. Open Art direction again.')
      const merged = mergeGuide(saved.guide, clean, current.guide)
      if (merged.conflicts.length) {
        setSaved(current)
        setDraft(merged.guide)
        setConflicts(merged.conflicts)
        setTab('changes')
        return
      }
      if (changedGuideFields(current.guide, merged.guide).length) await saveDirection(current, merged.guide)
      close()
      toast.success('Art direction saved')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) close() }}>
      <DialogContent size="lg" title="Art direction" data-testid="art-direction"
        description="Set a common style for this game. You can still choose a different look for any new picture."
        footer={<>
          {conflicts.length > 0 && <span className="mr-auto text-xs text-warning">Choose which edits to keep before saving.</span>}
          <Button onClick={close} disabled={busy}>{saved ? 'Cancel' : 'Close'}</Button>
          <Button variant="primary" disabled={!changed.length || !!conflicts.length} loading={busy} onClick={() => void save()} data-testid="direction-save">Save</Button>
        </>}>
        {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
        {!saved ? !error && <Spinner label="Reading art direction" /> : (
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="mb-3">
              <TabsTrigger value="guide" icon={Brush} disabled={!!conflicts.length}>Guide</TabsTrigger>
              <TabsTrigger value="check" icon={ScanSearch} disabled={!!conflicts.length}>Check art</TabsTrigger>
              <TabsTrigger value="changes" icon={FileDiff} count={changed.length}>Changes</TabsTrigger>
            </TabsList>
            <TabsContent value="guide"><GuideForm guide={draft} update={update} /></TabsContent>
            <TabsContent value="check"><PixelCheck guide={clean} /></TabsContent>
            <TabsContent value="changes" className="flex flex-col gap-2 text-sm">
              {!changed.length && <p className="text-fg-muted">Your guide matches the saved version.</p>}
              {changed.map((key) => {
                const conflict = conflicts.includes(key)
                return (
                  <div key={key} data-guide-change={key} className="rounded-md border border-line bg-app p-3">
                    <div className="mb-2 flex items-center gap-2 font-medium">{fieldName(key)}{conflict && <Badge variant="warning">Changed elsewhere</Badge>}</div>
                    <div className="grid grid-cols-2 gap-4">
                      {(['Saved', 'Draft'] as const).map((label) => (
                        <div key={label} className="flex min-w-0 flex-col items-start gap-1 break-words">
                          <span className="text-xs text-fg-muted">{label}</span>
                          <p className="max-w-full">{display(key, label === 'Saved' ? saved.guide[key] : clean[key])}</p>
                          {conflict && <Button size="sm" onClick={() => resolve(key, label === 'Draft')}>Keep {label.toLowerCase()}</Button>}
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}

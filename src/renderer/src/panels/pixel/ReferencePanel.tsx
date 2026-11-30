/**
 * Reference images kept with the document (never exported): add one from
 * Assets, by dropping a file from the file manager or by pasting, trace
 * over it under the art or keep it beside the canvas, and see the same
 * comparison the AI works from (the art, the reference, where they differ,
 * a score and the regions that differ most).
 */
import { useState } from 'react'
import { byUser } from '@/engine-rpc/origin'
import type { DragEvent } from 'react'
import { Eye, EyeOff, Image as ImageIcon, ImagePlus, ScanEye, Trash2, WandSparkles } from 'lucide-react'
import { resolveDocRelative } from '@shared/pixel/compose'
import { Button, IconButton, Popover, PopoverContent, PopoverTrigger, Section, SegmentedControl, Slider, Spinner, Tooltip, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { projectFileUrl } from '@/lib/project-files'
import { handOff as draftAgentRequest } from './handoff'
import { pixelHandlers } from '@/engine-rpc/pixel-handlers'
import { file as pixelFile, usePixelStore } from '@/store/pixel'
import { droppedPaths, importPaths, isFileManagerDrag } from '../assets/import'
import { ImagePicker } from '../sprites/ImagePicker'
import { activeFrame, userApply } from './actions'
import { currentTarget, useDocField } from './hooks'
import { quickRequestText, requestScope } from './requests'
import { addReferenceImage } from './references'
import { ReferencePixelArt, useReferencePixelArtNotice } from './ReferencePixelArt'
import { useStudioContext } from './studio-context'
import { useStudio } from './studio-store'

interface Comparison {
  image: string
  score: number
  regions: { rank: number; rect: { x: number; y: number; w: number; h: number }; message: string }[]
}

const IMAGE = /\.(png|jpe?g|webp|gif)$/i

/** Imports dropped files next to the document (in "references/") and adds the images as references. */
export async function dropReferences(path: string, data: DataTransfer | null): Promise<void> {
  const folder = path.split('/').slice(0, -1).join('/')
  const imported = await importPaths(droppedPaths(data), `${folder ? `${folder}/` : ''}references`)
  for (const file of imported.filter((p) => IMAGE.test(p))) await addReferenceImage(path, file)
}

export function ReferencePanel({ path }: { path: string }) {
  const references = useDocField(path, (d) => d.references) ?? []
  const view = useStudio((s) => s.view)
  const patchView = useStudio((s) => s.patchView)
  const { setFindings } = useStudioContext()
  useReferencePixelArtNotice(path)
  const frame = usePixelStore((s) => s.views[path]?.frame ?? 0)
  const [picking, setPicking] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [comparison, setComparison] = useState<Comparison | null>(null)

  const compare = async () => {
    const doc = pixelFile(path)?.doc
    const ref = references[references.length - 1]
    if (!doc || !ref) return
    const image = resolveDocRelative(path, ref.image)
    if (!image) return
    setBusy(true)
    try {
      const result = await pixelHandlers['pixel.reference'](byUser({ image, doc: path, action: 'score', frame: activeFrame(path, doc) }))
      const data = result.data as { score: number; regions: Comparison['regions'] } | undefined
      if (result.image && data) setComparison({ image: `data:${result.image.mimeType};base64,${result.image.base64}`, score: data.score, regions: data.regions })
    } catch (err) {
      toast.error('Couldn’t compare with the reference', { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const onDrop = (e: DragEvent) => {
    if (!isFileManagerDrag(e.dataTransfer)) return
    e.preventDefault()
    setDropping(false)
    void dropReferences(path, e.dataTransfer)
  }

  return (
    <Section title="Reference" icon={ImageIcon} storageKey="pixel.reference" defaultOpen={references.length > 0} contentClassName="flex flex-col gap-2 px-3 pb-3">
      <div
        onDragOver={(e) => {
          if (!isFileManagerDrag(e.dataTransfer)) return
          e.preventDefault()
          setDropping(true)
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={onDrop}
        className={cn('flex flex-col gap-1.5 rounded-md', dropping && 'ring-2 ring-accent')}
      >
        {references.length ? (
          <ul className="flex flex-col gap-1">
            {references.map((r) => {
              const file = resolveDocRelative(path, r.image)
              return (
                <li key={r.id} className="flex items-center gap-2 rounded-md border border-line bg-raised p-1">
                  {file ? <img src={projectFileUrl(file)} alt="" className="size-9 shrink-0 rounded-sm bg-app object-contain" /> : <span className="size-9 shrink-0 rounded-sm bg-app" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs text-fg">{r.image.split('/').pop()}</p>
                    <p className="text-2xs text-fg-subtle">{r.frame === null ? 'All frames' : `Frame ${r.frame}`}</p>
                  </div>
                  <IconButton label={r.visible ? 'Hide the reference' : 'Show the reference'} icon={r.visible ? Eye : EyeOff} onClick={() => userApply(path, [{ op: 'updateReference', id: r.id, visible: !r.visible }], r.visible ? 'Hide reference' : 'Show reference')} />
                  <IconButton label="Remove the reference (the image file stays)" icon={Trash2} onClick={() => userApply(path, [{ op: 'removeReference', id: r.id }], 'Remove reference')} />
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-2xs leading-4 text-fg-subtle">A picture to draw from: a sketch, a painting, an AI picture. Drop it here, paste it (Mod+V), or pick one from the project. It is never part of the sprite.</p>
        )}
        <Popover open={picking} onOpenChange={setPicking}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="secondary" icon={ImagePlus}>
              Add a reference…
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" side="left" className="w-72 p-0">
            <ImagePicker
              value={null}
              sheets={false}
              aria-label="Reference image"
              onPick={(image) => {
                setPicking(false)
                if (image) void addReferenceImage(path, image)
              }}
            />
          </PopoverContent>
        </Popover>
      </div>
      {references.length ? (
        <>
          <ReferencePixelArt path={path} />
          <SegmentedControl
            size="sm"
            fullWidth
            aria-label="Show the reference"
            value={view.reference}
            onValueChange={(reference) => patchView({ reference })}
            options={[
              { value: 'under', label: 'Trace over', tooltip: 'Under the art, see-through, to draw over it' },
              { value: 'beside', label: 'Beside', tooltip: 'Next to the canvas' },
              { value: 'off', label: 'Hidden', tooltip: 'Hide it while drawing' },
            ]}
          />
          {view.reference === 'under' ? (
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-2xs text-fg-subtle">See-through</span>
              <Slider value={view.referenceOpacity} min={0.05} max={1} step={0.05} onChange={(referenceOpacity) => patchView({ referenceOpacity })} />
            </div>
          ) : null}
          <div className="flex gap-1">
            <Tooltip content="Compare the art with the reference the way the AI does: score, and where they differ most">
              <Button size="sm" variant="secondary" icon={ScanEye} loading={busy} onClick={() => void compare()}>
                Compare
              </Button>
            </Tooltip>
            <Tooltip content="Fills the chat with a request to redraw from the reference; you send it">
              <Button
                size="sm"
                variant="accent"
                icon={WandSparkles}
                onClick={() => {
                  const target = currentTarget(path)
                  if (target) draftAgentRequest(quickRequestText('redraw-reference', target, { reference: references[references.length - 1]?.image ?? null }), requestScope(target))
                }}
              >
                Redraw from it
              </Button>
            </Tooltip>
          </div>
          {busy && !comparison ? <Spinner size={12} label="Comparing" /> : null}
          {comparison ? (
            <div className="flex flex-col gap-1.5 rounded-md border border-line bg-raised p-2">
              <div className="flex items-baseline gap-2">
                <span className="text-md font-semibold text-fg tabular">{Math.round(comparison.score)}</span>
                <span className="text-xs text-fg-subtle">/ 100 match{frame !== undefined ? ` · frame ${frame}` : ''}</span>
              </div>
              <a href={comparison.image} target="_blank" rel="noreferrer" title="Open larger">
                <img src={comparison.image} alt="The art, the reference and their difference side by side" className="pixel-crisp w-full rounded-sm" />
              </a>
              {comparison.regions.length ? (
                <ol className="flex flex-col gap-0.5">
                  {comparison.regions.slice(0, 4).map((g) => (
                    <li key={g.rank}>
                      <button
                        type="button"
                        className="w-full rounded-sm px-1 py-0.5 text-left text-2xs leading-4 text-fg-muted hover:bg-hover hover:text-fg"
                        onClick={() => setFindings([[Math.floor(g.rect.x + g.rect.w / 2), Math.floor(g.rect.y + g.rect.h / 2)]])}
                      >
                        <span className="mr-1 font-semibold text-warning">{g.rank}</span>
                        {g.message}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-2xs text-fg-subtle">No area differs noticeably.</p>
              )}
            </div>
          ) : null}
        </>
      ) : null}
    </Section>
  )
}

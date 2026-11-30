/**
 * In the Reference section: when the reference is pixel art drawn big (an
 * AI "pixel art" picture), says so and offers to make it the drawing: the
 * real pixels, 1:1, with the doubtful ones ringed on the canvas.
 */
import { useEffect, useRef, useState } from 'react'
import { Grid3x3 } from 'lucide-react'
import { resolveDocRelative } from '@shared/pixel/compose'
import type { PixelArtRecovery } from '@shared/pixel/reference'
import { recoverPixelArtAsync } from '@/store/pixel-grid'
import { toHex } from '@shared/pixel/color'
import { buildPaletteModel } from '@shared/pixel/palette-model'
import { extractPalette } from '@shared/pixel/quantize'
import type { RgbaImage } from '@shared/pixel/png'
import { Button, toast } from '@/components/ui'
import { byUser } from '@/engine-rpc/origin'
import { pixelHandlers } from '@/engine-rpc/pixel-handlers'
import { loadProjectImage } from '@/store/pixel-images'
import { file as pixelFile } from '@/store/pixel'
import { friendlyError, userApply } from './actions'
import { activeFrame, activeLayerId } from './doc-view'
import { useDocField } from './hooks'
import { askPixelArt } from './PixelArtDialog'
import { useStudioContext } from './studio-context'

/** What each reference image turned out to be (the check takes a moment on big images). */
const seen = new Map<string, Promise<{ image: RgbaImage; recovery: PixelArtRecovery | null }>>()

function inspect(imagePath: string) {
  let found = seen.get(imagePath)
  if (!found) {
    found = loadProjectImage(imagePath).then(
      async (image) => ({ image, recovery: image.width > 32 || image.height > 32 ? await recoverPixelArtAsync(image) : null }),
    )
    seen.set(imagePath, found)
    found.catch(() => seen.delete(imagePath))
  }
  return found
}

type Found = { image: RgbaImage; recovery: PixelArtRecovery | null }

/** Shows the dialog, then draws the chosen sprite into the document (resizing the canvas when asked) and rings its doubtful pixels. */
async function makeSprite(path: string, imagePath: string, found: Found, setFindings: (points: [number, number][]) => void): Promise<void> {
  const doc = pixelFile(path)?.doc
  if (!doc || !found.recovery) return
  const choice = await askPixelArt({ imagePath, image: found.image, recovery: Promise.resolve(found.recovery), mode: 'reference', canvas: { width: doc.width, height: doc.height } })
  if (!choice || choice.kind !== 'sprite') return
  try {
    if (choice.resizeCanvas) userApply(path, [{ op: 'resize', ...choice.resizeCanvas, anchor: 'bottom' }], 'Fit the canvas to the sprite')
    // Nothing drawn yet: the sprite keeps its own colors (a starting palette would repaint it).
    const blank = Object.values(doc.cels).every((frames) => frames.every((cel) => !cel || !cel.some((v) => v)))
    if (blank) {
      const colors = extractPalette(choice.recovery.image, Math.min(64, Math.max(16, choice.recovery.colors)))
      const ramps = buildPaletteModel(colors).ramps.filter((r) => r.length > 1).map((r, i) => ({ name: `ramp${i + 1}`, colors: r }))
      userApply(path, [{ op: 'setPalette', palette: colors.map((c, i) => ({ name: `c${i + 1}`, color: toHex(c) })), ramps }], 'Use the sprite’s colors')
    }
    const now = pixelFile(path)!.doc!
    const frame = activeFrame(path, now)
    // Into the active layer when it is empty on this frame; else a layer of its own (nothing drawn is replaced).
    const layerId = activeLayerId(path, now)
    const cel = now.cels[layerId]?.[frame]
    const empty = !cel || !cel.some((v) => v)
    const layer = empty ? now.layers.find((l) => l.id === layerId)!.name : 'Sprite'
    const result = await pixelHandlers['pixel.reference'](byUser({ image: imagePath, doc: path, action: 'start', frame, layer, pixelSize: choice.pixelSize, removeBackground: choice.removeBackground }))
    const data = result.data as { doubtful?: [number, number][] } | undefined
    const all = data?.doubtful ?? []
    // The most doubtful first; a few dozen rings is what a person can go through.
    const doubtful = all.slice(0, 30)
    setFindings(doubtful)
    toast.info(`Drew the ${choice.recovery.image.width} × ${choice.recovery.image.height} sprite${empty ? '' : ' on a new layer, “Sprite”'}`, {
      description: doubtful.length
        ? `${doubtful.length} pixel${doubtful.length === 1 ? '' : 's'} worth a second look ${doubtful.length === 1 ? 'is' : 'are'} ringed${all.length > doubtful.length ? ` (the most doubtful of ${all.length})` : ''}: check ${doubtful.length === 1 ? 'it' : 'them'}, or ask the AI to fix just those. Undo takes it back.`
        : 'Every pixel came out clean. Undo takes it back.',
    })
  } catch (err) {
    toast.error('Couldn’t make the sprite', { description: friendlyError(err) })
  }
}

/** The document's newest reference and what it turned out to be (null while checking, or without one). */
function useFound(path: string): { imagePath: string | null; found: Found | null } {
  const references = useDocField(path, (d) => d.references) ?? []
  const ref = references[references.length - 1]
  const imagePath = ref ? resolveDocRelative(path, ref.image) : null
  const [found, setFound] = useState<Found | null>(null)
  useEffect(() => {
    setFound(null)
    if (!imagePath) return
    let live = true
    inspect(imagePath).then((f) => live && setFound(f)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [imagePath])
  return { imagePath, found }
}

/**
 * Says so once when a reference added while the studio is open turns out to
 * be pixel art drawn big (the Reference section may be closed), with the
 * way to make it the drawing.
 */
export function useReferencePixelArtNotice(path: string): void {
  const { imagePath, found } = useFound(path)
  const { setFindings } = useStudioContext()
  const first = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (first.current === undefined) {
      // References the document already had are not news.
      first.current = imagePath
      return
    }
    if (!imagePath || imagePath === first.current || !found?.recovery || noticed.has(`${path}|${imagePath}`)) return
    noticed.add(`${path}|${imagePath}`)
    toast.info('This reference looks like pixel art drawn big', {
      description: `It is a ${found.recovery.image.width} × ${found.recovery.image.height} sprite drawn about ${Math.round(found.recovery.grid.cellW)} times bigger. Make it the drawing, pixel for pixel?`,
      action: { label: 'Make it a real sprite…', onClick: () => void makeSprite(path, imagePath, found, setFindings) },
      duration: 15000,
    })
  }, [path, imagePath, found, setFindings])
}

const noticed = new Set<string>()

export function ReferencePixelArt({ path }: { path: string }) {
  const { imagePath, found } = useFound(path)
  const { setFindings } = useStudioContext()
  const [busy, setBusy] = useState(false)
  if (!imagePath || !found?.recovery) return null
  const { recovery } = found
  const make = async () => {
    setBusy(true)
    try {
      await makeSprite(path, imagePath, found, setFindings)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-accent/40 bg-accent/5 p-2" data-testid="reference-pixel-art">
      <p className="text-2xs leading-4 text-fg">
        {`This looks like pixel art drawn big: a ${recovery.image.width} × ${recovery.image.height} sprite, each pixel about ${Math.round(recovery.grid.cellW)} picture pixels wide.`}
      </p>
      <Button size="sm" variant="secondary" icon={Grid3x3} loading={busy} onClick={() => void make()}>
        Make it a real sprite…
      </Button>
    </div>
  )
}

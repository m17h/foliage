/**
 * The Particles section's Picture and Palette rows.
 *
 * Picture: the engine's pictures (shapes, and its own pixel art: `builtin:sparkle`; "Edit a copy" makes one editable), the part's own picture (a pixel art
 * document or an image of the project), "Your own picture…" (choose one) and
 * "Draw your own…" (a small pixel art document started from what the part
 * looks like now, opened in Pixel Studio; Back returns to the effect, which
 * follows every stroke as the document saves).
 *
 * Palette: moves the whole effect onto a built-in palette or a project's
 * (a pixel art document's or a pixel style's), one undo step.
 */
import { useMemo, useState } from 'react'
import { Brush } from 'lucide-react'
import { isBuiltinEffect, PARTICLE_SHAPES, type EffectDoc, type Emitter } from '@shared/effects/format'
import { BUILTIN_PALETTE_NAMES, isPaletteFile } from '@shared/effects/picture'
import { BUILTIN_PICTURES, builtinPicture, builtinPictureDoc, isBuiltinPicture } from '@shared/effects/builtin-pictures'
import type { FileNode } from '@shared/project'
import { IconButton, Popover, PopoverAnchor, PopoverContent, Select, toast, type SelectOptionEntry } from '@/components/ui'
import { useProjectStore, projectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { createPixelDocFile } from '@/store/pixel'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { shellStore } from '@/shell/shell-store'
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { getFileIndex } from '@/panels/assets/file-index'
import { scenePixelsPerUnit } from '@/world/placed-art'
import type { EffectGesture } from './effect-files'
import { picturePath, pictureSide, startingPicture, effectPaletteColors } from './draw-picture'
import { editorPictures } from './pictures'
import { effectStyleNow, useProjectEffectStyle } from './effect-style'
import type { PaletteChoice, ParticleField } from './particle-fields'

const OWN = '\u0000own'
const DRAW = '\u0000draw'
const NONE = '\u0000none'

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
/** "coin" for a pixel art document, "runes.png" for an image. */
const pictureName = (path: string) => builtinPicture(path)?.label ?? basename(path).replace(/\.pixel\.json$/i, '')
const BUILTIN_OPTIONS = BUILTIN_PICTURES.map((p) => ({ value: `builtin:${p.name}`, label: p.label }))
const isShape = (value: string) => (PARTICLE_SHAPES as readonly string[]).includes(value)
/** Pixel Studio's Back goes where the picture was chosen: the workbench, or the world. */
const returnTo = () => (shellStore.getState().screen === 'effect' ? { screen: 'effect' as const, label: 'the effect workbench' } : { screen: 'world' as const, label: 'the effect' })

function allPaths(nodes: readonly FileNode[], out = new Set<string>()): Set<string> {
  for (const node of nodes) {
    out.add(node.path.replaceAll('\\', '/'))
    if (node.children) allPaths(node.children, out)
  }
  return out
}

export function PictureControl({
  field,
  value,
  gesture,
  doc,
  emitter,
  effect,
}: {
  field: ParticleField
  value: string
  gesture: EffectGesture<unknown>
  doc: EffectDoc
  emitter: Emitter
  /** The effect's file (or built-in) at the moment. */
  effect: string
}) {
  const [choosing, setChoosing] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const own = !isShape(value)
  const builtin = isBuiltinPicture(value)
  const c = field.control as Extract<ParticleField['control'], { kind: 'picture' }>
  const options = useMemo<SelectOptionEntry[]>(
    () => [
      ...(own && !builtin ? [{ group: 'Your picture', options: [{ value, label: pictureName(value) }] }, 'separator' as const] : []),
      { group: 'Drawn by the engine', options: c.options },
      { group: 'Pixel art by the engine', options: BUILTIN_OPTIONS },
      'separator',
      { value: OWN, label: 'Your own picture…' },
      { value: DRAW, label: 'Draw your own…' },
    ],
    [own, builtin, value, c.options],
  )

  const draw = async () => {
    if (drawing) return
    setDrawing(true)
    try {
      const scene = useSceneStore.getState().doc
      const ppu = doc.pixel.pixelsPerUnit ?? scenePixelsPerUnit(scene) ?? 16
      // The effect's palette, else the project's effect style's, else the effect's own colors.
      const style = effectStyleNow()
      const palette =
        typeof doc.pixel.palette === 'string' && isPaletteFile(doc.pixel.palette)
          ? await editorPictures.paletteColors(doc.pixel.palette)
          : !doc.pixel.palette && style.colors?.length
            ? style.colors
            : effectPaletteColors(doc)
      const taken = allPaths(projectStore.getState().files)
      const path = picturePath(isBuiltinEffect(effect) ? 'effects/x' : effect, doc, emitter, taken)
      const made = startingPicture(emitter, pictureSide(emitter, ppu), palette, basename(path).replace(/\.pixel\.json$/i, ''))
      await createPixelDocFile(path, made)
      gesture.commit(path)
      openPixelStudio(path, { returnTo: returnTo() })
    } catch (error) {
      toast.error('Could not make the picture', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setDrawing(false)
    }
  }

  /** An engine picture can't be changed: a copy in the project can, and the part draws the copy from now on. */
  const editCopy = async () => {
    const picture = builtinPicture(value)
    if (!picture || drawing) return
    setDrawing(true)
    try {
      const taken = allPaths(projectStore.getState().files)
      let path = `effects/${picture.name}.pixel.json`
      for (let n = 2; taken.has(path); n++) path = `effects/${picture.name}-${n}.pixel.json`
      await createPixelDocFile(path, builtinPictureDoc(picture))
      gesture.commit(path)
      openPixelStudio(path, { returnTo: returnTo() })
    } catch (error) {
      toast.error('Could not copy the picture', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setDrawing(false)
    }
  }

  return (
    <Popover open={choosing} onOpenChange={setChoosing}>
      <PopoverAnchor asChild>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <Select
            value={value}
            options={options}
            className="min-w-0 flex-1"
            aria-label={field.label}
            onValueChange={(v) => {
              if (v === OWN) setTimeout(() => setChoosing(true), 50)
              else if (v === DRAW) void draw()
              else gesture.commit(v)
            }}
          />
          {own && value.toLowerCase().endsWith('.pixel.json') ? <IconButton label="Edit in Pixel Studio…" icon={Brush} onClick={() => openPixelStudio(value, { returnTo: returnTo() })} /> : null}
          {builtin ? <IconButton label="Edit a copy in Pixel Studio…" icon={Brush} onClick={() => void editCopy()} /> : null}
        </div>
      </PopoverAnchor>
      {/* Opened from the Select's menu: focus going back to the Select as it closes must not close this. */}
      <PopoverContent padded={false} align="start" className="w-[min(340px,calc(100vw-32px))]" onFocusOutside={(event) => event.preventDefault()}>
        {choosing ? (
          <ImagePicker
            value={own ? value : null}
            pixelDocs
            aria-label="Your pictures"
            onPick={(path) => {
              setChoosing(false)
              if (path) gesture.commit(path)
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

const label = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

export function PaletteControl({ field, value, gesture }: { field: ParticleField; value: string; gesture: EffectGesture<unknown> }) {
  const files = useProjectStore((s) => s.files)
  // The project's effect style's palette is marked, so moving an effect onto it is one obvious pick.
  const stylePalette = useProjectEffectStyle().style.palette
  const styleSpec = typeof stylePalette === 'string' ? stylePalette : null
  const [busy, setBusy] = useState(false)
  const project = useMemo(
    () =>
      getFileIndex(files)
        .all.filter((n) => n.kind === 'file' && isPaletteFile(n.path))
        .map((n) => n.path.replaceAll('\\', '/'))
        .sort((a, b) => Number(b.endsWith('.pixelstyle.json')) - Number(a.endsWith('.pixelstyle.json')) || a.localeCompare(b)),
    [files],
  )
  const options = useMemo<SelectOptionEntry[]>(() => {
    const out: SelectOptionEntry[] = [{ value: NONE, label: 'Its own colors' }]
    if (value === 'colors') out.push({ value: 'colors', label: 'Its own list of colors' })
    if (value && value !== 'colors' && !BUILTIN_PALETTE_NAMES.includes(value) && !project.includes(value)) out.push({ value, label: basename(value) })
    const styled = (v: string, text: string) => (v === styleSpec ? `${text} (effect style)` : text)
    out.push('separator', { group: 'Built-in palettes', options: BUILTIN_PALETTE_NAMES.map((n) => ({ value: n, label: styled(n, label(n)) })) })
    if (project.length) out.push({ group: 'This project', options: project.map((p) => ({ value: p, label: styled(p, basename(p).replace(/\.(pixel|pixelstyle)\.json$/i, '')) })) })
    return out
  }, [value, project, styleSpec])

  const pick = async (v: string) => {
    if (v === NONE) return gesture.commit('')
    if (v === 'colors') return
    if (!isPaletteFile(v)) return gesture.commit(v)
    setBusy(true)
    try {
      const colors = await editorPictures.paletteColors(v)
      if (!colors?.length) {
        toast.error('That palette could not be read', { description: `${basename(v)} has no colors the effect can use.` })
        return
      }
      const choice: PaletteChoice = { spec: v, colors }
      gesture.commit(choice)
    } finally {
      setBusy(false)
    }
  }

  return <Select value={value || NONE} options={options} disabled={busy} className="flex-1" aria-label={field.label} onValueChange={(v) => void pick(v)} />
}

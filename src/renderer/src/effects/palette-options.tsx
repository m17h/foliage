/**
 * The palettes an effect can be put on, as the Palette rows list them (the
 * Particles section, the workbench, the project's effect style): the
 * built-in palettes and the project's own (pixel styles, pixel art
 * documents), each with a strip of its colors. Pixel art drawn as a particle
 * picture is not offered: it is a picture, not a palette (picture-previews.ts).
 */
import { useEffect, useMemo, useState } from 'react'
import { isEffectPath } from '@shared/effects/format'
import { BUILTIN_PALETTE_NAMES, paletteColors } from '@shared/effects/picture'
import type { SelectOption } from '@/components/ui'
import { getFileIndex } from '@/panels/assets/file-index'
import { useProjectStore } from '@/store/project'
import { editorPictures } from './pictures'
import { projectPalettes } from './palette-files'
import { useProjectEffects } from './project-effects'

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const capital = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/** A palette's name for people: "Neon", "forest" for `art/forest.pixelstyle.json`. */
export function paletteName(spec: string): string {
  return BUILTIN_PALETTE_NAMES.includes(spec) ? capital(spec) : basename(spec).replace(/\.(pixel|pixelstyle)\.json$/i, '')
}

/** The project's palette files, without particle pictures (read again when files change). */
export function useProjectPalettes(): string[] {
  const files = useProjectStore((s) => s.files)
  const all = useMemo(() => getFileIndex(files).all.filter((n) => n.kind === 'file').map((n) => n.path.replaceAll('\\', '/')), [files])
  const effects = useMemo(() => all.filter((p) => isEffectPath(p)), [all])
  const reads = useProjectEffects(effects)
  const used = useMemo(() => {
    const out = new Set<string>()
    for (const read of reads.values()) for (const e of read.doc?.emitters ?? []) if (e.render.picture?.file) out.add(e.render.picture.file)
    return out
  }, [reads])
  return useMemo(() => projectPalettes(all, effects, used), [all, effects, used])
}

/** The colors of each palette (built-ins at once, project files as they load). */
export function usePaletteColors(specs: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const [files, setFiles] = useState<ReadonlyMap<string, readonly string[]>>(new Map())
  const key = specs.join('\n')
  useEffect(() => {
    let live = true
    const wanted = key ? key.split('\n').filter((s) => !paletteColors(s)) : []
    void Promise.all(wanted.map(async (s) => [s, (await editorPictures.paletteColors(s).catch(() => null)) ?? []] as const)).then((pairs) => {
      if (live) setFiles(new Map(pairs))
    })
    return () => {
      live = false
    }
  }, [key])
  return useMemo(() => {
    const out = new Map<string, readonly string[]>()
    for (const s of key ? key.split('\n') : []) {
      const colors = paletteColors(s) ?? files.get(s)
      if (colors) out.set(s, colors)
    }
    return out
  }, [key, files])
}

/** A palette's colors as a small strip (at most 12; a long palette shows its spread). */
export function PaletteStrip({ colors }: { colors: readonly string[] }) {
  const shown = colors.length <= 12 ? colors : Array.from({ length: 12 }, (_, i) => colors[Math.round((i * (colors.length - 1)) / 11)]!)
  return (
    <span aria-hidden className="flex h-3 w-[60px] shrink-0 overflow-hidden rounded-[3px] border border-black/30">
      {shown.map((c, i) => (
        <span key={i} className="h-full min-w-0 flex-1" style={{ background: c }} />
      ))}
    </span>
  )
}

/** A palette as a Select option: its name and the strip of its colors. */
export function paletteOption(spec: string, colors: ReadonlyMap<string, readonly string[]>, label = paletteName(spec)): SelectOption {
  const list = colors.get(spec)
  return { value: spec, label, icon: list?.length ? <PaletteStrip colors={list} /> : <span aria-hidden className="h-3 w-[60px] shrink-0 rounded-[3px] border border-dashed border-line" /> }
}

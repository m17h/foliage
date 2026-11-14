/**
 * Making and editing material files by hand: "New material from this…"
 * writes a `*.material.json` under `assets/materials/` starting from what
 * the mesh shows now (a built-in, an image, another material file or the
 * mesh's plain color), and `MaterialFileFields` edits the common fields of
 * a material file in place (the viewport and a running game reload it).
 */
import { useEffect, useState } from 'react'
import {
  builtinName,
  isMaterialPath,
  isTextureImagePath,
  materialFileText,
  parseMaterialFile,
  resolveMaterialFields,
  type MaterialFields,
} from '@shared/material'
import type { FileNode } from '@shared/project'
import { ColorField, Field, NumberField, Slider, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'

export const MATERIALS_FOLDER = 'assets/materials'

function allPaths(nodes: FileNode[], out = new Set<string>()): Set<string> {
  for (const node of nodes) {
    out.add(node.path)
    if (node.children) allPaths(node.children, out)
  }
  return out
}

function slug(text: string): string {
  return text.toLowerCase().replace(/\.material\.json$/, '').replace(/\.[a-z0-9]+$/, '').replace(/^.*\//, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'material'
}

/** Fields of a new material based on what the mesh uses now. */
export async function fieldsFrom(ref: string | undefined, plain: { color: string; metalness: number; roughness: number }): Promise<MaterialFields> {
  if (!ref) return { color: plain.color, metalness: plain.metalness, roughness: plain.roughness }
  const builtin = builtinName(ref)
  if (builtin) return { base: builtin }
  if (isTextureImagePath(ref)) return { map: ref, mapping: 'world', tileSize: [1, 1], roughness: 0.8 }
  if (isMaterialPath(ref)) {
    const text = await readProjectText(ref)
    const parsed = text ? parseMaterialFile(text) : null
    if (parsed?.ok) return parsed.fields
  }
  return {}
}

/** Writes a new material file (never overwriting) and returns its path. */
export async function createMaterialFile(nameHint: string, fields: MaterialFields): Promise<string | null> {
  const taken = allPaths(projectStore.getState().files)
  const base = slug(nameHint)
  let path = `${MATERIALS_FOLDER}/${base}.material.json`
  for (let n = 2; taken.has(path); n++) path = `${MATERIALS_FOLDER}/${base}-${n}.material.json`
  const result = await bridge.invoke('project:writeFile', path, materialFileText(fields))
  if (!result.ok) {
    toast.error('The material could not be saved', { description: result.error })
    return null
  }
  return path
}

/** The common fields of a material file, edited in place. */
export function MaterialFileFields({ path }: { path: string }) {
  const [fields, setFields] = useState<MaterialFields | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    const load = async () => {
      const text = await readProjectText(path)
      if (!alive) return
      const parsed = text ? parseMaterialFile(text) : null
      if (parsed?.ok) {
        setFields(parsed.fields)
        setError(null)
      } else setError(text === null ? 'File not found' : 'This material file has an error; fix it in a text editor or ask the AI.')
    }
    void load()
    const off = bridge.on('project:fileChanged', (event) => {
      if (event.path === path) void load()
    })
    return () => {
      alive = false
      off()
    }
  }, [path])
  if (error) return <p className="text-xs text-warning">{error}</p>
  if (!fields) return null
  const desc = resolveMaterialFields(fields)
  const save = (patch: Partial<MaterialFields>) => {
    const next = { ...fields, ...patch }
    setFields(next)
    void bridge.invoke('project:writeFile', path, materialFileText(next)).then((r) => {
      if (!r.ok) toast.error('The material could not be saved', { description: r.error })
    })
  }
  return (
    <>
      <Field label="Tint" hint="Multiplies the material's colors">
        <ColorField value={desc.color} aria-label="Material color" className="flex-1" onChange={() => {}} onChangeEnd={(color) => save({ color })} onCommit={(color) => save({ color })} />
      </Field>
      <Field label="Roughness">
        <Slider value={desc.roughness} withInput className="flex-1" aria-label="Material roughness" onChange={() => {}} onChangeEnd={(roughness) => save({ roughness })} onCommit={(roughness) => save({ roughness })} />
      </Field>
      <Field label="Metalness">
        <Slider value={desc.metalness} withInput className="flex-1" aria-label="Material metalness" onChange={() => {}} onChangeEnd={(metalness) => save({ metalness })} onCommit={(metalness) => save({ metalness })} />
      </Field>
      <Field label="Tile size" hint="Meters covered by one repeat of the images">
        <NumberField
          value={desc.tileSize[0]}
          min={0.05}
          step={0.25}
          precision={2}
          unit=" m"
          aria-label="Tile size"
          className="flex-1"
          onCommit={(v) => save({ tileSize: [v, v] })}
          onScrubEnd={(v) => save({ tileSize: [v, v] })}
        />
      </Field>
    </>
  )
}

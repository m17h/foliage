/**
 * Inspector with nothing selected while a reusable object is open on its
 * own ("Edit original"): its name, what it is for, and how often the project
 * uses it — nothing about the scene (World, Gravity and Look belong to the
 * scenes it is placed in; the view shows the look of the scene you came from).
 */
import { useEffect, useState } from 'react'
import { Boxes } from 'lucide-react'
import { Field, Section, Textarea } from '@/components/ui'
import { CommitInput } from '@/panels/inspector/EntityHeader'
import { SectionNote } from '@/panels/inspector/section-kit'
import type { FileNode } from '@shared/project'
import { copyOfEntity, isObjectPath, normalizeObjectPath } from '@shared/objects/format'
import { readProjectText } from '@/lib/project-files'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { useObjectLibrary } from '../library'
import { aboutOf, setObjectMeta } from '../scene-io'

interface Usage {
  copies: number
  scenes: number
  objects: number
}

function filesOf(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') filesOf(node.children ?? [], out)
    else if (node.path.endsWith('.scene.json') || isObjectPath(node.path)) out.push(node.path)
  }
  return out
}

/** Copies of the object in the project's scene and object files (as saved). */
async function countUsage(file: string, id: string | undefined, files: readonly string[]): Promise<Usage> {
  const usage: Usage = { copies: 0, scenes: 0, objects: 0 }
  const target = normalizeObjectPath(file)
  await Promise.all(
    files
      .filter((path) => path !== target)
      .map(async (path) => {
        const text = await readProjectText(path)
        if (!text || !(text.includes(target) || (id && text.includes(id)))) return
        let entities: unknown
        try {
          entities = (JSON.parse(text) as { entities?: unknown }).entities
        } catch {
          return
        }
        if (!Array.isArray(entities)) return
        let n = 0
        for (const e of entities) {
          const link = copyOfEntity(e as never)
          if (link && (normalizeObjectPath(link.file) === target || (id && link.id === id))) n++
        }
        if (!n) return
        usage.copies += n
        if (isObjectPath(path)) usage.objects++
        else usage.scenes++
      }),
  )
  return usage
}

function usageText(usage: Usage | null): string {
  if (!usage) return 'Counting where it is used…'
  if (!usage.copies) return 'Not used in this project yet.'
  const where = [usage.scenes ? `${usage.scenes} ${usage.scenes === 1 ? 'scene' : 'scenes'}` : '', usage.objects ? `${usage.objects} other ${usage.objects === 1 ? 'object' : 'objects'}` : ''].filter(Boolean).join(' and ')
  return `Used ${usage.copies} ${usage.copies === 1 ? 'time' : 'times'} in this project (${where}).`
}

export function ObjectSettings({ file }: { file: string }) {
  const name = useSceneStore((s) => s.doc?.name ?? '')
  const about = useSceneStore((s) => aboutOf(s.doc))
  const libraryDoc = useObjectLibrary((s) => s.docs[file])
  const description = about ?? libraryDoc?.description ?? ''
  const tree = useProjectStore((s) => s.files)
  const [usage, setUsage] = useState<Usage | null>(null)
  useEffect(() => {
    let live = true
    setUsage(null)
    void countUsage(file, libraryDoc?.id, filesOf(tree)).then((u) => live && setUsage(u))
    return () => {
      live = false
    }
  }, [file, libraryDoc?.id, tree])
  return (
    <Section title="Reusable object" icon={Boxes} storageKey="inspector.reusableObject">
      <Field label="Name">
        <CommitInput value={name} aria-label="Name" className="flex-1" onCommit={(next) => setObjectMeta(file, { name: next.trim() })} />
      </Field>
      <Field label="About" alignTop hint="One sentence on what it is for (shown in Assets and to the AI)">
        <Textarea
          key={description}
          defaultValue={description}
          minRows={2}
          maxRows={5}
          className="flex-1"
          aria-label="What it is for"
          placeholder="What it is, what it does"
          onBlur={(event) => setObjectMeta(file, { description: event.currentTarget.value.trim() || undefined })}
        />
      </Field>
      <p className="px-3 pb-1 text-xs text-fg-subtle" data-testid="object-usage">
        {usageText(usage)}
      </p>
      <SectionNote>Changes here reach every copy, except settings a copy changed itself. Press Done to go back.</SectionNote>
    </Section>
  )
}

/** The reusable object open on its own, if the open document is one. */
export function useEditingObject(): string | null {
  return useSceneStore((s) => (s.path && isObjectPath(s.path) ? s.path : null))
}

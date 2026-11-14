/**
 * Tags: short names game code uses to find objects (`game.findByTag('player')`).
 * Shown as the inspector's quiet last section, one plain field of
 * comma-separated names, instead of a raw "tags" data block.
 */
import { Ellipsis, Tag, Trash } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, Section } from '@/components/ui'
import { CommitInput } from './EntityHeader'
import { commitEntities, describeEntities, useEntitySlice } from './edit'
import { SectionNote } from './section-kit'
import { CustomSection } from './CustomSection'

/** Tags are a list of short strings; anything else stays generic custom data. */
export function isTagList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

/** "player, enemy , ,boss" -> ["player", "enemy", "boss"], without duplicates. */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))]
}

export function TagsSection({ ids }: { ids: readonly string[] }) {
  const lists = useEntitySlice(ids, (e) => (e.components as Record<string, unknown>).tags)
  const primary = lists[lists.length - 1]
  // Hand-written data that isn't a list of names stays editable as custom data.
  if (!lists.every((l) => l === undefined || isTagList(l))) return <CustomSection componentKey="tags" ids={ids} />
  const tags = isTagList(primary) ? primary : []
  const same = lists.every((l) => JSON.stringify(l) === JSON.stringify(primary))
  const set = (text: string) =>
    commitEntities(
      () => `Edit ${describeEntities(ids)} tags`,
      ids,
      () => {
        const next = parseTags(text)
        return { components: { tags: next.length ? next : null } }
      },
    )
  const remove = () => commitEntities(() => `Remove tags from ${describeEntities(ids)}`, ids, (e) => ((e.components as Record<string, unknown>).tags ? { components: { tags: null } } : null))
  return (
    <Section
      title="Tags"
      icon={Tag}
      storageKey="inspector.tags"
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Tags options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove tags
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Field label="Tags" hint="Separate names with commas">
        <CommitInput value={same ? tags.join(', ') : ''} placeholder={same ? 'player' : 'Different on each object'} aria-label="Tags" className="flex-1" onCommit={set} />
      </Field>
      <SectionNote>Names game code uses to find this object, like “player”.</SectionNote>
    </Section>
  )
}

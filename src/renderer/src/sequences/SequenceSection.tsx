/**
 * The inspector section of a Sequence object (shared/sequence): what it
 * holds (tracks, length, loop), what is wrong (objects it names that are
 * missing), and "Open timeline", which edits it in the Sequence tab. How it
 * is played (when the scene starts, by links, holding the player) is the
 * Sequence behavior's card.
 */
import { memo, useMemo } from 'react'
import { Clapperboard, Ellipsis, Plus, Trash, TriangleAlert } from 'lucide-react'
import { checkSequence, SEQUENCE_KEY, sequenceLength, sequenceOf } from '@shared/sequence/format'
import { sequenceSummary } from '@shared/sequence/edit'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, Section } from '@/components/ui'
import { commitEntities, describeEntities, useEntitySlice } from '@/panels/inspector/edit'
import { SectionNote } from '@/panels/inspector/section-kit'
import { CustomSection } from '@/panels/inspector/CustomSection'
import { HelpButton } from '@/learn/HelpButton'
import { useSceneStore } from '@/store/scene'
import { openSequence, useSequenceView } from './store'

export const SequenceSection = memo(function SequenceSection({ ids }: { ids: readonly string[] }) {
  const raw = useEntitySlice(ids, (e) => (e.components as Record<string, unknown>)[SEQUENCE_KEY])
  const behaviors = useEntitySlice(ids, (e) => (e.components as Record<string, unknown>).behaviors as Record<string, unknown> | undefined)
  const id = ids[ids.length - 1]!
  const seq = useMemo(() => sequenceOf({ [SEQUENCE_KEY]: raw[raw.length - 1] }), [raw])
  const entities = useSceneStore((s) => s.doc?.entities)
  const open = useSequenceView((s) => s.id === id)
  const problems = useMemo(() => (seq && entities ? checkSequence(seq, entities) : []), [seq, entities])
  const lines = useMemo(() => (seq ? sequenceSummary(seq, (t) => entities?.find((e) => e.id === t)?.name) : []), [seq, entities])
  // Old projects may keep their own data under "sequence": shown as any other custom data.
  if (!seq) return <CustomSection componentKey={SEQUENCE_KEY} ids={ids} />
  const hasBehavior = !!behaviors[behaviors.length - 1]?.Sequence
  const remove = () => commitEntities(() => `Remove sequence from ${describeEntities(ids)}`, ids, () => ({ components: { [SEQUENCE_KEY]: null } as never }))
  const addBehavior = () => commitEntities(() => `Add Sequence to ${describeEntities([id])}`, [id], (e) => ({ components: { behaviors: { ...((e.components as Record<string, unknown>).behaviors as object), Sequence: {} } } as never }))
  return (
    <Section
      title={<span title="A timeline of keys: doors, camera moves, light changes, cutscenes">Timeline</span>}
      icon={Clapperboard}
      storageKey="inspector.sequence"
      help={<HelpButton topic="world.sequence" />}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Sequence options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove timeline
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {ids.length === 1 ? (
        <Field label="Keys">
          <Button size="sm" variant={open ? 'secondary' : 'primary'} icon={Clapperboard} onClick={() => openSequence(id)} data-testid="open-sequence">
            {open ? 'Open below' : 'Open timeline'}
          </Button>
        </Field>
      ) : null}
      <Field label="Plays">
        <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">
          {Number(sequenceLength(seq).toFixed(2))} s{seq.loop ? ', looping' : ''} · {seq.tracks.length === 1 ? '1 track' : `${seq.tracks.length} tracks`}
        </span>
      </Field>
      {lines.length ? (
        <ul className="flex flex-col gap-0.5 px-3 pb-1 text-xs text-fg-subtle">
          {lines.slice(0, 6).map((line, i) => (
            <li key={i} className="truncate">{line}</li>
          ))}
          {lines.length > 6 ? <li>…and {lines.length - 6} more</li> : null}
        </ul>
      ) : null}
      {problems.length ? (
        <div className="flex flex-col gap-0.5 px-3 pb-1 text-xs text-warning" role="alert">
          {problems.slice(0, 3).map((p, i) => (
            <span key={i} className="flex items-start gap-1">
              <TriangleAlert size={12} aria-hidden className="mt-0.5 shrink-0" />
              {p.message}
            </span>
          ))}
        </div>
      ) : null}
      {!hasBehavior && ids.length === 1 ? (
        <Field label="">
          <Button size="sm" variant="ghost" icon={Plus} onClick={addBehavior}>
            Play it from links or at the start
          </Button>
        </Field>
      ) : null}
      <SectionNote>Open the timeline, move things in the view and press Key. Links play it with “Play”; its card says when it plays.</SectionNote>
    </Section>
  )
})

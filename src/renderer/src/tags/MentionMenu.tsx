/** The list under "@": objects of the open scene and the project's files by name, and pointing at something instead. */
import { useEffect, useMemo, useRef } from 'react'
import { Kbd, floatingSurface, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { getFileIndex } from '@/panels/assets/file-index'
import { isProjectInternal } from '@/panels/assets/file-types'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { matchMentions, type MentionItem } from './mention'
import { tagIcon } from './registry'
import { SquareMousePointer } from 'lucide-react'

export const POINT_ITEM = 'point'

/** What "@query" offers: the selection first, then the scene's objects, then files. */
export function useMentions(query: string | null): MentionItem[] {
  const doc = useSceneStore((s) => s.doc)
  const scene = useSceneStore((s) => s.path)
  const selection = useSceneStore((s) => s.selection)
  const files = useProjectStore((s) => s.files)
  return useMemo(() => {
    if (query === null) return []
    const chosen = new Set(selection)
    const objects = (doc?.entities ?? []).toSorted((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)))
      .map((e): MentionItem => ({ key: `o:${e.id}`, kind: 'object', ref: { id: e.id, scene }, name: e.name, note: chosen.has(e.id) ? 'Selected' : 'Object' }))
    const assets = getFileIndex(files).all.filter((n) => n.kind === 'file' && !isProjectInternal(n) && !n.path.split('/').some((p) => p.startsWith('.')))
      .map((n): MentionItem => ({ key: `f:${n.path}`, kind: 'asset', ref: { path: n.path }, name: n.name, note: n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : 'Project' }))
    return matchMentions([...objects, ...assets], query)
  }, [query, doc, scene, selection, files])
}

export function MentionMenu({ id, items, active, onPick, onPoint, onActive }: { id: string; items: MentionItem[]; active: number; onPick(item: MentionItem): void; onPoint(): void; onActive(index: number): void }) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [active])
  const row = (index: number) => ({
    id: `${id}-${index}`, role: 'option', 'aria-selected': active === index,
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(), onPointerMove: () => { if (active !== index) onActive(index) },
    className: cn('flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm', active === index ? 'bg-active text-fg' : 'text-fg-muted'),
  })
  return (
    <div ref={motionRef} data-motion="pop" className={cn(floatingSurface, 'absolute right-0 bottom-full left-0 z-30 mb-1.5 p-1')} data-testid="mention-menu">
      <div ref={list} role="listbox" id={id} aria-label="Things to tag" className="max-h-60 overflow-y-auto">
        {items.map((item, i) => {
          const Icon = tagIcon(item)
          return (
            <div key={item.key} {...row(i)} onClick={() => onPick(item)}>
              <Icon size={13} className="shrink-0 text-fg-subtle" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <span className="max-w-[45%] shrink-0 truncate text-xs text-fg-subtle">{item.note}</span>
            </div>
          )
        })}
        <div {...row(items.length)} onClick={onPoint} data-testid="mention-point">
          <SquareMousePointer size={13} className="shrink-0 text-fg-subtle" aria-hidden />
          <span className="min-w-0 flex-1 truncate">Point at something</span>
          <Kbd keys="F8" />
        </div>
      </div>
    </div>
  )
}

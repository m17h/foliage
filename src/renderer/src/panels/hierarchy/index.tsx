/**
 * Objects panel (the hierarchy): the scene tree. Virtualized rows, filter, multi-selection
 * synced with the scene store, inline rename, drag and drop to reorder and
 * reparent, context menu. Delete / duplicate / undo are global shortcuts
 * owned by the shell and are deliberately not handled here.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Crosshair,
  Ellipsis,
  Eye,
  EyeOff,
  FolderOpen,
  Group,
  ListTree,
  PencilLine,
  Plus,
  SearchX,
  Shapes,
  Trash,
} from 'lucide-react'
import type { EntityPreset } from '@shared/scene-ops'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Panel,
  PanelHeader,
  PanelToolbar,
  SearchInput,
} from '@/components/ui'
import { useProjectStore } from '@/store/project'
import { sceneStore, selectPrimaryId, useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { copyText, createEmptyParent, moveEntities, setEnabled } from './commands'
import { useCollapsed, useExpandedStore } from './expanded-store'
import { AddMenuItems, addPresetByHand } from '@/shell/AddMenu'
import { copySelection, pasteObjects } from '@/world/clipboard'
import { CHEVRON, INDENT, LIST_PAD_TOP, ROW_HEIGHT, ROW_PAD, TreeRow } from './TreeRow'
import type { RowHandlers } from './TreeRow'
import { ancestorsOf, flattenTree, getTreeIndex, isWithin, topLevelInOrder } from './tree-model'
import { ObjectMenuItems } from '@/world/ui/ObjectMenu'
import { countObjects } from '@/world/keys'
import type { TreeIndex, TreeRow as TreeRowModel } from './tree-model'

const DRAG_MIME = 'application/x-foliage-entities'
/** Room below the last row, so there is always somewhere to drop at the root. */
const LIST_PAD_BOTTOM = 24
/** Height of the before/after drop zones at the top and bottom of a row. */
const EDGE_ZONE = 7
const AUTO_EXPAND_MS = 600
const EMPTY_SET: ReadonlySet<string> = new Set()

interface DropTarget {
  parent: string | null
  beforeId: string | null
  /** Row highlighted for an "inside" drop. */
  inside: string | null
  /** Insertion line: row boundary index and depth. */
  line: { index: number; depth: number } | null
}

function sameDrop(a: DropTarget | null, b: DropTarget | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.parent === b.parent &&
    a.beforeId === b.beforeId &&
    a.inside === b.inside &&
    a.line?.index === b.line?.index &&
    a.line?.depth === b.line?.depth
  )
}

function parentKey(index: TreeIndex, id: string): string | null {
  const parent = index.byId.get(id)?.parent ?? null
  return parent !== null && index.byId.has(parent) ? parent : null
}

/** First sibling after `id` (under the same parent) that is not being moved. */
function nextSibling(index: TreeIndex, id: string, moving: ReadonlySet<string>): string | null {
  const siblings = index.children.get(parentKey(index, id)) ?? []
  const at = siblings.findIndex((e) => e.id === id)
  for (let i = at + 1; i < siblings.length; i++) {
    if (!moving.has(siblings[i]!.id)) return siblings[i]!.id
  }
  return null
}

function makeDragGhost(label: string): HTMLElement {
  const el = document.createElement('div')
  el.textContent = label
  Object.assign(el.style, {
    position: 'fixed',
    top: '-200px',
    left: '-200px',
    padding: '2px 8px',
    font: '500 12px/20px var(--font-sans)',
    color: 'var(--color-fg)',
    background: 'var(--color-overlay)',
    border: '1px solid var(--color-line-strong)',
    borderRadius: '6px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  } satisfies Partial<CSSStyleDeclaration>)
  document.body.appendChild(el)
  setTimeout(() => el.remove(), 0)
  return el
}

function frameSelection() {
  getViewportHandle()?.focusSelection()
}

export function HierarchyPanel() {
  const project = useProjectStore((s) => s.project)
  const entities = useSceneStore((s) => s.doc?.entities ?? null)
  const sceneName = useSceneStore((s) => s.doc?.name ?? null)
  const scenePath = useSceneStore((s) => s.path ?? '')
  const selection = useSceneStore((s) => s.selection)
  const primary = useSceneStore(selectPrimaryId)
  const collapsed = useCollapsed(scenePath)
  const setCollapsed = useExpandedStore((s) => s.setCollapsed)

  const [query, setQuery] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [treeFocused, setTreeFocused] = useState(false)
  const [drop, setDrop] = useState<DropTarget | null>(null)
  const [draggingIds, setDraggingIds] = useState<ReadonlySet<string>>(EMPTY_SET)
  const [contextId, setContextId] = useState<string | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const index = useMemo(() => (entities ? getTreeIndex(entities) : null), [entities])
  const rows = useMemo(() => (index ? flattenTree(index, collapsed, query) : []), [index, collapsed, query])
  const selectedSet = useMemo(() => new Set(selection), [selection])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    paddingStart: LIST_PAD_TOP,
    paddingEnd: LIST_PAD_BOTTOM,
    overscan: 12,
  })

  // Latest values for the stable row handlers.
  const latest = useRef({ rows, index, scenePath, collapsed, query })
  useLayoutEffect(() => {
    latest.current = { rows, index, scenePath, collapsed, query }
  })
  const anchor = useRef<string | null>(null)
  const pendingSingle = useRef<string | null>(null)
  const dragIds = useRef<string[] | null>(null)
  const autoScroll = useRef<{ y: number | null; raf: number }>({ y: null, raf: 0 })
  const autoExpand = useRef<{ id: string | null; timer: number }>({ id: null, timer: 0 })

  // --- selection --------------------------------------------------------------

  const rangeIds = useCallback((from: string, to: string): string[] => {
    const list = latest.current.rows
    const a = list.findIndex((r) => r.entity.id === from)
    const b = list.findIndex((r) => r.entity.id === to)
    if (a < 0 || b < 0) return [to]
    const out: string[] = []
    const step = a <= b ? 1 : -1
    for (let i = a; i !== b + step; i += step) out.push(list[i]!.entity.id)
    return out
  }, [])

  const selectRange = useCallback(
    (to: string, additive: boolean) => {
      const state = sceneStore.getState()
      const from = anchor.current ?? selectPrimaryId(state) ?? to
      state.select(rangeIds(from, to), additive ? 'add' : 'replace')
    },
    [rangeIds],
  )

  const revealRow = useCallback(
    (id: string) => {
      const i = latest.current.rows.findIndex((r) => r.entity.id === id)
      if (i >= 0) virtualizer.scrollToIndex(i, { align: 'auto' })
    },
    [virtualizer],
  )

  const startRename = useCallback(
    (id: string | null) => {
      if (!id) return
      revealRow(id)
      setRenamingId(id)
    },
    [revealRow],
  )

  const setExpanded = useCallback(
    (ids: readonly string[], expanded: boolean) => setCollapsed(latest.current.scenePath, ids, !expanded),
    [setCollapsed],
  )

  // Selection made elsewhere (viewport, agent, create): expand ancestors and scroll the primary row into view.
  const revealed = useRef<string | null>(null)
  useEffect(() => {
    if (!primary || !index) {
      revealed.current = null
      return
    }
    if (revealed.current === primary) return
    if (!query) {
      const closed = ancestorsOf(index, primary).filter((a) => collapsed.has(a))
      if (closed.length) {
        setExpanded(closed, true)
        return // rows recompute; this effect runs again
      }
    }
    const i = rows.findIndex((r) => r.entity.id === primary)
    if (i >= 0) {
      virtualizer.scrollToIndex(i, { align: 'auto' })
      revealed.current = primary
    }
  }, [primary, rows, index, collapsed, query, setExpanded, virtualizer])

  // Stop renaming if the entity disappears (undo, agent edit).
  useEffect(() => {
    if (renamingId && index && !index.byId.has(renamingId)) setRenamingId(null)
  }, [renamingId, index])

  // --- drag and drop ----------------------------------------------------------

  const stopAutoScroll = () => {
    cancelAnimationFrame(autoScroll.current.raf)
    autoScroll.current = { y: null, raf: 0 }
  }
  const clearAutoExpand = () => {
    clearTimeout(autoExpand.current.timer)
    autoExpand.current = { id: null, timer: 0 }
  }
  const endDrag = () => {
    dragIds.current = null
    setDraggingIds(EMPTY_SET)
    setDrop(null)
    stopAutoScroll()
    clearAutoExpand()
  }

  const runAutoScroll = () => {
    const el = scrollRef.current
    const { y } = autoScroll.current
    if (!el || y === null || !dragIds.current) {
      autoScroll.current.raf = 0
      return
    }
    const edge = 32
    const height = el.clientHeight
    let speed = 0
    if (y < edge) speed = -Math.ceil(((edge - y) / edge) * 14)
    else if (y > height - edge) speed = Math.ceil(((y - (height - edge)) / edge) * 14)
    if (speed) el.scrollTop += speed
    autoScroll.current.raf = requestAnimationFrame(runAutoScroll)
  }

  const computeDrop = (event: DragEvent): DropTarget | null => {
    const el = scrollRef.current
    const { rows: list, index: idx } = latest.current
    const moving = dragIds.current
    if (!el || !idx || !moving) return null
    const movingSet = new Set(moving)
    const rect = el.getBoundingClientRect()
    const y = event.clientY - rect.top + el.scrollTop - LIST_PAD_TOP
    const x = event.clientX - rect.left
    const rowAt = Math.floor(y / ROW_HEIGHT)

    const valid = (target: DropTarget): DropTarget | null =>
      target.parent !== null && isWithin(idx, target.parent, movingSet) ? null : target

    if (y < 0 && list[0]) {
      return { parent: null, beforeId: list[0].entity.id === moving[0] ? null : list[0].entity.id, inside: null, line: { index: 0, depth: 0 } }
    }
    const row = list[rowAt]
    if (!row) return { parent: null, beforeId: null, inside: null, line: { index: list.length, depth: 0 } }
    const id = row.entity.id
    if (isWithin(idx, id, movingSet) && !movingSet.has(id)) return null
    const offset = y - rowAt * ROW_HEIGHT

    if (offset >= EDGE_ZONE && offset < ROW_HEIGHT - EDGE_ZONE) {
      if (movingSet.has(id)) return null
      return valid({ parent: id, beforeId: null, inside: id, line: null })
    }
    if (offset < EDGE_ZONE) {
      const beforeId = movingSet.has(id) ? nextSibling(idx, id, movingSet) : id
      return valid({ parent: parentKey(idx, id), beforeId, inside: null, line: { index: rowAt, depth: row.depth } })
    }
    // Bottom edge.
    const next: TreeRowModel | undefined = list[rowAt + 1]
    if (row.expanded && next && next.depth > row.depth) {
      if (movingSet.has(id)) return null
      const first = movingSet.has(next.entity.id) ? nextSibling(idx, next.entity.id, movingSet) : next.entity.id
      return valid({ parent: id, beforeId: first, inside: null, line: { index: rowAt + 1, depth: row.depth + 1 } })
    }
    // After a last child, the pointer's x position picks how many levels to step out.
    const minDepth = next ? Math.min(next.depth, row.depth) : 0
    const pointerDepth = Math.floor((x - 4 - ROW_PAD) / INDENT)
    const depth = Math.max(minDepth, Math.min(row.depth, pointerDepth))
    let target = id
    for (let d = row.depth; d > depth; d--) target = parentKey(idx, target) ?? target
    return valid({
      parent: parentKey(idx, target),
      beforeId: nextSibling(idx, target, movingSet),
      inside: null,
      line: { index: rowAt + 1, depth },
    })
  }

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!dragIds.current) return
    const el = scrollRef.current
    if (el) {
      autoScroll.current.y = event.clientY - el.getBoundingClientRect().top
      if (!autoScroll.current.raf) autoScroll.current.raf = requestAnimationFrame(runAutoScroll)
    }
    const target = computeDrop(event)
    if (target) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
    } else {
      event.dataTransfer.dropEffect = 'none'
    }
    setDrop((prev) => (sameDrop(prev, target) ? prev : target))

    // Hovering the middle of a collapsed parent opens it.
    const hoverId = target?.inside ?? null
    if (hoverId !== autoExpand.current.id) {
      clearAutoExpand()
      const row = hoverId ? latest.current.rows.find((r) => r.entity.id === hoverId) : undefined
      if (row && row.hasChildren && !row.expanded) {
        autoExpand.current = {
          id: hoverId,
          timer: window.setTimeout(() => setExpanded([row.entity.id], true), AUTO_EXPAND_MS),
        }
      } else {
        autoExpand.current.id = hoverId
      }
    }
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    const ids = dragIds.current
    const target = ids ? computeDrop(event) : null
    if (ids && target) {
      event.preventDefault()
      if (moveEntities(ids, target.parent, target.beforeId) && target.inside) setExpanded([target.inside], true)
    }
    endDrag()
  }

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    autoScroll.current.y = null
    setDrop(null)
    clearAutoExpand()
  }

  // --- row handlers (stable) ----------------------------------------------------

  const handlers = useMemo<RowHandlers>(
    () => ({
      pointerDown(event: PointerEvent, id: string) {
        if (event.button !== 0) return
        const state = sceneStore.getState()
        pendingSingle.current = null
        if (event.shiftKey) {
          selectRange(id, event.ctrlKey || event.metaKey)
          return
        }
        if (event.ctrlKey || event.metaKey) {
          state.select(id, 'toggle')
          anchor.current = id
          return
        }
        anchor.current = id
        // Keep a multi-selection on press so it can be dragged; collapse it on click.
        if (state.selection.includes(id) && state.selection.length > 1) pendingSingle.current = id
        else state.select(id)
      },
      click(event: MouseEvent, id: string) {
        if (pendingSingle.current === id && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
          sceneStore.getState().select(id)
        }
        pendingSingle.current = null
      },
      doubleClick(id: string) {
        sceneStore.getState().select(id)
        frameSelection()
      },
      toggleExpanded(id: string, recursive: boolean) {
        const { index: idx, collapsed: closed, query: q } = latest.current
        if (!idx || q) return
        const expand = closed.has(id)
        const ids = recursive ? [id, ...collectDescendantParents(idx, id)] : [id]
        setExpanded(ids, expand)
      },
      toggleEnabled(id: string) {
        const entity = latest.current.index?.byId.get(id)
        if (entity) setEnabled([id], !entity.enabled)
      },
      dragStart(event: DragEvent, id: string) {
        const state = sceneStore.getState()
        const idx = latest.current.index
        if (!idx) return
        pendingSingle.current = null
        if (!state.selection.includes(id)) state.select(id)
        const ids = topLevelInOrder(idx, state.selection.includes(id) ? state.selection : [id])
        dragIds.current = ids
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(DRAG_MIME, JSON.stringify(ids))
        const label = ids.length === 1 ? (idx.byId.get(ids[0]!)?.name ?? '1 object') : `${ids.length} objects`
        event.dataTransfer.setDragImage(makeDragGhost(label), -10, -6)
        setDraggingIds(new Set(ids))
      },
      dragEnd() {
        endDrag()
      },
      commitRename(id: string, name: string | null, refocus: boolean) {
        setRenamingId(null)
        if (name !== null) sceneStore.getState().renameEntity(id, name)
        if (refocus) requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }))
      },
    }),
    [selectRange, setExpanded],
  )

  // --- keyboard -----------------------------------------------------------------

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    const state = sceneStore.getState()
    const list = rows
    const current = selectPrimaryId(state)
    const at = current ? list.findIndex((r) => r.entity.id === current) : -1
    const row = at >= 0 ? list[at] : undefined
    const mod = event.ctrlKey || event.metaKey

    const moveTo = (i: number) => {
      const target = list[Math.max(0, Math.min(list.length - 1, i))]
      if (!target) return
      if (event.shiftKey) selectRange(target.entity.id, false)
      else {
        state.select(target.entity.id)
        anchor.current = target.entity.id
      }
      revealRow(target.entity.id)
    }
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 240) / ROW_HEIGHT) - 1)

    switch (event.key) {
      case 'ArrowDown':
        moveTo(at < 0 ? 0 : at + 1)
        break
      case 'ArrowUp':
        moveTo(at < 0 ? list.length - 1 : at - 1)
        break
      case 'PageDown':
        moveTo(at + page)
        break
      case 'PageUp':
        moveTo(at - page)
        break
      case 'Home':
        moveTo(0)
        break
      case 'End':
        moveTo(list.length - 1)
        break
      case 'ArrowRight':
        if (!row) return
        if (row.hasChildren && !row.expanded && !query) setExpanded([row.entity.id], true)
        else if (row.expanded) moveTo(at + 1)
        else return
        break
      case 'ArrowLeft': {
        if (!row || !index) return
        if (row.expanded && !query) setExpanded([row.entity.id], false)
        else {
          const parent = parentKey(index, row.entity.id)
          if (!parent) return
          state.select(parent)
          anchor.current = parent
          revealRow(parent)
        }
        break
      }
      case 'Enter':
      case 'F2':
        if (!current) return
        startRename(current)
        break
      case 'a':
      case 'A':
        if (!mod) return
        state.select(list.map((r) => r.entity.id))
        break
      case 'f':
      case 'F':
        if (!mod) return
        searchRef.current?.focus()
        searchRef.current?.select()
        break
      default:
        return
    }
    event.preventDefault()
  }

  // --- render -------------------------------------------------------------------

  const addAtRoot = (preset: EntityPreset) => addPresetByHand(preset, { parent: null })
  const addChild = (preset: EntityPreset) => {
    const parent = selectPrimaryId(sceneStore.getState())
    const id = addPresetByHand(preset, { parent })
    if (id && parent) setExpanded([parent], true)
  }

  const allParents = useMemo(() => (index ? [...index.children.keys()].filter((k): k is string => k !== null) : []), [index])

  const addMenu = (trigger: ReactNode) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <AddMenuItems menu="dropdown" onPreset={addAtRoot} />
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const header = (
    <PanelHeader
      title={sceneName ?? 'Objects'}
      icon={ListTree}
      count={entities ? countObjects(entities) : undefined}
      actions={
        entities ? (
          <>
            {addMenu(<IconButton label="Add object" icon={Plus} />)}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="Objects options" icon={Ellipsis} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem icon={ChevronsUpDown} disabled={!!query} onSelect={() => setExpanded(allParents, true)}>
                  Expand all
                </DropdownMenuItem>
                <DropdownMenuItem icon={ChevronsDownUp} disabled={!!query} onSelect={() => setExpanded(allParents, false)}>
                  Collapse all
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : null
      }
    />
  )

  if (!project || !entities) {
    return (
      <Panel aria-label="Objects">
        {header}
        <EmptyState
          icon={FolderOpen}
          title={project ? 'No scene open' : 'No project open'}
          description={project ? 'Double-click a scene in Assets to open it.' : 'Open or create a project to see its scene.'}
        />
      </Panel>
    )
  }

  const contextEntity = contextId && index ? index.byId.get(contextId) : undefined
  const primaryEntity = primary && index ? index.byId.get(primary) : undefined

  return (
    <Panel aria-label="Objects">
      {header}
      <PanelToolbar className="px-2">
        <SearchInput
          ref={searchRef}
          value={query}
          onValueChange={setQuery}
          placeholder="Filter by name"
          aria-label="Filter objects"
          className="flex-1"
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'Enter') {
              event.preventDefault()
              const first = rows.find((r) => !r.context) ?? rows[0]
              if (first && !selectedSet.has(first.entity.id)) sceneStore.getState().select(first.entity.id)
              scrollRef.current?.focus()
            }
          }}
        />
      </PanelToolbar>
      {entities.length === 0 ? (
        <EmptyState
          icon={Shapes}
          title="This scene is empty"
          description="Add an object, or ask the AI to build something."
          action={addMenu(
            <Button size="sm" variant="secondary" icon={Plus}>
              Add object
            </Button>,
          )}
        />
      ) : (
        <ContextMenu
          onOpenChange={(open) => {
            if (!open) setContextId(null)
          }}
        >
          <ContextMenuTrigger asChild>
            <div
              ref={scrollRef}
              role="tree"
              aria-label="Objects in this scene"
              aria-multiselectable
              aria-activedescendant={primary && selectedSet.has(primary) ? `hierarchy-row-${primary}` : undefined}
              tabIndex={0}
              onKeyDown={onKeyDown}
              onFocus={(event) => event.target === event.currentTarget && setTreeFocused(true)}
              onBlur={(event) => event.target === event.currentTarget && setTreeFocused(false)}
              onPointerDown={(event) => {
                // Pressing empty space below the rows clears the selection.
                if (event.button === 0 && event.target === event.currentTarget.firstElementChild) {
                  sceneStore.getState().clearSelection()
                }
              }}
              onContextMenu={(event) => {
                const rowEl = (event.target as Element).closest('[data-entity-id]')
                const id = rowEl?.getAttribute('data-entity-id') ?? null
                setContextId(id)
                if (id && !sceneStore.getState().selection.includes(id)) sceneStore.getState().select(id)
              }}
              onDragOver={onDragOver}
              onDrop={onDrop}
              onDragLeave={onDragLeave}
              className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none"
            >
              {rows.length === 0 ? (
                <EmptyState
                  icon={SearchX}
                  title="No matches"
                  description={`No object name contains “${query.trim()}”.`}
                  action={
                    <Button size="sm" variant="ghost" onClick={() => setQuery('')}>
                      Clear filter
                    </Button>
                  }
                />
              ) : (
                <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((item) => {
                    const row = rows[item.index]!
                    const id = row.entity.id
                    return (
                      <TreeRow
                        key={id}
                        row={row}
                        index={item.index}
                        selected={selectedSet.has(id)}
                        focused={treeFocused && id === primary}
                        renaming={renamingId === id}
                        dropInside={drop?.inside === id}
                        dragging={draggingIds.has(id)}
                        handlers={handlers}
                      />
                    )
                  })}
                  {drop?.line ? (
                    <div
                      aria-hidden
                      className="pointer-events-none absolute right-2 h-0.5 rounded-full bg-accent"
                      style={{
                        top: LIST_PAD_TOP + drop.line.index * ROW_HEIGHT - 1,
                        left: 4 + ROW_PAD + drop.line.depth * INDENT + CHEVRON - 2,
                      }}
                    >
                      <span className="absolute -top-[3px] -left-1.5 size-2 rounded-full border-2 border-accent bg-panel" />
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-52">
            {contextEntity ? (
              <>
                <ContextMenuItem icon={PencilLine} shortcut="F2" onSelect={() => startRename(contextEntity.id)}>
                  Rename
                </ContextMenuItem>
<ContextMenuItem icon={Copy} shortcut="Mod+C" onSelect={() => void copySelection()}>
                  Copy
                </ContextMenuItem>
                <ContextMenuItem icon={ClipboardPaste} shortcut="Mod+V" onSelect={() => void pasteObjects()}>
                  Paste
                </ContextMenuItem>
                <ContextMenuItem icon={CopyPlus} shortcut="Mod+D" onSelect={() => sceneStore.getState().duplicateSelection()}>
                  Duplicate
                </ContextMenuItem>
                <ContextMenuItem icon={Trash} shortcut="Delete" danger onSelect={() => sceneStore.getState().deleteSelection()}>
                  {selection.length > 1 ? `Delete ${selection.length} objects` : 'Delete'}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuSub>
                  <ContextMenuSubTrigger icon={Plus}>Add child</ContextMenuSubTrigger>
                  <ContextMenuSubContent className="min-w-48">
                    <AddMenuItems menu="context" onPreset={addChild} presetsOnly />
                  </ContextMenuSubContent>
                </ContextMenuSub>
                <ContextMenuItem icon={Group} onSelect={() => createEmptyParent(sceneStore.getState().selection)}>
                  Create empty parent
                </ContextMenuItem>
                {/* Reusable objects, placing, arranging, lock (world/ui/ObjectMenu). */}
                <ObjectMenuItems where="objects" />
                <ContextMenuSeparator />
                <ContextMenuItem icon={Crosshair} shortcut="F" onSelect={frameSelection}>
                  Frame in viewport
                </ContextMenuItem>
                <ContextMenuItem
                  icon={primaryEntity?.enabled === false ? Eye : EyeOff}
                  onSelect={() => setEnabled(sceneStore.getState().selection, primaryEntity?.enabled === false)}
                >
                  {primaryEntity?.enabled === false ? 'Enable' : 'Disable'}
                </ContextMenuItem>
                <ContextMenuItem icon={Copy} onSelect={() => void copyText(contextEntity.id, 'object ID')}>
                  Copy ID
                </ContextMenuItem>
              </>
            ) : (
              <>
                <ContextMenuItem icon={ClipboardPaste} shortcut="Mod+V" onSelect={() => void pasteObjects()}>
                  Paste
                </ContextMenuItem>
                <ContextMenuSeparator />
                <AddMenuItems menu="context" onPreset={addAtRoot} />
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
      )}
    </Panel>
  )
}

/** Ids of descendants of `id` that have children themselves (for Alt+click recursive expand). */
function collectDescendantParents(index: TreeIndex, id: string): string[] {
  const out: string[] = []
  const stack = [...(index.children.get(id) ?? [])]
  while (stack.length) {
    const entity = stack.pop()!
    const kids = index.children.get(entity.id)
    if (kids?.length) {
      out.push(entity.id)
      stack.push(...kids)
    }
  }
  return out
}

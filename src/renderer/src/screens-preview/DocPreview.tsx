/**
 * One of the project's own screens (a UI document) in Preview screens: drawn
 * by the game's renderer over the viewport, in the scene's look and
 * ScreenStyle, with sample values (the document's `sample`, else made-up
 * ones), and changed by hand without playing, as in the paused game:
 *
 *   click            the whole part (a top-level node); again: the part inside
 *   drag             a top-level part moves (snapping to the middle and edges; Ctrl: no snapping);
 *                    a part inside a row, column, panel or grid goes among the others (a line
 *                    shows where; Esc goes back)
 *   corner handle    size; side handle: width
 *   double-click     retype its words
 *   panel            the part's "Screen part" settings (ui-docs/NodeSettings.tsx)
 *
 * Every change goes through the UI-document store (one undo step each, the
 * world's Ctrl+Z, saved to the file, marked as set by hand). It follows the
 * file as it changes (Claude's writes keep what was set by hand).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { PanelRightClose, X } from 'lucide-react'
import type { UiRect } from '@shared/play'
import { findNode, walkNodes, type UiDoc } from '@shared/ui-doc/format'
import { UiDocView, type RenderHost } from '@runtime/ui-doc/render'
import { sampleKeys, sampleReader } from '@runtime/ui-doc/read'
import { previewLook, type PreviewInputs } from '@runtime/gameplay/ui-preview'
import { styleFromParams } from '@runtime/gameplay/ui-style'
import { IconButton, InlineText, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { projectFileUrl } from '@/lib/project-files'
import { applyUiDoc, loadUiDoc, useUiDocs } from '@/ui-docs/store'
import { NodeSettings } from '@/ui-docs/NodeSettings'
import { canSize, canWiden, editTarget, nodeLabel, offerFor, sizeSides, startUiEdit, type UiEditMode } from '@/ui-docs/ui-edit'
import { handleCorner, type Guide } from '@/ui-docs/box-math'
import { startReorder, type InsertLine, type ReorderDrag } from '@/ui-docs/reorder'
import { ReorderMarks } from '@/play/edit/ui-handles'
import { screensPreviewStore } from './store'

/** "ui/quest-log.ui.json" → "Quest log". */
export function docLabel(path: string): string {
  const base = (path.split('/').pop() ?? path).replace(/\.ui\.json$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : path
}

const SAMPLE_CONTROLS = [
  { keys: '← →', label: 'Move' },
  { keys: 'Space', label: 'Jump' },
  { keys: 'E', label: 'Use' },
]

const GUIDE = '#ff4d9d'
const CLICK_SLOP = 3

type Boxes = Record<string, UiRect>

/** The top-level node a node is in. */
function topOf(doc: UiDoc, id: string): string | null {
  for (const top of doc.nodes) {
    let found = false
    walkNodes([top], (n) => {
      if (n.id === id) found = true
    })
    if (found) return top.id
  }
  return null
}

const inside = (r: UiRect, x: number, y: number) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height

/** The deepest node drawn under a point (the last in drawing order wins among equals). */
function deepestAt(doc: UiDoc, boxes: Boxes, x: number, y: number): string | null {
  let best: { id: string; depth: number; area: number } | null = null
  walkNodes(doc.nodes, (n, _p, depth) => {
    const r = boxes[n.id]
    if (!r || !inside(r, x, y)) return
    const area = r.width * r.height
    if (!best || depth > best.depth || (depth === best.depth && area <= best.area)) best = { id: n.id, depth, area }
  })
  return (best as { id: string } | null)?.id ?? null
}

/** `panelSlot`: where its settings panel goes (beside the stage the screen is drawn on, never over it). */
export function DocPreview({ path, inputs, panelSlot }: { path: string; inputs: PreviewInputs; panelSlot?: HTMLElement | null }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<UiDocView | null>(null)
  const doc = useUiDocs((s) => s.docs[path]?.doc ?? null)
  const entry = useUiDocs((s) => s.docs[path])
  const [boxes, setBoxes] = useState<Boxes>({})
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [selected, setSelected] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [drawn, setDrawn] = useState<{ rect: UiRect | null; guides: Guide[] } | null>(null)
  /** A part dragged among the others in its panel: where it lands. */
  const [marks, setMarks] = useState<{ line: InsertLine; ghost: UiRect } | null>(null)
  const [typing, setTyping] = useState(false)
  /** Why the part pressed can't move on its own (it follows its panel). */
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => setNote(null), [selected])

  useEffect(() => {
    void loadUiDoc(path)
    setSelected(null)
  }, [path])
  // A part that went (Claude removed it, undo) is let go.
  useEffect(() => {
    if (selected && doc && !findNode(doc, selected)) setSelected(null)
  }, [doc, selected])

  const look = doc ? (doc.layer === 'hud' ? previewLook(inputs, 'hud') : previewLook(inputs)) : 'clean'
  const styleKey = JSON.stringify(inputs.style ?? {})
  // Drawn by the game's renderer; values follow the samples each frame (as a game's would). Made once per look; documents are swapped in.
  useEffect(() => {
    const host = hostRef.current
    const first = useUiDocs.getState().docs[path]?.doc
    if (!host || !first) return
    const render: RenderHost = {
      look,
      style: styleFromParams(inputs.style ?? {}),
      read: sampleReader(first.sample ?? {}, inputs.projectName),
      url: (p) => projectFileUrl(p),
      run: () => {},
      keys: sampleKeys,
      howToPlay: () => ({ controls: SAMPLE_CONTROLS }),
      widget: () => null,
    }
    const view = new UiDocView(host, path, first, render, { animate: false, preview: true })
    viewRef.current = view
    let raf = 0
    let last = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      view.update()
      const base = host.getBoundingClientRect()
      const next: Boxes = {}
      for (const b of view.boxes()) next[b.id] = { x: Math.round(b.left), y: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) }
      const key = JSON.stringify(next) + base.width + 'x' + base.height
      if (key !== last) {
        last = key
        setBoxes(next)
        setSize({ width: base.width, height: base.height })
      }
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      view.dispose()
      viewRef.current = null
    }
    // Rebuilt for another file, look or style; the document itself is swapped in below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, look, styleKey, inputs.projectName, !!doc])
  useEffect(() => {
    if (doc && viewRef.current && viewRef.current.document !== doc) viewRef.current.setDoc(doc)
  }, [doc])

  // Esc lets go of the part first (then Preview screens' own Esc closes it).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || !selected || e.defaultPrevented) return
      const t = e.target
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      e.preventDefault()
      e.stopImmediatePropagation()
      setSelected(null)
    }
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [selected])

  const view = { width: size.width || 960, height: size.height || 540 }
  const target = useMemo(() => (selected ? editTarget({ doc: path, node: selected }) : null), [selected, path, doc]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Drags a part (body, corner or side) from a pointer press: one undo step when let go. */
  const startDrag = (id: string, mode: UiEditMode, event: ReactPointerEvent<HTMLElement>) => {
    const t = editTarget({ doc: path, node: id })
    const rect = boxes[id]
    const host = hostRef.current
    if (!rect || !host) return
    const base = host.getBoundingClientRect()
    const local = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - base.left, y: e.clientY - base.top })
    const start = local(event)
    const el = event.currentTarget
    try {
      el.setPointerCapture(event.pointerId)
    } catch {
      // A scripted pointer: moves still come here.
    }
    let drag: ReturnType<typeof startUiEdit> = null
    // A part in a row, column, panel or grid: dragged among the others (ui-docs/reorder.ts); Esc goes back.
    let reorder: ReorderDrag | null = null
    let cancelled = false
    let begun = false
    const move = (e: PointerEvent) => {
      if (cancelled) return
      const p = local(e)
      if (!begun) {
        if (Math.hypot(p.x - start.x, p.y - start.y) < CLICK_SLOP) return
        begun = true
        const node = doc && t.kind === 'node' && !t.top ? findNode(doc, id) : null
        reorder = mode === 'move' && doc && node ? startReorder(path, doc, id, boxes, start, nodeLabel(node)) : null
        if (!reorder) drag = startUiEdit(t, mode, rect, view, start)
        if (!drag && !reorder) {
          setNote(offerFor(t)?.text ?? null)
          return
        }
        setNote(null)
      }
      if (reorder) {
        const r = reorder.update(p)
        setMarks(r)
        // Out of its panel: it can't go there on its own (say why, as before).
        setNote(r ? null : (offerFor(t)?.text ?? null))
        return
      }
      if (!drag) return
      const r = drag.update(p, e.ctrlKey || e.metaKey)
      setDrawn({ rect: r.exact ? r.rect : null, guides: r.guides })
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !reorder || cancelled) return
      e.preventDefault()
      e.stopImmediatePropagation()
      cancelled = true
      setMarks(null)
      setNote(null)
    }
    window.addEventListener('keydown', key, true)
    const up = (e: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      window.removeEventListener('keydown', key, true)
      if (drag) drag.end()
      if (reorder && !cancelled && reorder.end()) setNote(null)
      setMarks(null)
      setDrawn(null)
      if (cancelled) return
      // A click without a drag: the whole part first, the part inside on the next click.
      if (!begun && mode === 'move' && doc) {
        const p = local(e)
        const deep = deepestAt(doc, boxes, p.x, p.y)
        const top = deep ? topOf(doc, deep) : null
        if (deep && top && selected && (selected === top || topOf(doc, selected) === top)) setSelected(deep)
        else setSelected(top ?? deep)
      }
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  if (!doc) {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-2">
        <div className="max-w-[80%] rounded-full border border-line-strong bg-overlay/95 px-3 py-1 text-2xs text-fg-subtle shadow-popover">
          {entry?.error ? `${path} can't be shown: ${entry.error}` : entry?.loaded ? `${path} is not in the project anymore.` : `Reading ${path}…`}
        </div>
      </div>
    )
  }

  const tops = doc.nodes.map((n) => n.id)
  const selectedRect = selected ? (drawn?.rect ?? boxes[selected] ?? null) : null
  const selectedNode = selected ? findNode(doc, selected) : null
  const sides = target ? sizeSides(target) : { h: 'start' as const, v: 'start' as const }
  const corner = handleCorner(sides)
  const hoverId = hover && hover !== selected ? hover : null

  return (
    <>
      <div ref={hostRef} className="pointer-events-none absolute inset-0 isolate" aria-hidden data-testid="screens-preview-doc" />
      {/* What a click picks: each top-level part (and the parts inside the one chosen). */}
      <div
        className="absolute inset-0"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) setSelected(null)
        }}
        onPointerMove={(e) => {
          const base = hostRef.current?.getBoundingClientRect()
          if (!base) return
          const deep = deepestAt(doc, boxes, e.clientX - base.left, e.clientY - base.top)
          const top = deep ? topOf(doc, deep) : null
          const into = selected && top && (selected === top || topOf(doc, selected) === top)
          setHover(into ? deep : top)
        }}
        onPointerLeave={() => setHover(null)}
        data-testid="doc-preview-parts"
      >
        {tops.map((id) => {
          const r = boxes[id]
          if (!r) return null
          return (
            <div
              key={id}
              role="button"
              aria-label={`${nodeLabel(findNode(doc, id)!)}: drag to move`}
              className={cn('absolute cursor-move rounded-[2px] outline-1 outline-offset-2 outline-white/20 [outline-style:dashed]')}
              style={{ left: r.x, top: r.y, width: r.width, height: r.height }}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.preventDefault()
                e.stopPropagation()
                // On a part inside the one chosen, a drag can't move it on its own (it follows its panel): say so.
                const base = hostRef.current?.getBoundingClientRect()
                const at = base ? { x: e.clientX - base.left, y: e.clientY - base.top } : null
                const nested = selected && !tops.includes(selected) && boxes[selected] && at && inside(boxes[selected]!, at.x, at.y)
                startDrag(nested ? selected! : id, 'move', e)
              }}
              onDoubleClick={(e) => {
                const base = hostRef.current?.getBoundingClientRect()
                if (!base) return
                const deep = deepestAt(doc, boxes, e.clientX - base.left, e.clientY - base.top)
                const node = deep ? findNode(doc, deep) : null
                if (!node || typeof node.text !== 'string') return
                setSelected(node.id)
                setTyping(true)
              }}
              data-testid={`doc-part-${id}`}
            />
          )
        })}
      </div>
      {hoverId && boxes[hoverId] && !drawn ? (
        <div aria-hidden className="pointer-events-none absolute rounded-[2px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-accent)_65%,transparent)]" style={{ left: boxes[hoverId]!.x, top: boxes[hoverId]!.y, width: boxes[hoverId]!.width, height: boxes[hoverId]!.height }} />
      ) : null}
      {selectedRect && selectedNode && target ? (
        <div className="pointer-events-none absolute" style={{ left: selectedRect.x, top: selectedRect.y, width: selectedRect.width, height: selectedRect.height }} data-testid="doc-preview-selected">
          <div aria-hidden className="absolute -inset-px rounded-[2px] shadow-[0_0_0_1.5px_var(--color-accent)]" />
          {!typing ? (
            <span className={cn('absolute left-[-1.5px] max-w-64 truncate rounded-[4px] bg-accent px-1.5 py-px text-2xs leading-4 font-medium whitespace-nowrap text-white shadow-popover', selectedRect.y < 26 ? 'top-[calc(100%+5px)]' : '-top-[22px]')}>{nodeLabel(selectedNode)}</span>
          ) : null}
          {canSize(target) && !typing ? (
            <div
              role="slider"
              aria-label={`Size ${nodeLabel(selectedNode)}: drag`}
              aria-valuenow={Math.round(selectedRect.width)}
              className={cn('pointer-events-auto absolute z-20 flex size-4 items-center justify-center', corner.right ? '-right-2' : '-left-2', corner.bottom ? '-bottom-2' : '-top-2', corner.right === corner.bottom ? 'cursor-nwse-resize' : 'cursor-nesw-resize')}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.preventDefault()
                e.stopPropagation()
                startDrag(selected!, 'size', e)
              }}
              data-testid="doc-preview-size"
            >
              <span className="size-2 rounded-[2px] border-[1.5px] border-accent bg-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]" />
            </div>
          ) : null}
          {canWiden(target) && !typing && selectedRect.height >= 14 ? (
            <div
              role="slider"
              aria-label={`Width of ${nodeLabel(selectedNode)}: drag`}
              aria-valuenow={Math.round(selectedRect.width)}
              className={cn('pointer-events-auto absolute top-1/2 z-20 flex h-5 w-3 -translate-y-1/2 cursor-ew-resize items-center justify-center', sides.h === 'end' ? '-left-1.5' : '-right-1.5')}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.preventDefault()
                e.stopPropagation()
                startDrag(selected!, 'width', e)
              }}
            >
              <span className="h-3 w-1 rounded-full border border-accent bg-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]" />
            </div>
          ) : null}
        </div>
      ) : null}
      {marks ? <ReorderMarks line={marks.line} ghost={marks.ghost} /> : null}
      {drawn?.guides.map((g) => (
        <div key={`${g.axis}${g.at}`} aria-hidden className="pointer-events-none absolute" style={g.axis === 'x' ? { left: Math.round(g.at), top: 0, bottom: 0, width: 1, background: GUIDE } : { top: Math.round(g.at), left: 0, right: 0, height: 1, background: GUIDE }} />
      ))}
      {typing && selectedRect && selectedNode ? (
        <div ref={motionRef} data-motion="pop" className="absolute z-30 rounded-md bg-overlay p-0.5 shadow-popover" style={{ left: selectedRect.x + selectedRect.width / 2 - Math.max(160, Math.min(420, selectedRect.width + 24)) / 2, top: selectedRect.y + selectedRect.height / 2 - 15, width: Math.max(160, Math.min(420, selectedRect.width + 24)) }}>
          <InlineText value={selectedNode.text ?? ''} autoEdit commitOnUnmount aria-label="Words" className="h-6 text-sm leading-6" onCommit={(text) => applyUiDoc(path, [{ node: selectedNode.id, text }], { label: `Retype ${nodeLabel(selectedNode)}` })} onEditingChange={(on) => {
            if (!on) setTyping(false)
          }} />
        </div>
      ) : null}
      {note && selectedRect ? (
        <div ref={motionRef} data-motion="rise" className="pointer-events-none absolute z-30 max-w-72 rounded-lg border border-line-strong bg-overlay/95 px-2.5 py-1.5 text-xs leading-4 text-fg shadow-popover" style={{ left: Math.max(8, Math.min(view.width - 296, selectedRect.x)), top: selectedRect.y + selectedRect.height + 10 }} data-testid="doc-preview-note">
          {note}
        </div>
      ) : null}
      {panelSlot ? createPortal(<DocPanel path={path} doc={doc} selected={selected} left={false} onClose={() => setSelected(null)} />, panelSlot) : <DocPanel path={path} doc={doc} selected={selected} left={false} onClose={() => setSelected(null)} />}
    </>
  )
}

/** The settings beside the preview: the chosen part's, or how to start. */
function DocPanel({ path, doc, selected, left, onClose }: { path: string; doc: UiDoc; selected: string | null; left: boolean; onClose: () => void }) {
  const folded = screensPreviewStore((s) => s.panelFolded)
  const setFolded = screensPreviewStore.getState().setPanelFolded
  const node = selected ? findNode(doc, selected) : null
  const panelStyle = { '--field-label-width': '84px' } as CSSProperties
  if (folded) return null
  return (
    <div
      ref={motionRef} data-motion="right" className={cn('pointer-events-auto absolute top-14 bottom-3 flex w-[272px] max-w-[45%] min-w-[220px] flex-col overflow-hidden rounded-lg border border-line-strong bg-overlay/95 shadow-popover backdrop-blur-sm', left ? 'left-3' : 'right-3')}
      style={panelStyle}
      data-testid="doc-preview-panel"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="min-w-0 truncate text-xs font-medium text-fg">{node ? nodeLabel(node) : doc.name || docLabel(path)}</span>
        <div className="flex shrink-0 items-center">
          {node ? <IconButton label="Back to the screen" icon={X} onClick={onClose} /> : null}
          <IconButton label="Hide settings" icon={PanelRightClose} onClick={() => setFolded(true)} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
        {node ? (
          <NodeSettings path={path} id={node.id} />
        ) : (
          <div className="flex flex-col gap-2 text-xs leading-4 text-fg-muted">
            <p>
              <span className="text-fg">{docLabel(path)}</span> <span className="font-mono text-[11px] text-fg-subtle">{path}</span>
            </p>
            <p>Click a part to change it: drag it to move it, drag its corner to size it, double-click its words to retype them. A second click picks a part inside.</p>
            <p className="text-fg-subtle">Shown with sample values. What you set by hand is kept when the AI changes this screen.</p>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * The Takes strip under the workbench's stage: six variations of the effect,
 * each playing live as a small moving preview (the same stage as the big
 * one, with its own small renderer), hovering one plays the effect's sound,
 * clicking one keeps it (one undo step; what it changed is pinned).
 *
 *   Takes           made here at once (shared/effects/takes.ts): Shuffle
 *                   makes six new ones, "How different" sets how far they go;
 *                   pinned settings and settings set by hand never change.
 *   Claude's takes  what Claude showed with view_effect `variants`, the same
 *                   takes it saw; "Ask Claude for takes" drafts the request.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Dices, Shuffle, Sparkles, X } from 'lucide-react'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { sameValue, type EffectRaw, type FieldOp } from '@shared/effects/edit'
import { paletteColors, isPaletteFile } from '@shared/effects/picture'
import { makeTakes, takeTitle } from '@shared/effects/takes'
import { Button, EmptyState, IconButton, SegmentedControl, Slider, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { previewSound, stopPreview } from '@/sound/preview'
import { useProjectEffectStyle } from '../effect-style'
import { editorPictures } from '../pictures'
import type { WorkbenchEffect } from './edit'
import { WorkbenchPlayer, type PlayerSetup } from './player'
import { claudeTakeRaw, keepClaudeTake, keepEngineTake, takesMatch, useTakes, type TakesTab } from './takes'

const COLUMNS = 6
const GAP = 8
/** Height / width of a preview. */
const ASPECT = 0.72
/** Previews draw at most this often (seconds): six small stages, not six big ones. */
const FRAME = 1 / 30

/** The colors takes keep to: the effect's own palette, else the project's effect style's. */
function useTakePalette(doc: EffectDoc | null): string[] | null {
  const style = useProjectEffectStyle()
  const spec = doc?.pixel.palette
  const [file, setFile] = useState<{ spec: string; colors: string[] | null } | null>(null)
  useEffect(() => {
    if (typeof spec !== 'string' || !isPaletteFile(spec)) return
    let live = true
    void editorPictures.paletteColors(spec).then((colors) => live && setFile({ spec, colors }))
    return () => {
      live = false
    }
  }, [spec])
  const key = spec === undefined ? null : JSON.stringify(spec)
  // The same colors keep the same list (takes are made again only when they change).
  const own = useMemo(() => (key === null ? null : (JSON.parse(key) as string | string[])), [key])
  const builtin = useMemo(() => (own !== null && !(typeof own === 'string' && isPaletteFile(own)) ? paletteColors(own) : null), [own])
  if (own !== null) return typeof own === 'string' && isPaletteFile(own) ? (file?.spec === own ? file.colors : null) : builtin
  return style.style.palette !== undefined ? style.colors : null
}

/** The value once it has stayed the same for `ms` (takes follow a slider drag when it settles, not every frame). */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (settled === value) return
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, settled, ms])
  return settled
}

interface TakeItem {
  key: string
  /** Its number (Claude's takes keep the numbers Claude gave them). */
  number: number
  title: string
  raw: EffectRaw
  doc: EffectDoc
  /** What the person has now (a kept take, or Claude's take that changes nothing). */
  now: boolean
  /** Keeps it (one undo step); false when it no longer fits the effect. */
  keep: () => boolean
}

const sameEffect = (a: EffectRaw, b: EffectRaw) => {
  const { hand: _a, ...x } = a
  const { hand: _b, ...y } = b
  void _a
  void _b
  return sameValue(x, y)
}

/** Memoized: the stage above re-renders every frame while it plays; the strip only when its effect or setup changes. */
export const TakesStrip = memo(function TakesStrip({ effect, setup }: { effect: WorkbenchEffect; setup: Omit<PlayerSetup, 'doc'> | null }) {
  const tab = useTakes((s) => s.tab)
  const seed = useTakes((s) => s.seed)
  const amount = useTakes((s) => s.amount)
  const claude = useTakes((s) => s.claude)
  const raw = useSettled(effect.raw, 250)
  const palette = useTakePalette(effect.doc)
  const mine = takesMatch(claude) ? claude : null
  // "Kept take 3" for a moment after a take is kept (the strip then shows takes of the new effect).
  const [kept, setKept] = useState<number | null>(null)
  const keptTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onKept = (number: number) => {
    clearTimeout(keptTimer.current)
    setKept(number)
    keptTimer.current = setTimeout(() => setKept(null), 4000)
  }
  useEffect(() => () => clearTimeout(keptTimer.current), [])

  const engine = useMemo(() => (raw ? makeTakes(raw, { seed, amount, palette }) : []), [raw, seed, amount, palette])
  const items = useMemo<TakeItem[]>(() => {
    if (!raw) return []
    if (tab === 'engine') {
      return engine.flatMap((t) => {
        const checked = validateEffect(t.raw)
        if (!checked.ok) return []
        const title = takeTitle(t.words)
        const ops: FieldOp[] = t.ops
        return [{ key: `e${seed}-${t.index}`, number: t.index + 1, title, raw: t.raw, doc: checked.doc, now: false, keep: () => keepEngineTake(t.index, title, ops) }]
      })
    }
    if (!mine) return []
    return mine.patches.flatMap((_, i) => {
      const next = claudeTakeRaw(raw, mine, i)
      const checked = next ? validateEffect(next) : null
      if (!next || !checked?.ok) return []
      return [{ key: `c${mine.request}-${i}`, number: i + 1, title: `Claude’s take ${i + 1}`, raw: next, doc: checked.doc, now: sameEffect(next, raw), keep: () => keepClaudeTake(i) }]
    })
  }, [raw, tab, engine, mine, seed])

  return (
    <div className="flex shrink-0 flex-col border-t border-line bg-panel" data-testid="workbench-takes" role="region" aria-label="Takes">
      <Header effect={effect} tab={tab} claudeCount={mine?.patches.length ?? 0} kept={kept} />
      {items.length ? (
        <Previews items={items} setup={setup} sound={effect.doc?.sound ?? null} onKept={onKept} />
      ) : tab === 'engine' ? (
        <p className="px-3 pb-3 text-xs text-fg-subtle" data-testid="takes-none">
          Everything takes change is pinned or set by hand. Unpin a setting (the pin next to its name) to get takes.
        </p>
      ) : (
        <div className="pb-3">
          <EmptyState
            icon={Sparkles}
            title="No takes from Claude yet"
            description="Claude can make a few different directions for this effect. They show here, and nothing changes until you keep one."
            action={<AskClaude effect={effect} variant="primary" />}
          />
        </div>
      )}
    </div>
  )
})

function AskClaude({ effect, variant }: { effect: WorkbenchEffect; variant: 'primary' | 'accent' }) {
  const name = effect.doc?.name ?? effect.ref
  return (
    <Button
      size="sm"
      variant={variant}
      icon={Sparkles}
      data-testid="takes-ask-claude"
      onClick={() =>
        draftAgentRequest(
          `Make 4 takes of the effect "${name}" (${effect.ref}): different directions for it, in its style and the project's effect style. Show them with view_effect variants so I can compare them in the workbench and keep one.`,
        )
      }
    >
      Ask Claude for takes
    </Button>
  )
}

function Header({ effect, tab, claudeCount, kept }: { effect: WorkbenchEffect; tab: TakesTab; claudeCount: number; kept: number | null }) {
  const amount = useTakes((s) => s.amount)
  const set = useTakes.getState().set
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 pr-1 pl-2">
      <SegmentedControl<TakesTab>
        value={tab}
        options={[
          { value: 'engine', label: 'Takes', tooltip: 'Variations made here at once. Pinned settings stay as they are' },
          { value: 'claude', label: claudeCount ? `Claude’s takes (${claudeCount})` : 'Claude’s takes', tooltip: 'Takes Claude made (view_effect variants)' },
        ]}
        aria-label="Whose takes"
        onValueChange={(v) => set({ tab: v })}
      />
      <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle" role="status" data-testid="takes-status">
        {kept !== null ? (
          <span className="text-fg-muted">Kept take {kept}. Undo takes it back</span>
        ) : tab === 'engine' ? (
          'Click one to keep it'
        ) : claudeCount ? (
          'Nothing changes until you keep one'
        ) : (
          ''
        )}
      </span>
      {tab === 'engine' ? (
        <>
          <span className="shrink-0 text-xs text-fg-muted" id="takes-amount-label">
            How different
          </span>
          <Slider value={amount} min={0.1} max={1} step={0.05} className="w-24 shrink-0" aria-label="How different" onChange={(v) => set({ amount: v })} />
          <Tooltip content="Six new takes">
            <Button size="sm" variant="secondary" icon={Dices} onClick={() => useTakes.getState().shuffle()} data-testid="takes-shuffle">
              Shuffle
            </Button>
          </Tooltip>
        </>
      ) : claudeCount ? (
        <AskClaude effect={effect} variant="accent" />
      ) : null}
      <IconButton label="Close takes" icon={X} onClick={() => set({ open: false })} />
    </div>
  )
}

/** The previews: one small stage each, ticked and drawn in one loop. */
function Previews({ items, setup, sound, onKept }: { items: TakeItem[]; setup: Omit<PlayerSetup, 'doc'> | null; sound: string | null; onKept: (number: number) => void }) {
  const gridRef = useRef<HTMLDivElement>(null)
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const players = useMemo(() => Array.from({ length: COLUMNS }, () => new WorkbenchPlayer()), [])
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)

  useEffect(() => () => players.forEach((p) => p.dispose()), [players])

  // Each preview plays its take with the stage's settings (2D or 3D, background, Move it).
  useEffect(() => {
    if (!setup) return
    items.slice(0, COLUMNS).forEach((item, i) => players[i]!.update({ ...setup, doc: item.doc, framing: {}, renderer: 'takes' }))
  }, [items, setup, players])

  // All previews share one size (device pixels), so their renderer never resizes.
  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const fit = () => {
      const ratio = window.devicePixelRatio || 1
      const w = (grid.clientWidth - GAP * (COLUMNS - 1)) / COLUMNS
      const next = { w: Math.max(2, Math.floor(w * ratio)), h: Math.max(2, Math.floor(w * ASPECT * ratio)) }
      setSize((s) => (s && s.w === next.w && s.h === next.h ? s : next))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!size) return
    for (const canvas of canvases.current) {
      if (!canvas || (canvas.width === size.w && canvas.height === size.h)) continue
      canvas.width = size.w
      canvas.height = size.h
    }
    players.forEach((p) => (p.dirty = true))
  }, [size, items, players])

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    let wait = 0
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      wait += dt
      if (wait >= FRAME - 1e-3) {
        const step = Math.min(0.1, wait)
        wait = 0
        players.forEach((player, i) => {
          const canvas = canvases.current[i]
          if (!canvas || i >= items.length) return
          player.tick(step)
          if (!player.dirty) return
          try {
            player.draw(canvas)
          } catch (error) {
            console.warn('A take could not draw', error)
            player.dirty = false
          }
        })
      }
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [players, items.length])

  // The card just kept now shows a new take: it offers no "Keep" until the pointer leaves it, and loses focus.
  const [rested, setRested] = useState<number | null>(null)

  // The effect's sound while a take is hovered or focused ("select to hear").
  const soundTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const listen = (on: boolean) => {
    clearTimeout(soundTimer.current)
    if (!sound) return
    if (on) soundTimer.current = setTimeout(() => void previewSound(sound, { seconds: 2.5 }), 150)
    else stopPreview()
  }
  useEffect(() => () => {
    clearTimeout(soundTimer.current)
    if (sound) stopPreview()
  }, [sound])

  return (
    <div ref={gridRef} className="grid px-2 pb-2" style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`, gap: GAP }} data-testid="takes-grid">
      {items.slice(0, COLUMNS).map((item, i) => (
        <Tooltip key={item.key} content={`${item.title}. Click to keep it (Undo takes it back)`}>
          <button
            type="button"
            aria-label={`Keep take ${item.number}: ${item.title}`}
            data-testid={`take-${i}`}
            onClick={(event) => {
              listen(false)
              if (!item.keep()) return
              onKept(item.number)
              setRested(i)
              event.currentTarget.blur()
            }}
            onPointerEnter={() => listen(true)}
            onPointerLeave={() => {
              listen(false)
              if (rested === i) setRested(null)
            }}
            onFocus={() => listen(true)}
            onBlur={() => listen(false)}
            className={cn(
              'group/take relative flex min-w-0 flex-col overflow-hidden rounded-md border bg-app text-left transition-colors duration-100 ease-out focus-visible:border-accent focus-visible:outline-none',
              rested !== i && 'hover:border-accent',
              item.now ? 'border-accent/60' : 'border-line',
            )}
          >
            <canvas
              ref={(el) => {
                canvases.current[i] = el
                if (el && size && (el.width !== size.w || el.height !== size.h)) {
                  el.width = size.w
                  el.height = size.h
                  players[i]!.dirty = true
                }
              }}
              className={cn('block w-full', setup?.pixel && '[image-rendering:pixelated]')}
              style={{ aspectRatio: `1 / ${ASPECT}` }}
              aria-hidden
            />
            <span className="pointer-events-none absolute top-1 left-1 rounded-sm bg-black/45 px-1 text-2xs text-white/90 tabular">{item.number}</span>
            {item.now ? <span className="pointer-events-none absolute top-1 right-1 rounded-sm bg-accent px-1 text-2xs font-medium text-white">Now</span> : null}
            <span className={cn('pointer-events-none absolute inset-x-0 bottom-6 hidden justify-center', rested !== i && 'group-hover/take:flex group-focus-visible/take:flex')}>
              <span className="rounded-sm bg-accent px-1.5 py-0.5 text-2xs font-medium text-white shadow-sm">Keep</span>
            </span>
            <span className="truncate border-t border-line bg-raised px-1.5 py-0.5 text-xs text-fg-muted group-hover/take:text-fg">{item.title}</span>
          </button>
        </Tooltip>
      ))}
    </div>
  )
}

/** The Takes button in the stage's toolbar. */
export function TakesButton() {
  const open = useTakes((s) => s.open)
  return (
    <Tooltip content={open ? 'Hide the takes' : 'Takes: six variations of the effect to choose from (pinned settings stay)'}>
      <Button size="sm" variant={open ? 'secondary' : 'ghost'} icon={Shuffle} aria-pressed={open} onClick={() => useTakes.getState().set({ open: !open })} data-testid="workbench-takes-button">
        Takes
      </Button>
    </Tooltip>
  )
}

/**
 * The workbench's Takes: a strip of variations of the effect under the stage
 * (TakesStrip.tsx). Two kinds fill it:
 *
 *   - takes the engine makes at once, without AI (shared/effects/takes.ts
 *     `makeTakes`): Shuffle is a new seed, "How different" their reach;
 *   - Claude's takes: `view_effect` with `variants` (effect-handlers.ts)
 *     renders them for Claude without writing anything and hands them here
 *     (`showClaudeTakes`), so the person sees the same takes in the strip.
 *
 * Keeping one (`keepTake`) changes the effect to it as one undo step, every
 * field it changed marked as set by hand (pinned). The strip's state lives
 * here; "How different" is remembered between sessions.
 */
import { create } from 'zustand'
import { applyOps, mergeEffect, type EffectRaw, type FieldOp } from '@shared/effects/edit'
import { DEFAULT_TAKE_AMOUNT, keptTake } from '@shared/effects/takes'
import { toast } from '@/components/ui'
import { shellStore } from '@/shell/shell-store'
import { projectStore } from '@/store/project'
import { changeWorkbenchEffect } from './edit'
import { openEffectWorkbench, workbenchStore } from './store'

export type TakesTab = 'engine' | 'claude'

/** Claude's takes of one effect, as `view_effect` `variants` gave them. */
export interface ClaudeTakes {
  /** The effect they are takes of (`builtin:<id>` or a project file). */
  ref: string
  /** The effect's name, for the message when the workbench shows another effect. */
  name: string
  /** Partial effects, merged on the effect as it is when shown and kept (hand-set values stay unless `force`). */
  patches: Record<string, unknown>[]
  force: boolean
  /** The object Claude was asked about (keeping a take of a built-in uses its copy there). */
  ids: string[]
  /** One more each time Claude sends takes (the strip shows the newest). */
  request: number
}

interface TakesState {
  open: boolean
  tab: TakesTab
  seed: number
  /** How different (0..1). */
  amount: number
  claude: ClaudeTakes | null
  set(patch: Partial<Pick<TakesState, 'open' | 'tab' | 'seed' | 'amount'>>): void
  shuffle(): void
}

const STORAGE_KEY = 'effect-workbench.takes.v1'

function storedAmount(): number {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
    const value = raw ? (JSON.parse(raw) as { amount?: unknown }).amount : undefined
    return typeof value === 'number' && value >= 0 && value <= 1 ? value : DEFAULT_TAKE_AMOUNT
  } catch {
    return DEFAULT_TAKE_AMOUNT
  }
}

let requests = 0

export const useTakes = create<TakesState>((set) => ({
  open: false,
  tab: 'engine',
  seed: 1,
  amount: storedAmount(),
  claude: null,
  set: (patch) => set(patch),
  shuffle: () => set((s) => ({ seed: (s.seed * 1103515245 + 12345) % 2147483647 || 1 })),
}))

export const takesStore = useTakes

if (typeof localStorage !== 'undefined') {
  let last = useTakes.getState().amount
  useTakes.subscribe((s) => {
    if (s.amount === last) return
    last = s.amount
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ amount: s.amount }))
    } catch {
      /* storage unavailable */
    }
  })
}

// Another project: Claude's takes belonged to the one before.
if (typeof window !== 'undefined') {
  projectStore.subscribe((state, previous) => {
    if (state.project !== previous.project) useTakes.setState({ claude: null, open: false, tab: 'engine' })
  })
}

/** Whether the workbench shows the effect these takes are of (a built-in, or the copy made from it there). */
export function takesMatch(claude: ClaudeTakes | null): boolean {
  const target = workbenchStore.getState().target
  return !!claude && !!target && (target.ref === claude.ref || target.copiedFrom === claude.ref)
}

/**
 * Claude's takes arrived (`view_effect` `variants`): the strip shows them when the workbench is
 * on that effect; otherwise a message offers to open it there.
 */
export function showClaudeTakes(takes: Omit<ClaudeTakes, 'request'>): void {
  const claude: ClaudeTakes = { ...takes, request: ++requests }
  useTakes.setState({ claude })
  const onScreen = shellStore.getState().screen === 'effect' && takesMatch(claude)
  if (onScreen) {
    useTakes.setState({ open: true, tab: 'claude' })
    return
  }
  const count = takes.patches.length
  toast.info(`Claude made ${count === 1 ? 'a take' : `${count} takes`} of ${takes.name}`, {
    id: 'claude-takes',
    description: 'See them in the effect workbench and keep the one you like.',
    action: {
      label: 'See them',
      onClick: () => {
        openEffectWorkbench(takes.ref, { ids: takes.ids })
        useTakes.setState({ open: true, tab: 'claude' })
      },
    },
  })
}

/** Claude's take merged on the effect as it is now (null when it no longer fits it). */
export function claudeTakeRaw(raw: EffectRaw, claude: ClaudeTakes, index: number): EffectRaw | null {
  const patch = claude.patches[index]
  if (!patch) return null
  const merged = mergeEffect(raw, patch, { force: claude.force })
  return merged.ok ? merged.raw : null
}

/**
 * Keeps a take: the workbench's effect becomes it as one undo step (a built-in becomes the
 * project's own copy first), with what it changed pinned (marked as set by hand).
 */
export function keepTake(label: string, make: (raw: EffectRaw) => EffectRaw | null): boolean {
  return changeWorkbenchEffect(label, (raw) => {
    const next = make(raw)
    return next ? keptTake(raw, next) : null
  })
}

/** Keeps an engine take (its changes on the effect as it is now). */
export function keepEngineTake(index: number, title: string, ops: readonly FieldOp[]): boolean {
  return keepTake(`Keep take ${index + 1}: ${title.toLowerCase()}`, (raw) => applyOps(raw, ops))
}

/** Keeps one of Claude's takes. */
export function keepClaudeTake(index: number): boolean {
  const claude = useTakes.getState().claude
  if (!claude) return false
  return keepTake(`Keep Claude’s take ${index + 1}`, (raw) => claudeTakeRaw(raw, claude, index))
}

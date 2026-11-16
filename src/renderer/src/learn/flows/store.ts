/**
 * Which guided flow is open and where it was started from. A flow started
 * from a character's card puts the result on that character; from a model's
 * menu it starts with that model chosen.
 */
import { create } from 'zustand'

export type FlowId = 'pixel-from-3d'

export interface FlowContext {
  /** Start with this model chosen (a model's menu, the Model section). */
  model?: string
  /** Put the result on these characters instead of adding one ("Use my own art…"). */
  characterIds?: string[]
}

interface FlowState {
  open: FlowId | null
  context: FlowContext
  /** Bumps on every start, so the flow resets. */
  request: number
  start(id: FlowId, context?: FlowContext): void
  close(): void
}

export const useFlows = create<FlowState>((set, get) => ({
  open: null,
  context: {},
  request: 0,
  start: (open, context = {}) => set({ open, context, request: get().request + 1 }),
  close: () => set({ open: null }),
}))

export const FLOW_IDS: readonly FlowId[] = ['pixel-from-3d']

/** Opens a guided flow by id (unknown ids do nothing). */
export function startFlow(id: string, context?: FlowContext): void {
  if ((FLOW_IDS as readonly string[]).includes(id)) useFlows.getState().start(id as FlowId, context)
}

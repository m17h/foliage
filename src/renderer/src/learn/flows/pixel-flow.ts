/**
 * "Pixel character from a 3D model" as five short steps: a model (your file,
 * a built-in body or the AI's), its animations, its look (view, directions,
 * size, style), baking, and placing it as the playable character. Each step
 * is one place of Foliage that already exists (Assets, the animation packs,
 * the pixel-art screen, the 2D character behaviors); the flow only joins
 * them. Pure state, so the order and what each step needs are tested.
 */

export const PIXEL_STEPS = ['model', 'animations', 'look', 'bake', 'place'] as const
export type PixelStep = (typeof PIXEL_STEPS)[number]

export const STEP_TITLES: Record<PixelStep, string> = {
  model: 'Model',
  animations: 'Animations',
  look: 'Look',
  bake: 'Bake',
  place: 'Play it',
}

export type ModelSource = 'project' | 'import' | 'builtin'
export type BakeView = 'side' | 'topdown' | 'isometric'

export interface PixelLook {
  view: BakeView
  directions: 1 | 4 | 8
  /** Height of the character in sprite pixels. */
  height: number
  /** A built-in look id or a project style file; null keeps the recipe's default. */
  style: string | null
}

export interface PixelFlowState {
  step: PixelStep
  model: string | null
  source: ModelSource | null
  /** Clip names to bake; null bakes all of them. */
  clips: string[] | null
  look: PixelLook
  /** Written once baked. */
  recipe: string | null
  sheet: string | null
  /** The character it went on (new or existing). */
  placed: string | null
}

/** The look a kind of game wants: platformers see the side, everything else from above in 8 directions. */
export function defaultLook(kind: 'platformer' | 'top-down' | '3d'): PixelLook {
  if (kind === 'platformer') return { view: 'side', directions: 1, height: 48, style: null }
  return { view: 'topdown', directions: 8, height: 40, style: null }
}

export function initialPixelFlow(kind: 'platformer' | 'top-down' | '3d', model: string | null = null, source: ModelSource | null = null): PixelFlowState {
  return { step: model ? 'animations' : 'model', model, source: model ? (source ?? 'project') : null, clips: null, look: defaultLook(kind), recipe: null, sheet: null, placed: null }
}

/** What a step needs before it can be shown. */
export function canGo(state: PixelFlowState, step: PixelStep): boolean {
  switch (step) {
    case 'model':
      return true
    case 'animations':
    case 'look':
    case 'bake':
      return !!state.model
    case 'place':
      return !!state.sheet
  }
}

/** The step is finished (the strip shows a check). */
export function isDone(state: PixelFlowState, step: PixelStep): boolean {
  switch (step) {
    case 'model':
      return !!state.model
    case 'animations':
      return !!state.model && PIXEL_STEPS.indexOf(state.step) > PIXEL_STEPS.indexOf('animations')
    case 'look':
      return !!state.recipe || PIXEL_STEPS.indexOf(state.step) > PIXEL_STEPS.indexOf('look')
    case 'bake':
      return !!state.sheet
    case 'place':
      return !!state.placed
  }
}

export type PixelFlowAction =
  | { type: 'model'; path: string; source: ModelSource }
  | { type: 'clips'; clips: string[] | null }
  | { type: 'look'; patch: Partial<PixelLook> }
  | { type: 'baked'; recipe: string; sheet: string }
  | { type: 'placed'; id: string }
  | { type: 'go'; step: PixelStep }
  | { type: 'next' }
  | { type: 'back' }

export function pixelFlow(state: PixelFlowState, action: PixelFlowAction): PixelFlowState {
  switch (action.type) {
    case 'model':
      // A different model starts over from its animations: what was chosen belonged to the old one.
      if (action.path === state.model) return { ...state, source: action.source, step: 'animations' }
      return { ...state, model: action.path, source: action.source, clips: null, recipe: null, sheet: null, placed: null, step: 'animations' }
    case 'clips':
      return { ...state, clips: action.clips }
    case 'look': {
      const look = { ...state.look, ...action.patch }
      // A side view has one facing (the game flips it); views from above need four or eight.
      if (action.patch.view === 'side') look.directions = 1
      else if (action.patch.view && look.directions === 1) look.directions = 8
      return { ...state, look }
    }
    case 'baked':
      return { ...state, recipe: action.recipe, sheet: action.sheet, step: 'place' }
    case 'placed':
      return { ...state, placed: action.id }
    case 'go':
      return canGo(state, action.step) ? { ...state, step: action.step } : state
    case 'next': {
      const at = PIXEL_STEPS.indexOf(state.step)
      const next = PIXEL_STEPS[at + 1]
      return next && canGo(state, next) ? { ...state, step: next } : state
    }
    case 'back': {
      const at = PIXEL_STEPS.indexOf(state.step)
      return at > 0 ? { ...state, step: PIXEL_STEPS[at - 1]! } : state
    }
  }
}

/** The usual animations a game character needs, by kind, matched to clip names (first match wins). */
export const USUAL_CLIPS: readonly { want: string; match: RegExp }[] = [
  { want: 'idle', match: /idle|stand/i },
  { want: 'walk', match: /walk/i },
  { want: 'run', match: /run|jog|sprint/i },
  { want: 'jump', match: /jump/i },
  { want: 'attack', match: /attack|slash|punch|sword/i },
  { want: 'hurt', match: /hurt|hit|damage/i },
  { want: 'die', match: /die|death|dead/i },
]

/** Picks the usual set from a model's clips: one per need, keeping the model's order; nothing when none matches. */
export function usualClips(available: readonly string[]): string[] {
  const out: string[] = []
  for (const { match } of USUAL_CLIPS) {
    const found = available.find((c) => match.test(c) && !out.includes(c))
    if (found) out.push(found)
  }
  return available.filter((c) => out.includes(c))
}

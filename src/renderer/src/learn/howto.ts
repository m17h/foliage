/**
 * How-to entries: one plain list of everything a person can make or learn in
 * Foliage, each with where it lives, how to start it by hand, the request
 * "Ask the AI" puts in the chat box, a small picture and the words a newcomer
 * uses for it. The Make place, Find's answers (Mod+K), the "?" help in every
 * section and the AI panel's suggestions all read this one list.
 *
 * Pure data (no React, no stores) so it is searched and tested without a
 * window. Areas add their entries with `registerHowTos` from a file in
 * `learn/entries/` (see `entries/index.ts` and `learn/README.md`).
 */

export type SceneKind = '2d' | '3d'

/** The Make place's groups, in the order it shows them. */
export type MakeGroup = 'character' | 'world' | 'things' | 'look' | 'play' | 'plan'

export const MAKE_GROUPS: readonly { id: MakeGroup; title: string; line: string }[] = [
  { id: 'character', title: 'A character', line: 'Someone to play, drawn, layered, modeled or baked from 3D.' },
  { id: 'world', title: 'A world', line: 'The ground they stand on and the place around them.' },
  { id: 'things', title: 'Things to put in it', line: 'Props, effects, lights and sounds.' },
  { id: 'look', title: 'How it looks', line: 'Moods, weather, materials and light.' },
  { id: 'play', title: 'How it plays', line: 'What things do, the keys, and your own sliders.' },
  { id: 'plan', title: 'A plan', line: 'Story, quests and systems on a board.' },
]

/**
 * What "Make it" (or "Show me where") does. Resolved by `learn/run.ts`:
 * - `command`: a command id of `shell/commands.ts` ("view.sliders");
 * - `add`: an Add menu item id of `shell/add-items.ts` ("effect", "terrain");
 * - `flow`: a guided flow of `learn/flows` ("pixel-from-3d");
 * - `screen`: a full-size screen ("plan", "controls");
 * - `open`: a named opener registered with `registerOpener` (`learn/run.ts`), with an optional argument.
 */
export type HowToAction =
  | { command: string }
  | { add: string }
  | { flow: string }
  | { screen: string }
  | { open: string; arg?: string }

/** The small picture of an entry, drawn by the engine (`learn/Preview.tsx`). */
export type HowToPreview =
  | { kind: 'sprite'; sheet: string; animation?: string }
  | { kind: 'effect'; ref: string; pixel?: boolean }
  | { kind: 'material'; ref: string }
  | { kind: 'terrain'; start: 'hills' | 'island' | 'valley' | 'mountains' | 'flat' }
  | { kind: 'mood'; id: string }
  | { kind: 'demo'; id: string }
  | { kind: 'drawn'; id: string }

/** One step of "Show me": a control to point at and what to say about it. */
export interface TourStep {
  /** CSS selector of the control (an aria-label is the steadiest: `[aria-label="Size in pixels"]`). */
  target: string
  say: string
}

export interface HowTo {
  /** Stable id, "<area>.<thing>": "character.from-3d". */
  id: string
  /** What it is, as a person would name it, sentence case: "Pixel character from a 3D model". */
  title: string
  /** One sentence: what it is and why you would want it. */
  sentence: string
  /** Where it lives by hand, in the labels the person sees, joined by " › ": "Assets › a model's menu › Turn into pixel art…". */
  where: string
  /** The Make place group; leave out for help-only topics (a screen, a section, a panel). */
  group?: MakeGroup
  /** Kinds of game it belongs to; the first is where it is listed first. Leave out for both. */
  modes?: readonly SceneKind[]
  /** Whole phrases a newcomer types or says for it: "dead cells", "3d to sprite", "make it rain". */
  asks: readonly string[]
  /** Single extra words: synonyms, technical names. */
  keywords?: string
  /** "Make it": starts it by hand. */
  make?: HowToAction
  /** "Show me where": goes to the place it lives (when that differs from making it). */
  go?: HowToAction
  /** The request "Ask the AI" puts in the chat box, editable, never sent. */
  ask: string
  /** Its picture. */
  preview?: HowToPreview
  /** When it arrived in Foliage (YYYY-MM-DD): marked New for people who visited the Make place before then. */
  since?: string
  /** "Show me": controls to point at in turn, while its place is open. */
  tour?: readonly TourStep[]
  /** True while it is left out of Make, Find and Learn (an experimental feature switched off in Settings). */
  hidden?: () => boolean
}

const registry = new Map<string, HowTo>()
let version = 0

/** Adds entries (or replaces ones with the same id). Areas call it once from their file in `learn/entries/`. */
export function registerHowTos(entries: readonly HowTo[]): void {
  for (const entry of entries) registry.set(entry.id, entry)
  version++
}

/** Every entry, in registration order (not those hidden right now). */
export function allHowTos(): HowTo[] {
  return [...registry.values()].filter((entry) => !entry.hidden?.())
}

/** Entries were hidden or shown again (a setting changed): memoized lists are rebuilt. */
export function howTosChanged(): void {
  version++
}

export function howTo(id: string): HowTo | undefined {
  return registry.get(id)
}

/** Changes whenever entries are added (for memoizing). */
export function howToVersion(): number {
  return version
}

/** The entry applies to this kind of game. */
export function fitsMode(entry: HowTo, mode: SceneKind): boolean {
  return !entry.modes || entry.modes.includes(mode)
}

/**
 * The Make place's list for a kind of game: each group's entries, the ones
 * for this kind first (in their order), then those that belong to the other
 * kind (shown after, marked with it).
 */
export function makeGroups(entries: readonly HowTo[], mode: SceneKind): { group: (typeof MAKE_GROUPS)[number]; entries: HowTo[]; other: HowTo[] }[] {
  return MAKE_GROUPS.map((group) => {
    const mine = entries.filter((e) => e.group === group.id)
    // Entries listed first for this kind (modes[0]) lead, then those that merely fit it.
    const lead = mine.filter((e) => fitsMode(e, mode) && (!e.modes || e.modes[0] === mode))
    const fit = mine.filter((e) => fitsMode(e, mode) && !lead.includes(e))
    return { group, entries: [...lead, ...fit], other: mine.filter((e) => !fitsMode(e, mode)) }
  }).filter((g) => g.entries.length || g.other.length)
}

/** Entries that arrived after `lastVisit` (YYYY-MM-DD or ms); nothing is new on a first visit (null). */
export function isNew(entry: HowTo, lastVisit: number | null): boolean {
  if (lastVisit === null || !entry.since) return false
  const since = Date.parse(`${entry.since}T00:00:00`)
  return Number.isFinite(since) && since > lastVisit
}

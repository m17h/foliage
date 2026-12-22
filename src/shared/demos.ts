/**
 * Demos: finished little games that ship with the engine, to play, take
 * apart and change. Opening one copies it into a folder of the user's, where
 * it is an ordinary project. Their files live in `src/demos/<id>/`; this is
 * the catalog both processes share.
 */
import type { SceneMode } from './scene'

export const DEMO_IDS = ['what-the-water-kept', 'a-slight-chance-of-me', 'kitepost', 'tidechime', 'lantern-hollow', 'ring-runner'] as const
export type DemoId = (typeof DEMO_IDS)[number]

export interface DemoInfo {
  id: DemoId
  /** Also the name of the copy's folder and project. */
  title: string
  /** One line: what the game is and what the player does. */
  description: string
  mode: SceneMode
}

/** In the order the Welcome screen and the File menu show them: the best looking first. */
export const DEMOS: readonly DemoInfo[] = [
  {
    id: 'what-the-water-kept',
    title: 'What the Water Kept',
    description: 'Steer a small submarine through a drowned town and bring seven keepsakes home.',
    mode: '2d',
  },
  {
    id: 'a-slight-chance-of-me',
    title: 'A Slight Chance of Me',
    description: 'You are a tiny thunderstorm. Rain and zap your way through a small town’s wishes.',
    mode: '3d',
  },
  {
    id: 'kitepost',
    title: 'Kitepost',
    description: 'Double-jump across sky islands to deliver the morning mail.',
    mode: '2d',
  },
  {
    id: 'tidechime',
    title: 'Tidechime',
    description: 'Ring three island bells and echo their song to call a ferry.',
    mode: '3d',
  },
  {
    id: 'lantern-hollow',
    title: 'Lantern Hollow',
    description: 'A lantern-lit pixel-art platformer: gather gems, then reach the portal.',
    mode: '2d',
  },
  {
    id: 'ring-runner',
    title: 'Ring Runner',
    description: 'Run, jump and collect five glowing rings in a small 3D world.',
    mode: '3d',
  },
]

export const isDemoId = (value: unknown): value is DemoId => (DEMO_IDS as readonly unknown[]).includes(value)

export const demoInfo = (id: DemoId): DemoInfo => DEMOS.find((demo) => demo.id === id)!

/** Folder (inside the default projects folder) where demo copies go. */
export const DEMOS_FOLDER = 'Demos'

/** An earlier copy of a demo the user can go back to. */
export interface DemoCopy {
  path: string
  name: string
}

/**
 * The editor's full-size screens, in switcher order. See `CoverScreen.tsx`
 * for how a screen is hosted and how to add one.
 */
import type { ComponentType, ReactNode } from 'react'
import { Brush, Database, Flame, Gamepad2, GalleryThumbnails, GitMerge, Globe, Sparkles, Waypoints, PersonStanding, Wand2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { SpriteEditorHost } from '@/panels/sprites/SpriteEditorHost'
import { PixelStudioHost } from '@/panels/pixel/PixelStudioHost'
import { Spinner } from '@/components/ui'
import { lazyView } from '@/lib/lazy-view'
import type { CommandId } from './commands'
import type { ScreenId } from './shell-store'

const screen = (label: string, load: () => Promise<{ default: ComponentType }>) =>
  lazyView(load, <div className="flex h-full items-center justify-center"><Spinner label={'Opening ' + label} /></div>)

// Only the active editor needs its panels. Project stores and save guards
// remain resident, so switching screens never suspends pending work.
const DataScreen = screen('Data', () => import('@/game-data/DataScreen').then(m => ({ default: m.DataScreen })))
const BringInScreen = screen('Bring into my game', () => import('@/experiments/BringInScreen').then(m => ({ default: m.BringInScreen })))
const MakeScreen = screen('Make', () => import('@/learn/MakeScreen').then(m => ({ default: m.MakeScreen })))
const BoardScreen = screen('Plan', () => import('@/panels/board/BoardScreen').then(m => ({ default: m.BoardScreen })))
const ControlsScreen = screen('Controls', () => import('@/panels/controls/ControlsScreen').then(m => ({ default: m.ControlsScreen })))
const BakeScreen = screen('Pixel art', () => import('@/panels/bake/BakeScreen').then(m => ({ default: m.BakeScreen })))
const CharacterScreen = screen('the character', () => import('@/panels/character/CharacterScreen').then(m => ({ default: m.CharacterScreen })))
const WorkbenchScreen = screen('Effect workbench', () => import('@/effects/workbench/WorkbenchScreen').then(m => ({ default: m.WorkbenchScreen })))

export interface ScreenSpec {
  id: ScreenId
  /** Short name in the title-bar switcher. */
  label: string
  icon: LucideIcon
  /** Tooltip: what the screen is for, in plain words. */
  description: string
  /** Command that shows the screen (its shortcut is shown in the tooltip); none for screens opened for one file. */
  command?: CommandId
  /** Listed in the title-bar switcher (screens opened from elsewhere, like an editor for one file, are not). */
  inSwitcher: boolean
  /**
   * Escape returns to the world (default true). Off for screens that use
   * Escape themselves: Controls (Escape is a bindable key there) and editors
   * with their own steps (cancel, deselect, then close).
   */
  escapeLeaves?: boolean
  /** The screen's content; the world (scene editor) has none, it is always there. */
  render?: () => ReactNode
}

export const SCREENS: readonly ScreenSpec[] = [
  {
    id: 'world',
    label: 'World',
    icon: Globe,
    description: 'World: arrange your scene and play the game',
    command: 'view.world',
    inSwitcher: true,
  },
  {
    // Everything a person can make, with "Make it" and "Ask the AI" (learn/MakeScreen.tsx).
    id: 'make',
    label: 'Make',
    icon: Wand2,
    description: 'Make: see everything you can make, start it yourself or hand it to the AI',
    command: 'view.make',
    inSwitcher: true,
    render: () => <MakeScreen />,
  },
  {
    id: 'plan',
    label: 'Plan',
    icon: Waypoints,
    description: 'Plan: map out story, quests and systems on boards you and the AI share',
    command: 'view.plan',
    inSwitcher: true,
    render: () => <BoardScreen />,
  },
  {
    id: 'controls',
    label: 'Controls',
    icon: Gamepad2,
    description: 'Controls: keys and controller buttons',
    command: 'view.controls',
    inSwitcher: true,
    escapeLeaves: false,
    render: () => <ControlsScreen />,
  },
  {
    // The game's tables (items, enemies, levels...) and inventories (game-data/DataScreen.tsx).
    id: 'data',
    label: 'Data',
    icon: Database,
    description: 'Data: items, enemies, levels and anything else your game has, with their stats',
    command: 'view.data',
    inSwitcher: true,
    render: () => <DataScreen />,
  },
  {
    id: 'sprites',
    label: 'Sprite sheet',
    icon: GalleryThumbnails,
    description: 'Sprite sheet: frames and animations of one image',
    inSwitcher: false,
    escapeLeaves: false,
    render: () => <SpriteEditorHost />,
  },
  {
    id: 'bake',
    label: 'Pixel art',
    icon: Sparkles,
    description: 'Pixel art from a 3D model: animated sprites in every direction',
    inSwitcher: false,
    render: () => <BakeScreen />,
  },
  {
    id: 'pixel',
    label: 'Pixel Studio',
    icon: Brush,
    description: 'Pixel Studio: draw and animate pixel art, with the AI drawing beside you',
    inSwitcher: false,
    escapeLeaves: false,
    render: () => <PixelStudioHost />,
  },
  {
    id: 'character',
    label: 'Character',
    icon: PersonStanding,
    description: 'Character: build a layered character from parts and animate it',
    inSwitcher: false,
    escapeLeaves: false,
    render: () => <CharacterScreen />,
  },
  {
    // One effect on its own: watch it, scrub it, move it, and change every part of it (effects/workbench).
    id: 'effect',
    label: 'Effect workbench',
    icon: Flame,
    description: 'Effect workbench: see one effect on its own and change every part of it',
    inSwitcher: false,
    render: () => <WorkbenchScreen />,
  },
  {
    // What an experiment changed, to bring into the game part by part (experiments/BringInScreen.tsx).
    id: 'bringIn',
    label: 'Bring into my game',
    icon: GitMerge,
    description: 'Bring into my game: choose the parts of an experiment you want in your game',
    inSwitcher: false,
    render: () => <BringInScreen />,
  },
]

export function screenSpec(id: ScreenId): ScreenSpec {
  return SCREENS.find((screen) => screen.id === id) ?? SCREENS[0]!
}

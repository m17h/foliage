/**
 * Play menu › Less shaking and flashing: the player's "Shaking and flashing"
 * setting (the game's Settings screen: full, less, off) for Play of the open
 * project, so the person can turn effects' shake and flashes down while they
 * test without opening the game's menu. It is the same setting the game keeps
 * (`game.settings`, key `shaking`), so the two always agree.
 */
import { create } from 'zustand'
import { SHAKING_SETTING, shakingLevel, type ShakingLevel } from '@shared/effects/impact'
import { projectStore } from '@/store/project'
import { playSettingValue } from './saved-progress'

interface ShakingState {
  level: ShakingLevel
}

export const usePlayShaking = create<ShakingState>(() => ({ level: 'full' }))

const projectPath = () => projectStore.getState().project?.path ?? null

/** Reads the setting again (the project changed, the game sent its settings, the editor changed it). */
export function playSettingChanged(): void {
  const path = projectPath()
  usePlayShaking.setState({ level: path ? shakingLevel(playSettingValue(path, SHAKING_SETTING)) : 'full' })
}

if (typeof window !== 'undefined') {
  let last: string | null = null
  projectStore.subscribe((state) => {
    const next = state.project?.path ?? null
    if (next === last) return
    last = next
    playSettingChanged()
  })
  last = projectPath()
  playSettingChanged()
}

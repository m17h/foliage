import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'

/** The project and scene open now: where a call landed when it arrived. */
export function landing(): { project: string | null; scene: string | null } {
  return { project: projectStore.getState().project?.path ?? null, scene: sceneStore.getState().path }
}

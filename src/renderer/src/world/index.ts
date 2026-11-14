/**
 * World building: reusable objects (saved objects placed many times and
 * kept linked), placing things on surfaces, the place brush and the
 * arranging tools. See shared/objects for the file formats.
 */
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { focusStore } from './focus'
import { startFileUndo } from './file-undo'
import { linkContext, objectLibrary, startObjectLibrary } from './library'
import { placingStore } from './placing-store'
import { worldViewport } from './viewport-tools'
import * as actions from './actions'
import { startCollapsingCopies } from './collapse'
import { hiddenStore, startHiddenTracking } from './hidden'
import { trackSceneLook } from './scene-io'
import { repeatStore } from './repeat-store'
import { runCommand, type CommandId } from '@/shell/commands'

export function startWorldBuilding(): () => void {
  const stops = [startObjectLibrary(), startFileUndo(), startCollapsingCopies(), startHiddenTracking(), trackSceneLook()]
  if (DEV_HOOKS) {
    // For scripted checks (scripts/shot.mjs).
    ;(window as unknown as { __foliageWorld?: unknown }).__foliageWorld = { actions, library: objectLibrary, placing: placingStore, focus: focusStore, viewport: worldViewport, linkContext, repeat: repeatStore, hidden: hiddenStore, run: (id: CommandId) => runCommand(id) }
  }
  return () => {
    for (const stop of stops) stop()
  }
}

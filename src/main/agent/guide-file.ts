/**
 * The complete engine reference written into projects (`.foliage/ENGINE_GUIDE.md`):
 * the guide's sections plus the reference topics generated from tool schemas
 * (terrain, layered materials, sound and music), so every `engine_reference` topic an agent in
 * the editor can read is also there for agents working outside it.
 */
import { buildEngineGuideFile } from '../../shared/agent-guide'
import { terrainReference } from './terrain-tools'
import { tilemapReference } from './tilemap-tools'
import { materialsReference } from './surface-tools'
import { musicCodeReference } from '../../shared/music/code/guide'
import { musicCraftReference } from '../../shared/music/craft'
import { musicReference } from '../../shared/music/guide'
import { realInstrumentsReference } from '../../shared/music/real-instruments'
import { soundAsCodeReference, soundHelpersReference, soundRecordingsReference } from '../../shared/program/guide'

export function engineGuideFileText(): string {
  return buildEngineGuideFile([terrainReference(), tilemapReference(), materialsReference(), soundAsCodeReference(), soundHelpersReference(), soundRecordingsReference(), `${musicReference()}\n${realInstrumentsReference()}`, musicCraftReference(), musicCodeReference()])
}

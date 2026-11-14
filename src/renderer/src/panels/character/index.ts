/**
 * The layered-character editor: build a character from parts and animate it
 * (`*.rig.json`, see `@shared/rig`). Opened with `openCharacterEditor(path)`;
 * shows as the `character` screen beside the agent panel.
 */
export { CharacterScreen } from './CharacterScreen'
export { openCharacterEditor, characterStore, useCharacter } from './character-store'
export { openNewCharacterDialog } from './NewCharacterDialog'

/** Tags whose facts are complete when made: a selection in the Pixel Studio, a character's gear slot, a problem from the Console. */
import { Brush, CircleAlert, PersonStanding } from 'lucide-react'
import { openCharacterEditor } from '@/panels/character/character-store'
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { editorStore } from '@/store/editor'
import { registerTagKind } from '../registry'

registerTagKind<{ path: string }>({ kind: 'pixel', word: 'Pixel art', icon: Brush, open: ({ path }) => openPixelStudio(path) })
registerTagKind<{ path: string }>({ kind: 'gear', word: 'Gear', icon: PersonStanding, open: ({ path }) => openCharacterEditor(path) })
registerTagKind<{ id: string }>({ kind: 'problem', word: 'Problem', icon: CircleAlert, open: () => editorStore.getState().showBottomTab('console') })

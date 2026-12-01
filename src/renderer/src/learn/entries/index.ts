/**
 * Every how-to entry file, imported once for its `registerHowTos` call.
 * An area adds its own file here (one line), never edits another area's.
 * The format is in `../howto.ts` and `../README.md`.
 */
import './core'
import './places'
import './gameplay'
import './tilemaps'
import './splats'
import './behavior-lists'
import './paths'
import './navigation'
import './code'
import './events'
import './joints'
import './sequences'

export { CORE_HOWTOS } from './core'
export { PLACE_HOWTOS, placeTopic } from './places'

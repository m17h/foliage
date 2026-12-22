/** A song or sound with only some of its parts (or tracks) heard, as loud as they are among the others. Nothing of it is ever written to a file. */
import { isProgram } from './format'

type Doc = Record<string, unknown>
type Named = { name: string } & Doc

const listOf = (value: unknown): Named[] => (Array.isArray(value) ? value.filter((v): v is Named => typeof (v as Named | null)?.name === 'string') : [])

/** The layer the chosen tracks are in: of its audio only that one is to be played. Null: all of it. */
export const SOLO_LAYER = 'only these'

/**
 * `all`: the names of every part it has, as it was made. A song with tracks is mastered as a whole and
 * its chosen tracks come as a layer of their own, so they are as loud as they are in the song.
 */
export function soloed(doc: Doc, names: readonly string[], all: readonly string[]): { doc: Doc; layer: string | null } {
  const chosen = new Set(names.map((n) => n.toLowerCase()))
  const hears = (name: string): boolean => chosen.has(name.toLowerCase())
  const without = ({ layer: _layer, ...item }: Named): Named => item as Named
  if (!isProgram(doc)) {
    const tracks = listOf(doc.tracks).map((t) => (hears(t.name) ? { ...t, layer: SOLO_LAYER, mute: false } : without(t)))
    return { doc: { ...doc, tracks, layers: [{ name: SOLO_LAYER }] }, layer: SOLO_LAYER }
  }
  const { layers: _layers, ...rest } = doc
  const parts = listOf(doc.parts).map(without)
  const missing = all.filter((name) => !parts.some((p) => p.name.toLowerCase() === name.toLowerCase())).map((name): Named => ({ name }))
  return { doc: { ...rest, parts: [...parts, ...missing].map((p) => ({ ...p, mute: !hears(p.name) })) }, layer: null }
}

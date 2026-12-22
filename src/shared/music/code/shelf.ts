import type { HandedSound, SoundShelf } from './sounds'

/** A shelf over whole sounds: `get` gives one by its id. */
export function shelfOf(get: (id: string) => HandedSound | null | undefined): SoundShelf {
  return {
    length: (id) => get(id)?.left.length ?? null,
    take: ({ id, from, to }) => {
      const sound = get(id)
      return sound ? { scale: sound.scale, left: sound.left.slice(from, to), right: sound.right?.slice(from, to) ?? null } : null
    },
  }
}

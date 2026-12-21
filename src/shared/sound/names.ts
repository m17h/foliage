/**
 * Songs and sounds are listed by name in the Data screen, so each needs a real one. This says
 * what is wrong with a name in words an agent (or a person) can act on. Used by the agent tools and
 * by the check on written files; files that already exist always open whatever they are called.
 */

/** Words that say what kind of thing it is, not which one. */
const GENERIC = new Set(
  ('sound sounds sfx fx effect effects audio song songs music track tune melody theme loop bgm background ost score untitled unnamed new my the a an of and for game ' +
    'test testing example sample demo temp tmp placeholder todo default name noname thing item file asset clip recording main final copy version ver v draft misc stuff something ' +
    'one two three first second number no nr').split(' '),
)

/** What is wrong with the name of a song or sound, or null when it is a real, descriptive one. */
export function soundNameProblem(name: unknown, kind: 'song' | 'sound' = 'song'): string | null {
  const examples = kind === 'song' ? '"Lantern Street at dusk", "Boss: the iron stag"' : '"Rusty gate creak", "Coin pickup, bright"'
  const ask = `Give the ${kind} a real name that says what it is, like ${examples}: people find, play and swap it by that name on the Sounds page.`
  if (typeof name !== 'string' || !name.trim()) return `The ${kind} has no name. ${ask}`
  const words = name.toLowerCase().match(/\p{L}+/gu) ?? []
  if (words.length === 0) return `"${name.trim()}" says nothing about the ${kind}. ${ask}`
  if (words.every((word) => GENERIC.has(word) || word.length < 2)) return `"${name.trim()}" is a generic name. ${ask}`
  return null
}

/** "Lantern Street at dusk" -> "lantern-street-at-dusk": the file a name gets. */
export function soundSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  return slug || 'untitled'
}

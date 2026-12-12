/** Tags are a list of short strings; anything else stays generic custom data. */
export function isTagList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

/** "player, enemy , ,boss" -> ["player", "enemy", "boss"], without duplicates. */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))]
}

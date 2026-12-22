/** What a zod schema says at one place of the data: for errors that name what is allowed there, and for reading what was meant (repair-input.ts). */
import { z } from 'zod'

export type Json = Record<string, unknown>

/** JSON Schema of a zod schema, as the MCP server would list it. */
export function jsonOf(schema: z.ZodType): Json {
  return z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Json
}

/** The alternatives of a discriminated union by their discriminator value (`op: "rect"`). */
export function branches(s: Json, key: string): Map<string, Json> {
  const out = new Map<string, Json>()
  for (const b of ((s.anyOf ?? s.oneOf) as Json[] | undefined) ?? []) {
    const d = (b.properties as Record<string, Json> | undefined)?.[key]
    const value = d && ('const' in d ? d.const : Array.isArray(d.enum) && d.enum.length === 1 ? d.enum[0] : undefined)
    if (typeof value === 'string') out.set(value, b)
  }
  return out
}

/** The JSON schema at a path of the data (following arrays, records, shared definitions and the matching union branch). */
export function schemaAt(root: Json, path: readonly PropertyKey[], data: unknown): Json | null {
  const known = (s: Json | null | undefined): Json | null => {
    for (let i = 0; s && typeof s.$ref === 'string' && i < 8; i++) {
      const at = s.$ref.replace(/^#\/?/, '')
      s = at ? at.split('/').reduce<unknown>((o, key) => (o as Json | undefined)?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], root) as Json | undefined : root
    }
    return s ?? null
  }
  let s: Json | null = known(root)
  let d: unknown = data
  for (const key of path) {
    if (!s) return null
    s = known(pickBranch(s, d))!
    if (s.type === 'array') s = known(Array.isArray(s.prefixItems) ? ((s.prefixItems as Json[])[Number(key)] ?? null) : (s.items as Json))
    else s = known((s.properties as Record<string, Json> | undefined)?.[String(key)] ?? (typeof s.additionalProperties === 'object' ? (s.additionalProperties as Json) : null))
    d = d && typeof d === 'object' ? (d as Record<PropertyKey, unknown>)[key] : undefined
  }
  return s ? known(pickBranch(s, d)) : null
}

/** For a union, the alternative the data meant (same `op` / `kind` / `type` value), else the first object one. */
function pickBranch(s: Json, d: unknown): Json {
  const alts = (s.anyOf ?? s.oneOf) as Json[] | undefined
  if (!alts) return s
  if (d && typeof d === 'object') {
    for (const key of ['op', 'kind', 'type', 'mode']) {
      const value = (d as Record<string, unknown>)[key]
      if (typeof value !== 'string') continue
      const hit = branches(s, key).get(value)
      if (hit) return hit
    }
  }
  return alts.find((a) => a.type === 'object' || a.properties || a.$ref) ?? s
}

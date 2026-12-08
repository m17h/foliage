/**
 * Small tool definitions without losing precision. Claude Code sends every
 * tool's description and JSON schema to the model, so detailed parameter
 * catalogs (pixel ops, character edits, bake settings, board cards) cost
 * thousands of tokens whether or not they are used. Here:
 *
 *  - `compactTool` lists the big fields loosely in the wire schema (an array
 *    of objects, an object), validates the call against the full zod schema
 *    in the handler, and answers a mistake with what is allowed at that spot
 *    (the fields of that op with their types, the op names...), so a model
 *    recovers in one retry, as with schema validation.
 *  - `referenceText` renders the full schema as compact text from the same
 *    zod definitions (always in sync), served on demand by the
 *    `engine_reference` tool (see reference-tool.ts).
 *
 * A budget test (tool-budget.test.ts) keeps every tool small.
 */
import { tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

type Shape = Record<string, z.ZodType>
type Json = Record<string, unknown>

/** JSON Schema of a zod schema, as the MCP server would list it. */
function jsonOf(schema: z.ZodType): Json {
  return z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Json
}

// --- rendering schemas as text ---------------------------------------------------------------

function typeText(s: Json, depth = 0): string {
  if (!s || typeof s !== 'object') return 'any'
  if ('const' in s) return JSON.stringify(s.const)
  if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join('|')
  const alts = (s.anyOf ?? s.oneOf) as Json[] | undefined
  if (alts) return alts.map((a) => typeText(a, depth)).join(' | ')
  const type = s.type
  if (type === 'array') {
    if (Array.isArray(s.prefixItems)) return `[${(s.prefixItems as Json[]).map((i) => typeText(i, depth)).join(', ')}]`
    return `${wrap(typeText(s.items as Json, depth))}[]`
  }
  if (type === 'object') {
    const props = s.properties as Record<string, Json> | undefined
    if (props && Object.keys(props).length) {
      if (depth >= 2) return `{${Object.keys(props).join(', ')}}`
      const required = new Set((s.required as string[] | undefined) ?? [])
      return `{ ${Object.entries(props).map(([k, v]) => `${k}${required.has(k) ? '' : '?'}: ${typeText(v, depth + 1)}`).join(', ')} }`
    }
    if (s.additionalProperties && typeof s.additionalProperties === 'object') return `{ [name]: ${typeText(s.additionalProperties as Json, depth + 1)} }`
    return 'object'
  }
  if (type === 'integer') return 'int'
  if (Array.isArray(type)) return type.join('|')
  return typeof type === 'string' ? type : 'any'
}
const wrap = (t: string) => (/[| ]/.test(t) && !t.startsWith('{') && !t.startsWith('[') ? `(${t})` : t)

/** One line per field: `- name?: type: description`. */
function fieldLines(s: Json, indent = ''): string[] {
  const props = (s.properties as Record<string, Json> | undefined) ?? {}
  const required = new Set((s.required as string[] | undefined) ?? [])
  return Object.entries(props).map(([k, v]) => `${indent}- ${k}${required.has(k) ? '' : '?'}: ${typeText(v, 1)}${v.description ? `: ${v.description}` : ''}`)
}

/** The alternatives of a discriminated union by their discriminator value (`op: "rect"`). */
function branches(s: Json, key: string): Map<string, Json> {
  const out = new Map<string, Json>()
  for (const b of ((s.anyOf ?? s.oneOf) as Json[] | undefined) ?? []) {
    const d = (b.properties as Record<string, Json> | undefined)?.[key]
    const value = d && ('const' in d ? d.const : Array.isArray(d.enum) && d.enum.length === 1 ? d.enum[0] : undefined)
    if (typeof value === 'string') out.set(value, b)
  }
  return out
}

/**
 * Compact text reference of a schema: an object's fields, or for a union of
 * ops each op with its fields (`rect: x, y, w, h, color, fill?...`).
 */
export function referenceText(title: string, schema: z.ZodType, options: { discriminator?: string; intro?: string; omit?: readonly string[] } = {}): string {
  const json = jsonOf(schema)
  const lines = [`## ${title}`, ...(options.intro ? [options.intro] : [])]
  const item = json.type === 'array' ? (json.items as Json) : json
  const ops = options.discriminator ? branches(item, options.discriminator) : new Map<string, Json>()
  if (ops.size) {
    for (const [name, b] of ops) {
      const props = { ...((b.properties as Record<string, Json>) ?? {}) }
      delete props[options.discriminator!]
      for (const k of options.omit ?? []) delete props[k]
      const required = new Set((b.required as string[] | undefined) ?? [])
      lines.push(`- ${name}${b.description ? `: ${b.description}` : ''}`)
      for (const [k, v] of Object.entries(props)) lines.push(`    ${k}${required.has(k) ? '' : '?'}: ${typeText(v, 1)}${v.description ? `: ${v.description}` : ''}`)
    }
  } else lines.push(...fieldLines(item))
  return lines.join('\n')
}

// --- helpful validation errors ------------------------------------------------------------------

/** The JSON schema at a path of the data (following arrays, records and the matching union branch). */
function schemaAt(root: Json, path: readonly PropertyKey[], data: unknown): Json | null {
  let s: Json | null = root
  let d: unknown = data
  for (const key of path) {
    if (!s) return null
    s = pickBranch(s, d)
    if (s.type === 'array') s = Array.isArray(s.prefixItems) ? ((s.prefixItems as Json[])[Number(key)] ?? null) : (s.items as Json)
    else s = ((s.properties as Record<string, Json> | undefined)?.[String(key)] ?? (typeof s.additionalProperties === 'object' ? (s.additionalProperties as Json) : null))
    d = d && typeof d === 'object' ? (d as Record<PropertyKey, unknown>)[key] : undefined
  }
  return s ? pickBranch(s, d) : null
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
  return alts.find((a) => a.type === 'object' || a.properties) ?? s
}

const describeValue = (v: unknown) => (v === undefined ? 'nothing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : JSON.stringify(v).slice(0, 40))

const pathText = (path: readonly PropertyKey[]) => path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '') || '(the call)'

/** Readable errors for a failed parse: what is wrong where, and what is allowed there. */
export function explainIssues(error: z.ZodError, schema: z.ZodType, data: unknown, topic?: string | ((path: readonly PropertyKey[]) => string | undefined)): string {
  const json = jsonOf(schema)
  const lines: string[] = []
  for (const issue of error.issues.slice(0, 8)) {
    const where = pathText(issue.path)
    let text = `${where}: ${issue.message}`
    if (issue.code === 'unrecognized_keys') {
      const at = schemaAt(json, issue.path, data)
      const props = at?.properties as Record<string, Json> | undefined
      if (props) text += `. Allowed here: ${typeText(at!, 0)}`
    } else if (issue.code === 'invalid_union' || /discriminator|union/i.test(issue.message)) {
      const at = schemaAt(json, issue.path, data)
      const names = at ? [...branches(at, 'op').keys(), ...branches(at, 'kind').keys()] : []
      if (names.length) text += `. Allowed ops: ${names.join(', ')}`
    } else if (issue.path.length) {
      const parent = schemaAt(json, issue.path.slice(0, -1), data)
      const field = parent ? schemaAt(json, issue.path, data) : null
      if (field && !/expected/i.test(issue.message)) text += ` (expected ${typeText(field, 1)})`
      else if (field && issue.code === 'invalid_type') text = `${where}: expected ${typeText(field, 1)}, got ${describeValue((issue as { input?: unknown }).input)}`
      if (parent?.properties && issue.code === 'invalid_type' && (issue as { input?: unknown }).input === undefined) text += `. Fields here: ${typeText(parent, 1)}`
    }
    lines.push(text)
  }
  if (error.issues.length > 8) lines.push(`... and ${error.issues.length - 8} more`)
  const named = typeof topic === 'function' ? topic(error.issues[0]?.path ?? []) : topic
  if (named) lines.push(`Full field list: engine_reference("${named}").`)
  return `Invalid input, nothing was changed:\n${lines.map((l) => `- ${l}`).join('\n')}`
}

// --- compact tools ---------------------------------------------------------------------------

const unwrapOptional = (field: z.ZodType): z.ZodType => {
  const f = field as unknown as { unwrap?: () => z.ZodType; def?: { type?: string } }
  return f.def?.type === 'optional' && f.unwrap ? f.unwrap() : field
}

/** The field names of an object schema as "{a, b?, c?}" (or "{ [name]: {...} }" for records), '' otherwise. */
function keyList(s: Json | undefined): string {
  if (!s) return ''
  const alts = (s.anyOf ?? s.oneOf) as Json[] | undefined
  if (alts) return alts.map(keyList).filter(Boolean).join(' | ')
  const props = s.properties as Record<string, Json> | undefined
  if (props && Object.keys(props).length) {
    const required = new Set((s.required as string[] | undefined) ?? [])
    // Required fields first; long lists stop at nine names (the reference topic and a wrong field's error list them all).
    const keys = Object.keys(props).sort((a, b) => Number(required.has(b)) - Number(required.has(a)))
    const shown = keys.length > 10 ? keys.slice(0, 9) : keys
    return '{' + shown.map((k) => k + (required.has(k) ? '' : '?')).join(', ') + (shown.length < keys.length ? ', …' : '') + '}'
  }
  if (s.additionalProperties && typeof s.additionalProperties === 'object') {
    const inner = keyList(s.additionalProperties as Json)
    return inner ? '{ [name]: ' + inner + ' }' : ''
  }
  return ''
}

/** A loose stand-in for a big field in the wire schema (same optionality; the description names the item fields). */
function loose(field: z.ZodType, note: string): z.ZodType {
  const optional = field.safeParse(undefined).success
  const json = jsonOf(unwrapOptional(field))
  note ||= field.description ?? (json.description as string | undefined) ?? ''
  // string | [{...}] style unions: the array alternative decides the shape.
  const alts = (json.anyOf ?? json.oneOf) as Json[] | undefined
  const arrayAlt = alts?.find((a) => a.type === 'array')
  const isArray = json.type === 'array' || !!arrayAlt
  const items = json.type === 'array' ? (json.items as Json) : arrayAlt ? (arrayAlt.items as Json) : json
  const isObject = items && (items.type === 'object' || !!items.properties || !!items.anyOf || !!items.oneOf || !!items.additionalProperties)
  const fields = isObject && !branches(items, 'op').size ? keyList(items) : ''
  const text = (fields ? note + (isArray ? ' Items: ' : ' Fields: ') + fields : note).trim()
  let base: z.ZodType = isArray ? (isObject ? z.array(z.record(z.string(), z.unknown())) : z.array(z.unknown())) : isObject ? z.record(z.string(), z.unknown()) : z.unknown()
  // Scalar alternatives stay as they are (preview: true | {...}).
  const scalars = ((json.anyOf ?? json.oneOf) as Json[] | undefined)?.map((a) => a.type).filter((t): t is string => t === 'boolean' || t === 'string' || t === 'number' || t === 'integer') ?? []
  const kinds = [...new Set(scalars.map((t) => (t === 'integer' ? 'number' : t)))].map((t) => (t === 'boolean' ? z.boolean() : t === 'string' ? z.string() : z.number()))
  if (kinds.length) base = z.union([...kinds, base] as unknown as [z.ZodType, z.ZodType])
  const nullable = field.safeParse(null).success
  const withNull = nullable ? base.nullable() : base
  const described = text ? withNull.describe(text) : withNull
  return optional ? described.optional() : described
}

/**
 * An object field sent with its own property names, each big property
 * (arrays of objects, nested objects) loosened with the names of its fields.
 */
function shallow(field: z.ZodType): z.ZodType {
  const optional = field.safeParse(undefined).success
  let inner = unwrapOptional(field) as unknown as { shape?: Shape; def?: { type?: string; innerType?: z.ZodType }; description?: string }
  const description = (inner as { description?: string }).description ?? field.description
  if (!inner.shape && inner.def?.innerType) inner = inner.def.innerType as never
  const shape = inner.shape
  if (!shape) return field
  const out: Shape = {}
  for (const [key, prop] of Object.entries(shape)) {
    const json = jsonOf(unwrapOptional(prop))
    const items = json.type === 'array' ? (json.items as Json) : json
    const big = items && (items.type === 'object' || items.properties || items.additionalProperties || ((items.anyOf ?? items.oneOf) as Json[] | undefined)?.some((a) => a.type === 'object'))
    out[key] = big ? loose(prop, (json.description as string | undefined) ?? '') : prop
  }
  const obj = z.object(out)
  const described = description ? obj.describe(description) : obj
  return optional ? described.optional() : described
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

/**
 * A tool whose big fields are sent compactly and validated against the full
 * shape before `handler` runs: `loose` fields become an array of
 * objects / an object described by `note` plus their item field names;
 * `shallow` object fields keep their property names with loosened values.
 */
export function compactTool<S extends Shape>(
  name: string,
  description: string,
  shape: S,
  /** topic: the reference topic named under a wrong input; topics: another one for a field's own mistakes. */
  options: { loose?: Partial<Record<keyof S, string>>; shallow?: (keyof S)[]; topic?: string; topics?: Partial<Record<keyof S, string>> },
  handler: (args: z.infer<z.ZodObject<S>>) => Promise<{ content: Content[]; isError?: boolean }>,
): SdkMcpToolDefinition<any> {
  const full = z.strictObject(shape)
  const wire: Shape = {}
  for (const [key, field] of Object.entries(shape)) {
    const note = options.loose?.[key as keyof S]
    wire[key] = note !== undefined ? loose(field, note) : options.shallow?.includes(key as keyof S) ? shallow(field) : field
  }
  return tool(name, description, wire, async (args) => {
    const parsed = full.safeParse(args)
    const topic = (path: readonly PropertyKey[]) => options.topics?.[path[0] as keyof S] ?? options.topic
    if (!parsed.success) return { isError: true, content: [{ type: 'text', text: explainIssues(parsed.error, full, args, topic) }] }
    return handler(parsed.data as z.infer<z.ZodObject<S>>)
  })
}

/** "rect {x, y, w, h, color}" per op: the op names with their required fields (the rest are in the reference). */
export function opSummary(schemas: readonly z.ZodType[], skip: readonly string[] = ['op']): string {
  return schemas
    .map((s) => {
      const shape = (s as unknown as { shape: Shape }).shape
      const name = (shape.op as unknown as { value: string }).value
      const required = Object.entries(shape).filter(([k, v]) => !skip.includes(k) && !v.safeParse(undefined).success).map(([k]) => k)
      return required.length ? `${name} {${required.join(', ')}}` : name
    })
    .join('; ')
}

// --- slim listing -------------------------------------------------------------------------------

const SIZE_ONLY = new Set(['$schema', 'minLength', 'maxLength', 'minItems', 'maxItems', 'additionalItems'])
const UNBOUNDED = Number.MAX_SAFE_INTEGER

/**
 * A listed JSON Schema without keywords that only bound sizes (string
 * lengths, list lengths, zod's +-2^53 integer range, the $schema URI, the
 * defaults `propertyNames: {type: "string"}` and `additionalProperties: {}`). Calls are still validated
 * against the full zod schema, and a call over a bound is answered with the
 * bound, so the model learns it when it matters instead of in every prompt.
 */
export function slimSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(slimSchema)
  if (!value || typeof value !== 'object') return value
  const out: Json = {}
  for (const [key, v] of Object.entries(value as Json)) {
    if (SIZE_ONLY.has(key)) continue
    if ((key === 'minimum' || key === 'maximum') && typeof v === 'number' && Math.abs(v) >= UNBOUNDED) continue
    if (key === 'propertyNames' && v && typeof v === 'object' && Object.keys(v).length === 1 && (v as Json).type === 'string') continue
    if (key === 'additionalProperties' && v && typeof v === 'object' && !Object.keys(v).length) continue
    // Strictness stays in the handler's check (an unknown field is answered with the allowed ones).
    if (key === 'additionalProperties' && v === false) continue
    // Tuples: the SDK lists zod tuples in the draft-07 form (`items: [..]`), which is not valid
    // JSON Schema 2020-12. Claude Code drops a tool whose schema fails the 2020-12 meta-schema, so
    // every tool with a [x, y, z] field (create_entity, place_objects...) was missing from sessions.
    if (key === 'items' && Array.isArray(v)) { out.prefixItems = v.map(slimSchema); continue }
    out[key] = key === 'properties' || key === '$defs' || key === 'definitions'
      ? Object.fromEntries(Object.entries(v as Json).map(([k, s]) => [k, slimSchema(s)]))
      : slimSchema(v)
  }
  return out
}

type ListHandler = (request: unknown, extra: unknown) => Promise<{ tools: { inputSchema?: unknown }[] }>

/**
 * Makes an SDK MCP server list its tools with slim schemas (see slimSchema).
 * The SDK builds the listing in its bundled McpServer; this wraps that
 * handler. If a future SDK moves it, the listing is simply unchanged (and
 * tool-budget.test.ts fails, showing it).
 */
export function slimToolListing<T extends { instance?: unknown }>(server: T): T {
  const handlers = (server.instance as { server?: { _requestHandlers?: Map<string, ListHandler> } } | undefined)?.server?._requestHandlers
  const list = handlers?.get('tools/list')
  if (!handlers || !list) return server
  handlers.set('tools/list', async (request, extra) => {
    const result = await list(request, extra)
    return { ...result, tools: result.tools.map((t) => ({ ...t, inputSchema: slimSchema(t.inputSchema) })) }
  })
  // A call the SDK refuses before the tool runs (a required field missing: ui_screen({})) is answered
  // in the same plain words as the tools' own checks, not as the raw list of zod issues.
  const call = (handlers as unknown as Map<string, CallHandler>).get('tools/call')
  const registered = (server.instance as { _registeredTools?: Record<string, { inputSchema?: z.ZodType }> } | undefined)?._registeredTools
  if (call && registered) {
    ;(handlers as unknown as Map<string, CallHandler>).set('tools/call', async (request, extra) => {
      const result = await call(request, extra)
      const text = result?.content?.[0]?.text
      if (!result?.isError || typeof text !== 'string' || !text.includes('Input validation error')) return result
      const { name, arguments: args } = (request as { params: { name: string; arguments?: unknown } }).params
      const schema = registered[name]?.inputSchema
      const parsed = schema?.safeParse(args ?? {})
      if (!schema || !parsed || parsed.success) return result
      return { isError: true, content: [{ type: 'text', text: explainIssues(parsed.error, schema, args ?? {}).replace('Invalid input, nothing was changed:', `Invalid input for ${name}, nothing was changed:`) }] }
    })
  }
  return server
}

type CallHandler = (request: unknown, extra: unknown) => Promise<{ isError?: boolean; content?: { type: string; text?: string }[] }>

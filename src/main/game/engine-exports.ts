/**
 * What `engine` exports, read from the runtime's sources (index.ts and the
 * files it re-exports), so a build warning about a missing import can say
 * what is there: `import { TopDownMotor } from 'engine'` is answered with
 * the closest exports, and an engine behavior's name with how behaviors are
 * used (attached in the scene, not imported).
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { nearestNames } from '../../shared/nearest'

const cache = new Map<string, { names: string[]; behaviors: string[] }>()

function moduleFile(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec)
  for (const candidate of [`${base}.ts`, join(base, 'index.ts'), base]) if (existsSync(candidate) && candidate.endsWith('.ts')) return candidate
  return null
}

function collect(file: string, seen: Set<string>, out: Set<string>): void {
  if (seen.has(file)) return
  seen.add(file)
  let text: string
  try { text = readFileSync(file, 'utf8') } catch { return }
  for (const m of text.matchAll(/export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|function\*?|class|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/g)) out.add(m[1]!)
  for (const m of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of m[1]!.split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!.trim()
      if (/^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default') out.add(name)
    }
  }
  for (const m of text.matchAll(/export\s+\*\s+from\s+['"]([^'"]+)['"]/g)) {
    const next = moduleFile(file, m[1]!)
    if (next) collect(next, seen, out)
  }
}

/** Exported names of the runtime (types included) and the engine behaviors' names. */
export function engineExports(runtimeDir: string): { names: string[]; behaviors: string[] } {
  const hit = cache.get(runtimeDir)
  if (hit) return hit
  const names = new Set<string>()
  collect(join(runtimeDir, 'index.ts'), new Set(), names)
  let behaviors: string[] = []
  try { behaviors = readdirSync(join(runtimeDir, 'builtin')).filter((f) => /^[A-Z]\w*\.ts$/.test(f)).map((f) => f.slice(0, -3)) } catch { /* none */ }
  const result = { names: [...names].sort(), behaviors }
  cache.set(runtimeDir, result)
  return result
}

const MISSING = /^Import "([\w$]+)" will always be undefined because there is no matching export in "([^"]+)"/

/**
 * A clearer text for esbuild's "will always be undefined" warning on an
 * `engine` import, or null when the warning is about something else.
 */
export function explainMissingEngineImport(text: string, runtimeDir: string): string | null {
  const m = MISSING.exec(text)
  if (!m) return null
  const [, name, from] = m
  if (from !== 'engine' && from !== 'play-runtime:engine' && !/runtime[\\/]index\.ts$/.test(from!)) return null
  const { names, behaviors } = engineExports(runtimeDir)
  if (behaviors.includes(name!)) {
    return `${text}. ${name} is an engine behavior, not an export: attach it to an object in the scene ("behaviors": { "${name}": {} }, or set_up_character), and read its parameters with check_game_code({behaviors: true}); game code reaches it with entity.get('${name}').`
  }
  const near = nearestNames(name!, names, 5)
  return `${text}. "engine" has no export "${name}".${near.length ? ` Closest exports: ${near.join(', ')}.` : ''} The engine's behaviors (${behaviors.join(', ')}) are attached in scenes, not imported. Do not read the engine's source to find out: engine_reference("characters") and engine_reference("physics") describe what game code can use.`
}

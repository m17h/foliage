/**
 * The files a program is made of: its own, those it imports (project files, by path), and the
 * recordings and sound files it names. All of it is read from the text, without running anything,
 * so a sound is made again when one of them changes and says where its material is from.
 */
import { cleanPath, insideProject, isSoundFile } from '../music/code/sounds'
import { recordingNames } from '../music/recorded'
import { isProgram } from './format'
import { RECORDINGS } from './recordings'

/** Files one program may import. */
const MOST_FILES = 200

const IMPORTS = /(?:^|[\n;}])\s*(?:import|export)\s*(?:[\w$*{][^'"`;]*?\bfrom\s*)?['"]([^'"\n]+)['"]/g

/** The project files a piece of code may mean by an import: as written, then with the endings people leave out. */
export function importCandidates(from: string, name: string): string[] {
  const relative = /^\.{1,2}\//.test(name)
  const steps = (relative ? `${from.slice(0, Math.max(0, from.lastIndexOf('/')))}/${name}` : name.replace(/^\//, '')).split('/')
  const out: string[] = []
  for (const step of steps) {
    if (step === '' || step === '.') continue
    if (step !== '..') out.push(step)
    else if (out.pop() === undefined) return []
  }
  const path = out.join('/')
  return path ? [path, `${path}.js`, `${path}.mjs`, `${path}.ts`, `${path}.json`, `${path}/index.js`] : []
}

export const importedNames = (code: string): string[] => [...code.matchAll(IMPORTS)].map((m) => m[1]!)

/** The program and everything it imports, by path. `read` gives null for a file that is not there. */
export async function readProgram(entry: string, read: (file: string) => Promise<string | null> | string | null): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  const main = cleanPath(entry)
  const text = await read(main)
  if (text === null) return files
  files[main] = text
  const look = [main]
  while (look.length && Object.keys(files).length < MOST_FILES) {
    const from = look.pop()!
    if (from.endsWith('.json')) continue
    for (const name of importedNames(files[from]!)) {
      const candidates = importCandidates(from, name).filter(insideProject)
      if (candidates.some((c) => Object.hasOwn(files, c))) continue
      for (const file of candidates) {
        const found = /\.(?:js|mjs|ts|json)$/i.test(file) ? await read(file) : null
        if (found === null) continue
        files[file] = found
        look.push(file)
        break
      }
    }
  }
  return files
}

/** What a program needs from outside its frame, put into the frame under names no file has: complete without the project. */
export interface Supplied {
  $code?: Record<string, string>
  /** A hash of every sound file it plays (left out: missing). */
  $sounds?: Record<string, string>
}

export const programCode = (doc: unknown): string | null => {
  const code = (doc as { code?: unknown } | null)?.code
  return isProgram(doc) && typeof code === 'string' ? cleanPath(code) : null
}

const quoted = (text: string): Set<string> => new Set([...text.matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.){1,300})\1/g)].map((m) => m[2]!))

/** The recordings and sound files a program names, when it plays any. */
export function programSounds(files: Record<string, string> | undefined): { recordings: string[]; files: string[] } {
  const text = Object.entries(files ?? {}).filter(([path]) => !path.endsWith('.json')).map(([, code]) => code).join('\n')
  if (!/\b(?:sample|recording)\s*\(/.test(text)) return { recordings: [], files: [] }
  const names = quoted(text)
  const bases = new Set([...names].map((n) => n.split('/')[0]!))
  return {
    recordings: [...recordingNames().filter((n) => bases.has(n)), ...Object.keys(RECORDINGS).filter((n) => names.has(n))],
    files: [...new Set([...names].map((n) => cleanPath(n.trim())).filter((n) => !n.includes('${') && isSoundFile(n)))].sort(),
  }
}

/** The sound files a program (its code in it) plays or is put together from. */
export function programSoundFiles(doc: unknown): string[] {
  const { parts, $code } = (doc ?? {}) as { parts?: unknown } & Supplied
  const own = Array.isArray(parts) ? parts.flatMap((p) => { const file = (p as { file?: unknown } | null)?.file; return typeof file === 'string' ? [cleanPath(file)] : [] }) : []
  return [...new Set([...own, ...programSounds($code).files])].filter(insideProject)
}

/** The frame with everything it needs in it. */
export function supply<T extends object>(doc: T, code: Record<string, string>, hash: (file: string) => string | null): T & Supplied {
  const whole = { ...doc, $code: code }
  const sounds = Object.fromEntries(programSoundFiles(whole).flatMap((file) => { const found = hash(file); return found ? [[file, found]] : [] }))
  return { ...whole, $sounds: sounds }
}

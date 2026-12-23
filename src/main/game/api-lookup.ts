/**
 * The engine's API by name: what `engine_reference(["Mover", "Entity.data"])` answers. It reads the
 * same declarations the project's code is checked with (engine-types.ts), so it is never behind them,
 * and agents need not search `.d.ts` files by hand.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface Declaration {
  name: string
  kind: string
  /** Its comment and text as declared. */
  text: string
  /** Engine-relative file, e.g. "runtime/api". */
  file: string
  /** Game code gets it with `import { … } from 'engine'`. */
  exported: boolean
}

const START = /^(?:export )?(?:declare )?(?:abstract )?(class|interface|type|const|function|enum)\s+([\w$]+)/
/** Characters of one declaration shown whole; a longer one shows its members without their notes. */
const WHOLE = 7000
const MOST = 14_000

/** The top-level declarations of one `.d.ts` file (as the compiler writes them: at the start of a line). */
export function declarationsOf(text: string, file: string, exported: ReadonlySet<string>): Declaration[] {
  const out: Declaration[] = []
  let doc: string[] = []
  let inDoc = false
  let open: { name: string; kind: string; lines: string[] } | null = null
  const close = () => {
    if (open) out.push({ name: open.name, kind: open.kind, text: open.lines.join('\n').trimEnd(), file, exported: exported.has(open.name) })
    open = null
  }
  for (const line of text.split(/\r?\n/)) {
    if (inDoc || line.startsWith('/**')) {
      if (!inDoc) {
        close()
        doc = []
      }
      doc.push(line)
      inDoc = !line.includes('*/')
      continue
    }
    const start = START.exec(line)
    if (start) {
      close()
      open = { kind: start[1]!, name: start[2]!, lines: [...doc, line] }
      doc = []
    } else if (/^(?:import|export)\b/.test(line)) {
      close()
      doc = []
    } else if (open) open.lines.push(line)
  }
  close()
  return out
}

interface Member { name: string; text: string }

/** The members of a class or interface, each with its note. */
export function membersOf(declaration: Declaration): Member[] {
  const out: Member[] = []
  let note: string[] = []
  let inNote = false
  let open: { name: string; lines: string[] } | null = null
  const close = () => {
    if (open) out.push({ name: open.name, text: open.lines.join('\n') })
    open = null
  }
  for (const line of declaration.text.split('\n')) {
    if (inNote || /^ {4}\/\*\*/.test(line)) {
      if (!inNote) {
        close()
        note = []
      }
      note.push(line)
      inNote = !line.includes('*/')
      continue
    }
    const start = /^ {4}(?!private\b)(?:(?:readonly|static|get|set|protected) )*([\w$]+|\[)/.exec(line)
    if (start) {
      close()
      open = { name: start[1]!, lines: [...note, line] }
      note = []
    } else if (/^ {5,}/.test(line) || /^ {4}[})\]]/.test(line)) open?.lines.push(line)
    else {
      close()
      note = []
    }
  }
  close()
  return out
}

export class ApiIndex {
  private readonly byName = new Map<string, Declaration[]>()
  constructor(readonly all: readonly Declaration[]) {
    for (const d of all) {
      const key = d.name.toLowerCase()
      this.byName.set(key, [...(this.byName.get(key) ?? []), d])
    }
    // What game code imports first, then the engine's public files.
    const rank = (d: Declaration) => (d.exported ? 0 : 2) + (/\bapi$/.test(d.file) ? 0 : 1)
    for (const list of this.byName.values()) list.sort((a, b) => rank(a) - rank(b))
  }

  private named(name: string): Declaration[] {
    const list = this.byName.get(name.toLowerCase()) ?? []
    const exact = list.filter((d) => d.name === name)
    // Something of the same name inside the engine is not what was asked for.
    const best = exact.length ? exact : list
    return best.some((d) => d.exported) ? best.filter((d) => d.exported) : best
  }

  /** The type a member leads to ("game.sound" is Sounds), so "game.sound.play" can be followed. */
  private typeOf(member: Member): Declaration | null {
    const line = member.text.split('\n').find((l) => /^ {4}[\w$]/.test(l)) ?? ''
    for (const word of line.replace(/^[^:]*:/, '').match(/[A-Z][\w$]+/g) ?? []) {
      const found = this.named(word)[0]
      if (found && (found.kind === 'interface' || found.kind === 'class')) return found
    }
    return null
  }

  /** What `name` is: a type, a function, "Type.member", "game.sound.play", or a member's bare name. Null: nothing of that name. */
  find(name: string): string | null {
    const parts = name.replace(/\(.*$/, '').replace(/^engine\./, '').split(/[.#]/).filter(Boolean)
    const own = this.named(parts[0] ?? '')
    if (own.length && parts.length === 1) return own.slice(0, 3).map((d) => this.show(d)).join('\n\n')
    if (own.length) {
      for (const start of own) {
        let at: Declaration | null = start
        for (const [i, part] of parts.slice(1).entries()) {
          const members: Member[] = at ? membersOf(at).filter((m) => m.name.toLowerCase() === part.toLowerCase()) : []
          if (!members.length) break
          if (i === parts.length - 2) return `${at!.name}.${members[0]!.name} (${where(at!)})\n${members.map((m) => m.text).join('\n')}${this.usedBy(members)}`
          at = this.typeOf(members[0]!)
        }
      }
    }
    // A member's name alone: every public type that has it.
    const last = parts.at(-1) ?? ''
    const hits = this.all.filter((d) => d.exported).flatMap((d) => membersOf(d).filter((m) => m.name === last).map((m) => ({ d, m })))
    if (!hits.length) return null
    const missed = own.length && parts.length > 1 ? `${own[0]!.name} has no "${parts.slice(1).join('.')}". "${last}" is a member of:\n\n` : ''
    return missed + hits.slice(0, 8).map(({ d, m }) => `${d.name}.${m.name} (${where(d)})\n${m.text}`).join('\n\n')
  }

  /** The option types a member takes, so one question is enough. */
  private usedBy(members: readonly Member[]): string {
    const names = new Set(members.flatMap((m) => m.text.match(/\b[A-Z]\w*(?:Options|Settings|Spec|Params)\b/g) ?? []))
    const found = [...names].slice(0, 3).flatMap((n) => this.named(n).slice(0, 1))
    return found.length ? `\n\n${found.map((d) => this.show(d)).join('\n\n')}` : ''
  }

  private show(d: Declaration): string {
    const text = withoutPrivate(d.text)
    const head = `${d.name} (${where(d)})`
    if (text.length <= WHOLE) return `${head}\n${text}`
    const lines = text.replace(/^ {4}\/\*\*[\s\S]*?\*\/\n/gm, '')
    return `${head}. Without the notes of its members; ask for one ("${d.name}.${membersOf(d)[0]?.name ?? 'member'}") to read them.\n${lines.length > MOST ? `${lines.slice(0, MOST)}\n…` : lines}`
  }

  /** Names near to one that is not there. */
  near(name: string): string[] {
    const wanted = (name.split('.').at(-1) ?? name).toLowerCase()
    if (wanted.length < 3) return []
    return [...new Set(this.all.filter((d) => d.exported && (d.name.toLowerCase().includes(wanted) || (d.name.length > 3 && wanted.includes(d.name.toLowerCase())))).map((d) => d.name))].slice(0, 12)
  }
}

const where = (d: Declaration): string => (d.exported ? "import from 'engine'" : `engine internals, ${d.file}`)
const withoutPrivate = (text: string): string => text.replace(/^(?: {4}\/\*\*(?:(?!\*\/)[\s\S])*\*\/\n)? {4}private .*\n/gm, '')

const indexes = new Map<string, Promise<ApiIndex>>()

/** The index of a types pack (its folder is named after its content). */
export function apiIndex(packDir: string): Promise<ApiIndex> {
  let index = indexes.get(packDir)
  if (!index) {
    index = read(join(packDir, 'node_modules', 'engine'))
    indexes.set(packDir, index)
    index.catch(() => indexes.delete(packDir))
  }
  return index
}

async function read(engine: string): Promise<ApiIndex> {
  const files = (await readdir(engine, { recursive: true })).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.d.ts')).sort()
  const texts = new Map(await Promise.all(files.map(async (f) => [f, await readFile(join(engine, f), 'utf8')] as const)))
  const exported = exportedNames(texts)
  return new ApiIndex(files.flatMap((f) => declarationsOf(texts.get(f)!, f.replace(/\.d\.ts$/, ''), exported)))
}

/** The names `import { … } from 'engine'` has, following `export *`. */
function exportedNames(texts: ReadonlyMap<string, string>): Set<string> {
  const out = new Set<string>()
  const seen = new Set<string>()
  const visit = (file: string) => {
    const text = texts.get(file)
    if (seen.has(file) || text === undefined) return
    seen.add(file)
    for (const m of text.matchAll(/^export (?:type )?\{([^}]*)\}/gm)) for (const part of m[1]!.split(',')) {
      const name = part.trim().split(/\s+as\s+/).at(-1)?.replace(/^type /, '')
      if (name) out.add(name)
    }
    if (file !== 'runtime/index.d.ts') for (const line of text.split(/\r?\n/)) {
      const own = line.startsWith('export ') ? START.exec(line) : null
      if (own) out.add(own[2]!)
    }
    for (const m of text.matchAll(/^export \* from '(\.[^']+)'/gm)) {
      const parts = file.split('/').slice(0, -1)
      for (const step of m[1]!.split('/')) {
        if (step === '..') parts.pop()
        else if (step !== '.') parts.push(step)
      }
      const path = parts.join('/')
      visit(texts.has(`${path}.d.ts`) ? `${path}.d.ts` : `${path}/index.d.ts`)
    }
  }
  visit('runtime/index.d.ts')
  return out
}

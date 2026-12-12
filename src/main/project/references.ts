import { posix } from 'node:path'
import { BEHAVIORS_DIR } from '@shared/play'
import { isBehaviorFile } from '../game/entry'
import { checkCode } from './script-references'

export const SCRIPT = /\.[cm]?[jt]sx?$/i

interface Links {
  paths: Set<string>
  behaviors: Set<string>
}

/** A bounded comparison feeds this index only the documents and scripts it
 * can review. Resolve names after the scan so file order never matters. */
export class ProjectReferences {
  private readonly links = new Map<string, Links>()
  private readonly definitions = new Map<string, string | null>()
  readonly uncertain = new Set<string>()

  constructor(private readonly candidates: ReadonlySet<string>, private readonly files: ReadonlySet<string>) {}

  scan(source: string, text: string | null) {
    if (!text) return
    if (SCRIPT.test(source)) this.script(source, text)
    else if (source.endsWith('.json')) {
      try { this.document(source, JSON.parse(text)) } catch { this.uncertain.add(source) }
    }
  }

  document(source: string, root: unknown, key = source) {
    const paths = new Set<string>(), behaviors = new Set<string>()
    // Sheet image and Pixel Studio export paths are local to the document.
    const sibling = /\.(?:sprite|pixel)\.json$/i.test(source)
    const stack = [root]
    while (stack.length) {
      const value = stack.pop()
      if (typeof value === 'string') {
        if (value.length > 2000 || !/\.[a-z0-9]{1,12}$/i.test(value)) continue
        const path = sibling ? posix.join(posix.dirname(source), value) : value.replace(/^\.\//, '')
        if (this.candidates.has(path)) paths.add(path)
      } else if (value && typeof value === 'object') {
        const used = (value as { components?: { behaviors?: unknown } }).components?.behaviors
        if (used && typeof used === 'object' && !Array.isArray(used)) {
          for (const name of Object.keys(used)) behaviors.add(name)
        }
        for (const child of Object.values(value)) stack.push(child)
      }
    }
    this.links.set(key, { paths, behaviors })
  }

  private script(source: string, text: string) {
    const paths = new Set<string>()
    const uncertain = () => this.uncertain.add(source)
    const add = (file: string) => {
      const path = file.replaceAll('\\', '/').replace(/^\.\//, '')
      if (this.candidates.has(path)) paths.add(path)
    }
    const dependency = (specifier: string) => {
      if (!/^\.{1,2}\//.test(specifier)) return
      const file = posix.join(posix.dirname(source), specifier)
      if (this.files.has(file)) return add(file)
      const resolved = ['', '/index'].flatMap(base => ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json']
        .map(ext => file + base + ext).filter(path => this.files.has(path)))
      if (resolved.length === 1) add(resolved[0]!)
      else uncertain()
    }
    let name: string | undefined
    try {
      if (!checkCode(source, text, add, uncertain, { dependency, behavior: value => { name = value } })) uncertain()
    } catch {
      uncertain()
      return
    }
    if (name && source.startsWith(BEHAVIORS_DIR + '/') && isBehaviorFile(posix.basename(source))) {
      // Two definitions can also be a module moved in the same operation.
      // Never infer which one will be loaded from a bare name in a scene.
      if (this.definitions.has(name)) {
        this.definitions.set(name, null)
        uncertain()
      } else this.definitions.set(name, source)
    }
    this.links.set(source, { paths, behaviors: new Set() })
  }

  paths(key: string): Set<string> {
    const links = this.links.get(key)
    const result = new Set(links?.paths)
    if (links) for (const name of links.behaviors) {
      const file = this.definitions.get(name)
      if (file && this.candidates.has(file)) result.add(file)
    }
    return result
  }
}

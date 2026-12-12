import { watch, type FSWatcher } from 'node:fs'
import type { EnginePaths } from './engine-paths'
import type { PlayRuntime } from './play-runtime'

type Compilation = Promise<() => PlayRuntime>

/** A single build of the installed engine. Never retain a project compiler,
 * game source, live values, game frame or esbuild context here. Watch first
 * so a change during compilation also prevents reuse on the next open. */
export class PlayRuntimeCache {
  private entry?: { key: string; build: Compilation; watchers: FSWatcher[] }

  get(engine: EnginePaths, compile: () => Compilation): Compilation {
    const roots = [engine.runtimeDir, engine.sharedDir, engine.nodeModulesDir]
    const key = JSON.stringify(roots)
    if (this.entry?.key === key) return this.entry.build
    this.clear()
    // Windows and macOS support native recursive watching. Avoid a watcher
    // per directory in a development dependency tree on other platforms.
    if (process.platform !== 'win32' && process.platform !== 'darwin') return compile()
    const watchers: FSWatcher[] = []
    const invalidate = () => {
      if (this.entry?.watchers === watchers) this.clear()
    }
    try {
      for (const root of roots) {
        const watcher = watch(root, { recursive: true, persistent: false }, invalidate)
        watcher.on('error', invalidate)
        watchers.push(watcher)
      }
    } catch {
      for (const watcher of watchers) watcher.close()
      return compile()
    }
    const build = Promise.resolve().then(compile)
    this.entry = { key, build, watchers }
    void build.catch(invalidate)
    return build
  }

  get active(): boolean { return !!this.entry }

  clear(): void {
    const entry = this.entry
    this.entry = undefined
    for (const watcher of entry?.watchers ?? []) watcher.close()
  }
}

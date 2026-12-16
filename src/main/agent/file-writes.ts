/**
 * What happens around every project file an AI writes itself, the same for
 * both providers: Claude Code's Write / Edit / MultiEdit (hooks in host.ts) and
 * Codex's write_file / edit_file / delete_file (codex-files.ts).
 *
 * Before: a change to something the user locked is refused (scene-lock-guard.ts),
 * and the first change to a file another conversation is working on, or that the
 * user just changed by hand, is held. After: the file is recorded as this
 * reply's (Undo, the other conversations) and checked as the editor reads it.
 */
import { relative, resolve, sep } from 'node:path'
import { typeReportAfterChange } from '../game/type-report'
import { isToolFolder, unsavedFolder } from '../project/folders'
import { checkWrittenFile, WriteBefore } from './file-check-hook'
import { insideProject, object } from './mapping'
import { checkSceneWrite, SceneWriteGuard } from './scene-lock-guard'

export interface WriteCall {
  id: string
  /** Claude's tool names, for both providers. */
  name: string
  input: unknown
  /** The sub-agent making it, if one does. */
  helper?: string
}

interface Deps {
  /** Its name, for what the user is told. */
  ai: 'Claude' | 'Codex'
  notice(text: string, tone?: 'error' | 'info'): void
  /** Why a first change to this file is held (conversations.ts), or null. */
  clash(path: string, helper?: string): string | null
  wrote(path: string, call: WriteCall): void
}

const say = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A project file a write names, project-relative (null: outside the project). */
function writtenPath(toolInput: unknown, cwd: string): string | null {
  const file = object(toolInput).file_path
  if (typeof file !== 'string' || !file || !insideProject(file, cwd)) return null
  return relative(resolve(cwd), resolve(cwd, file)).split(sep).join('/')
}

/** One reply's file writes. */
export class FileWrites {
  private readonly texts = new WriteBefore()
  private readonly scenes: SceneWriteGuard

  constructor(private readonly cwd: string, private readonly deps: Deps) {
    this.scenes = new SceneWriteGuard(cwd, (kept) => deps.notice(`${deps.ai}'s version of a scene that touched your locked things was kept in ${kept} (you can open or delete it).`, 'info'))
  }

  /** Whether the write would be refused, without starting it: the user is not asked about one that can't happen. */
  async check({ name, input, helper }: Omit<WriteCall, 'id'>): Promise<string | null> {
    return await this.unsaved(input) ?? await this.locks(async () => (await checkSceneWrite(name, input, this.cwd)).refusal) ?? this.held(input, helper)
  }

  /** Right before the write: the refusal, or null to let it run (then call `after`, `failed` or `cancel`). */
  async before(call: WriteCall): Promise<string | null> {
    // A UI document's text before the write: what the user set by hand must survive it (file-check.ts).
    await this.texts.before(call.id, call.name, call.input, this.cwd).catch(() => undefined)
    const refusal = await this.unsaved(call.input) ?? await this.locks(() => this.scenes.before(call.id, call.name, call.input)) ?? this.held(call.input, call.helper)
    if (refusal) this.cancel(call.id)
    return refusal
  }

  /** The file was written: what the AI should know about it, or null when all is well. */
  async after(call: WriteCall): Promise<string | null> {
    // One that got through anyway (its result could not be worked out beforehand): what it did to locked things is put back.
    return await this.failed(call) ?? await checkWrittenFile(call.name, call.input, this.cwd, typeReportAfterChange, this.texts.take(call.id)).catch(() => null)
  }

  /** The write reported an error, but may have changed the file. */
  async failed(call: WriteCall): Promise<string | null> {
    const path = writtenPath(call.input, this.cwd)
    if (path) this.deps.wrote(path, call)
    try {
      return await this.scenes.after(call.id)
    } catch (error) {
      this.deps.notice(`Couldn't check whether ${this.deps.ai}'s last write changed things you locked (${say(error)}). Check that scene.`)
      return `Whether this write changed things the user locked could not be checked (${say(error)}). Tell the user, and check the scene.`
    }
  }

  /** Nothing was written after all. */
  cancel(id: string): void {
    this.texts.take(id)
    this.scenes.drop(id)
  }

  dispose(): void {
    this.scenes.dispose()
  }

  /** A scene whose locks can't be checked is refused too (never let through unchecked). */
  private async locks(refusal: () => Promise<string | null>): Promise<string | null> {
    try { return await refusal() } catch (error) {
      this.deps.notice(`${this.deps.ai}'s change to a scene was refused because your locks in it couldn't be checked (${say(error)}).`)
      return `Not done: the user's locks in this scene could not be checked (${say(error)}), so the write was refused. Try again; if it keeps failing, tell the user.`
    }
  }

  /** Installed packages, caches, history and huge output folders have no restore points: nothing an AI writes there could be undone. */
  private async unsaved(input: unknown): Promise<string | null> {
    const path = writtenPath(input, this.cwd)
    const folder = path && await unsavedFolder(this.cwd, path)
    return folder ? `Not done: ${path} is in ${folder}, which ${isToolFolder(folder.split('/').at(-1)!) ? 'other programs fill' : 'is too big for restore points'}, so Undo could not bring it back. Put the game's own files in another folder.` : null
  }

  private held(input: unknown, helper?: string): string | null {
    const path = writtenPath(input, this.cwd)
    return path ? this.deps.clash(path, helper) : null
  }
}

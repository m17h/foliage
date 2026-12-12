/** Recent successful Play reads. This is evidence about one run, never
 * authority to read a file or a reason to block a deliberate removal. */
export class PlayUsage {
  private runs = new Map<string, { frame: string; files: Set<string> }>()

  start(project: string, frame: string) {
    if (!/^age-game-play-\d+$/.test(frame)) return
    this.runs.delete(project)
    if (this.runs.size >= 4) this.runs.delete(this.runs.keys().next().value!)
    this.runs.set(project, { frame, files: new Set() })
  }

  loaded(project: string, frame: string, file: string) {
    const run = this.runs.get(project)
    if (!run || run.frame !== frame || file.length > 1024 || run.files.size >= 4096) return
    run.files.add(file)
  }

  saw(project: string, file: string): boolean {
    return this.runs.get(project)?.files.has(file) ?? false
  }
}

export const playUsage = new PlayUsage()

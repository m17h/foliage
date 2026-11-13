/**
 * Ending hung game processes.
 *
 * The game page runs in its own renderer process (it is a different site
 * from the editor). When a game is stuck in an endless loop and the editor
 * removes its frame, Chromium keeps that process spinning for about ten
 * seconds, and a new game frame of the same site would be placed in the same
 * stuck process. So the renderer reports frames it believes are hung, and
 * their processes are ended here before the next game frame is created.
 *
 * Healthy frames are never ended: Chromium reuses their process for the next
 * game, and ending it mid-reuse would break the new frame.
 */

/** OS process of every game frame that committed a game page, by frame name. */
const processByFrame = new Map<string, number>()
const MAX_TRACKED = 64

export function trackGameFrame(name: string, pid: number): void {
  if (!name || !Number.isSafeInteger(pid) || pid <= 0) return
  processByFrame.delete(name)
  processByFrame.set(name, pid)
  while (processByFrame.size > MAX_TRACKED) {
    const oldest = processByFrame.keys().next().value
    if (oldest === undefined) break
    processByFrame.delete(oldest)
  }
}

/** Processes to end for these frames: never the editor's renderer or this process. */
export function processesFor(
  names: readonly unknown[],
  tracked: ReadonlyMap<string, number>,
  protectedPids: readonly number[],
): number[] {
  const out = new Set<number>()
  for (const name of names) {
    if (typeof name !== 'string') continue
    const pid = tracked.get(name)
    if (pid && !protectedPids.includes(pid)) out.add(pid)
  }
  return [...out]
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Ends the processes of the named (removed, hung) game frames and resolves
 * once they have exited, plus a short pause so Chromium notices before the
 * next frame is created. Resolves with how many were ended.
 */
export async function endGameFrames(names: readonly unknown[], editorPid: number): Promise<number> {
  const pids = processesFor(names.slice(0, 20), processByFrame, [editorPid, process.pid])
  for (const name of names) if (typeof name === 'string') processByFrame.delete(name)
  for (const [name, pid] of processByFrame) if (pids.includes(pid)) processByFrame.delete(name)
  let ended = 0
  for (const pid of pids) {
    try {
      process.kill(pid)
      ended++
    } catch {
      // Already exited.
    }
  }
  if (ended === 0) return 0
  const deadline = Date.now() + 3000
  while (pids.some(alive) && Date.now() < deadline) await sleep(50)
  await sleep(250)
  return ended
}

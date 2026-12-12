/** The game can keep responding when Chromium suspends animation frames in
 * a covered editor. Keep a timer as a fallback and remove the losing wakeup. */
export async function waitForPlayState(ready: () => boolean, ms: number): Promise<boolean> {
  const end = performance.now() + ms
  while (!ready()) {
    const remaining = end - performance.now()
    if (remaining <= 0) return false
    await new Promise<void>(resolve => {
      const frame = requestAnimationFrame(() => {
        clearTimeout(timer)
        resolve()
      })
      const timer = setTimeout(() => {
        cancelAnimationFrame(frame)
        resolve()
      }, Math.min(50, remaining))
    })
  }
  return true
}

/** Only the private recording can advance this clock. Wall time never
 * enters the simulation. A scene load suspends the current batch, including
 * its acknowledgement, until it is safe to send another key or snapshot. */
export class ReplayClock {
  private frame = -1
  private batch?: { requestId: number; target: number }

  request(requestId: number, ticks: number) {
    if (this.batch || !Number.isInteger(ticks) || ticks < 0 || ticks > 15) return
    this.batch = { requestId, target: Math.max(0, this.frame) + ticks }
  }

  pump(tick: (now: number) => void, loading: () => boolean) {
    const batch = this.batch
    if (!batch || loading()) return
    while (this.frame < batch.target) {
      tick(++this.frame * 1000 / 60)
      if (loading()) return
    }
    this.batch = undefined
    return batch.requestId
  }
}

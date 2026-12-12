/** Pure calculations used by the isolated memory benchmark. */
export function memoryPlan(options: { memory?: boolean; 'memory-smoke'?: boolean; 'memory-control'?: string; cycles?: string; 'gc-every'?: string; 'no-editor-gc'?: boolean; stress?: boolean; trace?: boolean }):
  | { mode: 'hour'; warmup: number; durationMs: number }
  | { mode: 'control'; control: 'idle' | 'switch' | 'play' | 'mixed'; warmup: number; cycles: number; gc?: number; passive?: true }
  | { mode: 'smoke'; warmup: number; cycles: number }
  | null
export function describeSeries(values: readonly (number | null)[]): {
  first: number; last: number; peak: number; thirds?: number[]; increasing?: boolean
} | null
export function processHistory(): {
  observe(snapshot: {
    editorPid: number; playPids?: readonly number[]; inspectPids?: readonly number[]
    processes: readonly { pid: number; creationTime: number; type: string; privateKiB?: number | null }[]
  }, stopped: boolean): void
  report(): { pid: number; creationTime: number; type: string; roles: string[]; stoppedSamples: number; stoppedPrivateMiB: ReturnType<typeof describeSeries> }[]
}
export function privateByRole(snapshot: {
  editorPid: number
  processes: readonly { pid: number; type: string; privateKiB?: number | null }[]
}): {
  browserPrivateMiB: number | null; gpuPrivateMiB: number | null; utilityPrivateMiB: number | null
  otherRenderers: number; otherRendererPrivateMiB: number | null
}
export function footprint(processes: readonly { workingSetKiB: number; privateKiB?: number | null; type: string }[]): {
  processes: number; workingSetMiB: number; privateMiB: number | null; gpuProcessWorkingSetMiB: number | null
}

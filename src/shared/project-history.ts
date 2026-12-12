export type CheckpointReason = 'before-reply' | 'after-reply' | 'before-undo' | 'experiment' | 'manual'
export interface HistoryPicture {
  scene: string
  image: string
}
export interface HistoryPoint {
  id: string
  createdAt: number
  reason: CheckpointReason
  count: number
  changed: number | null
  sample: string[]
  unavailable: number
  picture?: HistoryPicture
}
export interface ProjectHistory {
  points: HistoryPoint[]
  maxPoints: number
  bytes: number
  maxBytes: number
}

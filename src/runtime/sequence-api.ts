/**
 * Public types of sequences (`game.sequence(...)`): a Sequence object's
 * timeline (its `sequence` component, made in the editor's timeline or by
 * the AI) played from game code. The Sequence behavior plays them from
 * links and when a scene starts.
 */

/** Options of `play`. */
export interface SequencePlayOptions {
  /** Seconds into the sequence to start at. Default 0 (or where it was paused). */
  from?: number
  /** Holds the player still while it plays (a cutscene). Default false. */
  holdPlayer?: boolean
  /** An input action that skips to the end ("pause", "interact"...). Default: can't be skipped. */
  skip?: string
}

/** Where `stop()` leaves things: `'here'` as they are (default), back at the `'start'`, or at the `'end'`. */
export type SequenceStopAt = 'here' | 'start' | 'end'

/**
 * A Sequence object's player. Values change in game time (the sequence
 * stands still while the game is paused); objects with physics bodies are
 * moved in the physics steps (what stands on them rides along). Cues
 * (sounds, animations, actions, camera cuts) happen as the playhead passes
 * them. Finishing fires the object's "finished" event (links hear it).
 */
export interface SequencePlayer {
  /** The Sequence object. */
  readonly id: string
  /** Seconds it lasts. */
  readonly length: number
  /** Seconds into it now (set it, or `seek`, to jump). */
  time: number
  /** It is running (not paused, waiting counts as running). */
  readonly playing: boolean
  /** Holding at a wait key for a button or an event. */
  readonly waiting: boolean
  /** It reached its end (or was skipped). */
  readonly finished: boolean
  /** Starts over at the end. From the component; set it to change this run. */
  loop: boolean
  /** Plays faster (2) or slower (0.5). Default 1. */
  speed: number
  /**
   * Plays it (from the start, or where it was paused). Resolves true when it
   * reaches its end (or is skipped), false when stopped or removed. Playing
   * one that is already playing does nothing (pass `from` to start over).
   */
  play(options?: SequencePlayOptions): Promise<boolean>
  /** Holds it where it is until `play()`. */
  pause(): void
  /** Stops it: things stay `'here'` (default), go back to the `'start'`, or jump to the `'end'`. */
  stop(at?: SequenceStopAt): void
  /** Jumps to a time: values show it at once; cues between are not played. */
  seek(seconds: number): void
  /** Jumps to the end, still doing its actions and events (a door it opens opens); fires "skipped" and "finished". */
  skip(): void
}

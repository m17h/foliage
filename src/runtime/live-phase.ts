/**
 * Where the game is in its life, for the live numbers table (live.ts, Play in
 * the editor only): `frame` counts frames that ran game code (0 until the
 * first), `depth` is above 0 while behaviors start (`setup`, `start`). A live
 * value read then was "used when it starts"; one read in a frame is read again
 * as the game plays. Two numbers, written by the world and the frame loop;
 * exported games carry them and never read them.
 */
export const livePhase = { frame: 0, depth: 0 }

/** "Edit original": the reusable object open on its own, and the scene to go back to. */
import { create } from 'zustand'

export interface FocusState {
  /** The object file open in the viewport, while editing an original. */
  file: string | null
  /** Scene to reopen with "Done". */
  returnTo: string | null
}

export const focusStore = create<FocusState>(() => ({ file: null, returnTo: null }))

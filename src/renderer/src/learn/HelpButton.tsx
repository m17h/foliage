/**
 * The "?" of a section or screen, loaded on first show: the help card brings
 * the pictures and the actions (stores, the AI hand-off) with it, which
 * sections should not pull in when they load (or when their pure parts are
 * tested). Same props as `Help.tsx`'s HelpButton.
 */
import { lazyView } from '@/lib/lazy-view'

export const HelpButton = lazyView(() => import('./Help').then((m) => ({ default: m.HelpButton })))

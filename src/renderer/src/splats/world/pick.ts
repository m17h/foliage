/**
 * Clicks in the viewport that fix a splat: "This is the floor" (the clicked
 * surface's up becomes the splat's up, then it is straightened) and "Real
 * size" (two points, then their true distance). They are tools of the
 * shaping family (splats/edit), so they share its bar and keys.
 */
import { openSplatShaping } from '../edit/shaping-store'

export function startSplatPick(id: string, what: 'up' | 'size'): void {
  openSplatShaping(id, what === 'up' ? 'floor' : 'size')
}

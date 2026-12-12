import type { CaptureSubject } from '../../shared/play'

type Subject = CaptureSubject & { underUi: boolean }
type Picture = { bytes: Uint8Array; width: number; height: number }

/**
 * Look for a subject that blends into the view. Compare a narrow strip
 * through its center with the average color half a body height to either
 * side. At least three quarters of the strip must be within a fifth of
 * the full range in every channel. This tolerates isolated bright eyes
 * and preserves bold, equally bright color contrasts. Works in BGRA or
 * RGBA. Only a hint: the pose can move or be hidden between measurements.
 */
function blendsIn(subject: Subject, { bytes, width, height }: Picture): boolean {
  const x = subject.x * width
  const y = subject.y * height
  const h = subject.height * height
  if (bytes.length !== width * height * 4 || h < 16 || h > height / 3 || x < h / 2 || y < h / 2 || x + h / 2 >= width || y + h / 2 >= height) return false
  const pixel = (dx: number, dy: number) => 4 * (Math.floor(x + dx * h) + Math.floor(y + dy * h) * width)
  const reference = [0, 0, 0]
  for (const dx of [-0.5, 0.5]) {
    for (let i = -4; i <= 4; i++) {
      const index = pixel(dx, i / 10)
      for (let c = 0; c < 3; c++) reference[c]! += bytes[index + c]! / 18
    }
  }
  let close = 0
  for (const dx of [-0.08, 0, 0.08]) {
    for (let i = -4; i <= 4; i++) {
      const index = pixel(dx, i * 0.085)
      if (reference.every((avg, c) => Math.abs(bytes[index + c]! - avg) <= 51)) close++
    }
  }
  return close >= 21
}

/** One issue per picture. UI overlap makes a color check unreliable. */
export function compositionNote(subjects: readonly Subject[] = [], picture?: Picture): string | null {
  const subject = subjects.find((s) => s.underUi) ?? (picture && subjects.find((s) => blendsIn(s, picture)))
  if (!subject) return null
  const where = `${Math.round(100 * subject.x)}% across, ${Math.round(100 * subject.y)}% down`
  if (subject.underUi) return `The ${subject.kind} near ${where} may pass behind the game's UI. Check that moment with the HUD visible and adjust the HUD corner or framing if needed.`
  return `The ${subject.kind} near ${where} may blend into its surroundings. Check for cover or movement, then try a bolder light or dark shape against a quieter background.`
}

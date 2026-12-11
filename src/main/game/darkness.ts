/**
 * "Is this picture murky?" for the game pictures Claude looks at. Dark places
 * (caves, night, dungeons) are easy to overdo: on a dim screenshot most of the
 * frame is near-black and the ground the hero walks on hardly separates from
 * the wall behind it, which reads as murky, not moody. Claude judges a picture
 * by eye and tends to miss that, so a capture that is mostly near-black says
 * so in numbers, with what makes a dark place read well. Pure: it reads RGBA
 * or BGRA bytes (only the color order of the first channel differs, and the
 * weights are nearly the same for red and blue, so either works).
 */

export interface Darkness {
  /** Share of the picture (0..1) that is nearly black (brightness under 9%). */
  black: number
  /** Brightness (0..1) half the picture is under. */
  median: number
  /** Brightness the brightest tenth is over (0..1): whether anything is lit. */
  high: number
}

/** Brightness statistics of a picture's bytes (4 per pixel), sampled at most ~20,000 pixels. */
export function measureDarkness(bytes: Uint8Array, width: number, height: number): Darkness {
  const pixels = Math.max(0, Math.min(width * height, Math.floor(bytes.length / 4)))
  if (!pixels) return { black: 0, median: 0, high: 0 }
  const stride = Math.max(1, Math.floor(pixels / 20000))
  const counts = new Uint32Array(256)
  let n = 0
  for (let p = 0; p < pixels; p += stride) {
    const i = p * 4
    const luma = Math.round(0.2126 * bytes[i]! + 0.7152 * bytes[i + 1]! + 0.0722 * bytes[i + 2]!)
    counts[Math.min(255, luma)]!++
    n++
  }
  const at = (share: number) => {
    let seen = 0
    for (let v = 0; v < 256; v++) {
      seen += counts[v]!
      if (seen >= share * n) return v / 255
    }
    return 1
  }
  let black = 0
  for (let v = 0; v < 23; v++) black += counts[v]!
  return { black: black / n, median: at(0.5), high: at(0.9) }
}

/** A line for Claude when the picture is murky (most of it near-black), else null. */
export function darknessNote(d: Darkness): string | null {
  if (d.black < 0.55 || d.median > 0.11) return null
  const pct = (v: number) => `${Math.round(v * 100)}%`
  return (
    `This picture is very dark: ${pct(d.black)} of it is nearly black and half of it is under ${pct(d.median)} brightness` +
    `${d.high < 0.3 ? ', and even its brightest parts are dim' : ''}. Dark places read as moody, not murky, when the play area ` +
    'stays readable: the ground and platforms the hero walks on lit (a bright top edge, light from torches or glowing things in ' +
    'every screen), the hero and what matters brighter than what is behind, the background darker and cooler but not black ' +
    '(topic art-direction). Check the ambient light, the darkness of the layers and the vignette.'
  )
}

/** The scene's wind as 2D water's idle waves read it (shared/effects/weather.ts). */
import type { Weather } from '@shared/effects/weather'

/** Wind strength 0..1 and which way it blows sideways (1 east, -1 west); calm without weather. */
export function waterWind(weather: Weather | undefined): { wind: number; toward: number } {
  if (!weather || !(weather.wind > 0)) return { wind: 0, toward: 1 }
  const east = Math.sin((weather.windDirection * Math.PI) / 180)
  return { wind: weather.wind, toward: east >= 0 ? 1 : -1 }
}
